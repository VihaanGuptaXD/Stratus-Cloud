import { app, BrowserWindow, dialog, ipcMain, nativeTheme, net, protocol, safeStorage, shell } from "electron";
import { appendFileSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, normalize, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { Service } from "./service";
import { freePath, safeName } from "./downloads";

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

const RENDERER = join(__dirname, "..", "renderer");
let window: BrowserWindow | null = null;
let service: Service;
let quitting = false;

const log = (error: unknown) => {
  try {
    appendFileSync(join(app.getPath("userData"), "errors.log"), `${new Date().toISOString()} ${error instanceof Error ? error.stack : error}\n`);
  } catch { /* logging must never crash the app */ }
};
process.on("uncaughtException", log);
process.on("unhandledRejection", log);

/** app://ui/... serves the GUI; app://ui/_file/<uploadId> serves a local original for previews. */
function serve(request: Request) {
  const { pathname } = new URL(request.url);
  const local = pathname.match(/^\/_file\/(\d+)$/);
  if (local) {
    const path = service.pathOf(Number(local[1]));
    if (!path || !existsSync(path) || !statSync(path).isFile()) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(path).toString(), { headers: request.headers });
  }
  const file = normalize(join(RENDERER, decodeURIComponent(pathname === "/" ? "index.html" : pathname)));
  if (!file.startsWith(RENDERER + sep)) return new Response(null, { status: 403 });
  return net.fetch(pathToFileURL(file).toString());
}

function handle(channel: string, fn: (...args: any[]) => unknown) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!event.senderFrame?.url.startsWith("app://ui/")) return { error: "Blocked." };
    try {
      return { value: await fn(...args) };
    } catch (error) {
      log(error);
      return { error: error instanceof Error ? error.message : String(error) };
    }
  });
}

const ids = (v: unknown) => (Array.isArray(v) ? v.map(Number).filter(Number.isInteger) : []);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

const themeFile = () => join(app.getPath("userData"), "theme.txt");
function setTheme(value: unknown) {
  nativeTheme.themeSource = value === "light" || value === "dark" ? value : "system";
}

/** Asks where to save, then queues: one file, one zip per folder, or several into a chosen directory. */
async function download(spec: any) {
  const files: number[] = ids(spec?.files);
  const folders: { name: string; entries: { id: number; name: string }[] }[] = (Array.isArray(spec?.folders) ? spec.folders : []).map((f: any) => ({
    name: safeName(String(f?.name ?? "Folder")),
    entries: (Array.isArray(f?.entries) ? f.entries : []).map((e: any) => ({ id: Number(e?.id), name: String(e?.name ?? "") })),
  })).filter((f: any) => f.entries.length);
  if (!files.length && !folders.length) throw new Error("There are no uploaded files to download here.");

  const singles = await service.downloadEntries(files.map((id) => ({ id, name: "" })));
  const zips = [];
  for (const f of folders) zips.push({ name: `${f.name}.zip`, entries: await service.downloadEntries(f.entries) });

  const downloads = app.getPath("downloads");
  let directory: string | null = null;
  let only: string | null = null;
  if (singles.length + zips.length === 1) {
    const name = zips[0]?.name ?? safeName(singles[0].name);
    const r = await dialog.showSaveDialog(window!, { defaultPath: join(downloads, name), filters: zips[0] ? [{ name: "Zip archive", extensions: ["zip"] }] : [] });
    if (r.canceled || !r.filePath) return false;
    only = r.filePath;
  } else {
    const r = await dialog.showOpenDialog(window!, { title: "Save downloads to", defaultPath: downloads, properties: ["openDirectory", "createDirectory"] });
    if (r.canceled) return false;
    directory = r.filePaths[0];
  }
  service.checkDestination(only ?? directory!);
  const used = new Set<string>();
  const place = (name: string) => {
    if (only) return only;
    const path = freePath(join(directory!, safeName(name)), (p) => used.has(p.toLowerCase()) || existsSync(p));
    used.add(path.toLowerCase());
    return path;
  };
  for (const entry of singles) service.downloads.add({ name: entry.name, dest: place(entry.name), zip: false, entries: [entry] });
  for (const z of zips) service.downloads.add({ name: z.name, dest: place(z.name), zip: true, entries: z.entries });
  return true;
}

function registerIpc() {
  handle("download", download);
  handle("downloads", () => service.downloads.list);
  handle("cancelDownload", (key) => service.downloads.cancel(String(key)));
  handle("clearDownloads", () => service.downloads.clear());
  handle("revealDownload", (key) => {
    const item = service.downloads.list.find((d) => d.key === String(key));
    if (item?.status === "done") shell.showItemInFolder(item.dest);
  });
  handle("pause", (list) => service.pause(ids(list)));
  handle("resume", (list) => service.resume(ids(list)));
  handle("cancel", (list) => service.cancel(ids(list)));
  handle("theme", (value) => {
    if (value) { setTheme(value); writeFileSync(themeFile(), nativeTheme.themeSource); }
    return nativeTheme.themeSource;
  });
  handle("move", (items, folders) => service.move(
    (Array.isArray(items) ? items : []).map((i) => ({ id: Number(i?.id), folder: String(i?.folder ?? "") })).filter((i) => Number.isInteger(i.id)),
    (Array.isArray(folders) ? folders : []).map((f) => ({ from: String(f?.from ?? ""), to: String(f?.to ?? "") })).filter((f) => f.from && f.to),
  ));
  handle("state", () => service.snapshot());
  handle("login", (apiId, apiHash) => service.login(apiId ? Number(apiId) : undefined, apiHash ? String(apiHash) : undefined));
  handle("answer", (value) => service.answerPrompt(value === null ? null : String(value)));
  handle("logout", () => service.logout());
  handle("channels", () => service.channels());
  handle("setChannel", (id) => service.setChannel(String(id)));
  handle("chooseFolder", async () => {
    const r = await dialog.showOpenDialog(window!, { properties: ["openDirectory"] });
    if (!r.canceled) await service.setFolder(r.filePaths[0]);
  });
  handle("startMonitoring", () => service.startMonitoring());
  handle("stopMonitoring", () => service.stopMonitoring());
  handle("pickAndUpload", async (folder, target) => {
    const r = await dialog.showOpenDialog(window!, { properties: [folder ? "openDirectory" : "openFile", "multiSelections"] });
    return r.canceled ? null : service.uploadPaths(r.filePaths, String(target ?? ""));
  });
  handle("uploadPaths", (paths, target) => service.uploadPaths(strings(paths).filter(Boolean), String(target ?? "")));
  handle("createFolder", (parent, name) => service.createFolder(String(parent ?? ""), String(name ?? "")));
  handle("remove", (list, folders) => service.deleteItems(ids(list), strings(folders)));
  handle("retry", (list) => service.retry(ids(list)));
  handle("star", (nodeIds, on) => service.setStar(strings(nodeIds), !!on));
  handle("reveal", (id) => {
    const path = service.pathOf(Number(id));
    if (!path || !existsSync(path)) throw new Error("The original file is no longer on this computer.");
    shell.showItemInFolder(path);
  });
  handle("importHistory", async () => {
    const r = await dialog.showOpenDialog(window!, { properties: ["openFile"], filters: [{ name: "Upload history", extensions: ["db"] }] });
    return r.canceled ? null : service.importHistory(r.filePaths[0]);
  });
}

function createWindow() {
  window = new BrowserWindow({
    width: 1280, height: 820, minWidth: 420, minHeight: 520,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#161616" : "#ffffff", autoHideMenuBar: true, title: "Stratus",
    webPreferences: { preload: join(__dirname, "..", "main", "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  window.removeMenu();
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (e) => e.preventDefault());
  window.on("close", (e) => {
    if (quitting) return;
    e.preventDefault();
    void quit();
  });
  void window.loadURL("app://ui/index.html");
}

async function quit() {
  if (quitting) return;
  let force = false;
  if (service?.isUploading()) {
    const { response } = await dialog.showMessageBox(window!, {
      type: "question", buttons: ["Finish this upload, then close", "Close now", "Cancel"], cancelId: 2,
      message: "A file is still uploading.",
      detail: "If you close now, it is uploaded again from the beginning next time.",
    });
    if (response === 2) return;
    force = response === 1;
    if (!force) window?.setTitle("Stratus — finishing upload, then closing…");
  }
  quitting = true;
  await service?.shutdown({ force }).catch(log);
  app.exit(0);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => { if (window?.isMinimized()) window.restore(); window?.focus(); });
  app.on("before-quit", (e) => { if (!quitting) { e.preventDefault(); void quit(); } });
  app.whenReady().then(async () => {
    if (!safeStorage.isEncryptionAvailable()) {
      dialog.showErrorBox("Stratus", "Windows encryption is unavailable, so credentials cannot be stored safely.");
      return app.exit(1);
    }
    service = new Service(app.getPath("userData"), {
      encrypt: (t) => safeStorage.encryptString(t),
      decrypt: (d) => safeStorage.decryptString(d),
    });
    let pending: NodeJS.Timeout | null = null;
    service.on("state", () => {
      pending ??= setTimeout(() => { pending = null; if (!quitting) window?.webContents.send("state", service.snapshot()); }, 100);
    });
    service.on("progress", (p) => window?.webContents.send("progress", p));
    service.on("downloads", (list) => { if (!quitting) window?.webContents.send("downloads", list); });
    service.on("notice", (m) => window?.webContents.send("notice", m));
    if (existsSync(themeFile())) setTheme(readFileSync(themeFile(), "utf8").trim());
    protocol.handle("app", serve);
    registerIpc();
    createWindow();
    await service.init();
  }).catch((error) => {
    log(error);
    dialog.showErrorBox("Stratus could not start", String(error?.message ?? error));
    app.exit(1);
  });
}
