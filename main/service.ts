/**
 * Application controller: the only place that holds credentials and the Telegram client.
 * It has no Electron imports so it can be tested in plain Node.
 */
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import * as db from "../engine/database";
import * as queue from "../engine/upload-queue";
import { startWatching, stopWatching } from "../engine/watcher";
import * as tg from "../engine/telegram";
import { Downloads, safeName, type Entry } from "./downloads";

export type Cipher = { encrypt(text: string): Buffer; decrypt(data: Buffer): string };

type Settings = {
  apiId?: number;
  apiHash?: string;
  session?: string;
  channel?: { id: string; title: string };
  folder?: string;
  monitoring?: boolean;
};

const cleanPath = (p: string) => p.split("/").filter((s) => s && s !== "." && s !== "..").join("/");

export class Service extends EventEmitter {
  private settings: Settings = {};
  private client: ReturnType<typeof tg.createClient> | null = null;
  private account: string | null = null;
  private connection: "setup" | "signed-out" | "connecting" | "connected" | "offline" = "setup";
  private monitoring = false;
  private dbOpen = false;
  private queueReady = false;
  private active: { id: number; progress: number; speed: number } | null = null;
  private lastError: string | null = null;
  private prompt: { step: string; error?: string } | null = null;
  private answer: { resolve(v: string): void; reject(e: Error): void } | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastConnect = 0;
  private starting = false;
  private entity: unknown = null;
  readonly downloads: Downloads = new Downloads(
    (media, signal) => (this.client as any).iterDownload(media, { requestSize: 524288, signal }),
    () => this.emit("downloads", this.downloads.list),
  );

  constructor(private dir: string, private cipher: Cipher, private factory = tg.createClient) {
    super();
    mkdirSync(dir, { recursive: true });
    queue.queueEvents.removeAllListeners();
    queue.queueEvents.on("changed", () => {
      const row = this.active && this.dbOpen ? db.getUpload(this.active.id) : null;
      if (!row || row.status !== "Uploading") this.active = null;
      this.changed();
    });
    queue.queueEvents.on("progress", (p) => { this.active = p; this.emit("progress", p); });
    queue.queueEvents.on("failed", (f: { name: string; reason: string }) => {
      this.emit("notice", `Upload failed: ${basename(f.name)} (${f.reason})`);
    });
  }

  /* ------------------------------ persistence ------------------------------ */
  private get file() { return join(this.dir, "config.bin"); }

  private load() {
    if (!existsSync(this.file)) return;
    try {
      this.settings = JSON.parse(this.cipher.decrypt(readFileSync(this.file)));
    } catch {
      renameSync(this.file, this.file + ".unreadable");
      this.lastError = "Saved settings could not be read and were set aside. Please set up again.";
    }
  }

  private save() {
    const tmp = this.file + ".tmp";
    writeFileSync(tmp, this.cipher.encrypt(JSON.stringify(this.settings)), { mode: 0o600 });
    renameSync(tmp, this.file); // atomic: a crash never leaves a half-written file
  }

  /* -------------------------------- lifecycle ------------------------------ */
  async init() {
    this.load();
    this.openHistory();
    this.timer = setInterval(() => void this.tick(), 2000);
    await this.connect();
  }

  private openHistory() {
    if (this.dbOpen) db.closeDatabase();
    this.dbOpen = false;
    if (!this.settings.channel) return;
    // One history per destination, so switching channels does not skip files as "duplicates".
    db.openDatabase(join(this.dir, `uploads${this.settings.channel.id}.db`));
    db.recoverInterruptedUploads();
    this.dbOpen = true;
  }

  private async connect() {
    const { apiId, apiHash, session, channel } = this.settings;
    if (!apiId || !apiHash) return this.setConnection("setup");
    if (!session) return this.setConnection("signed-out");
    if (this.starting) return;
    this.starting = true;
    this.lastConnect = Date.now();
    this.setConnection("connecting");
    try {
      this.client ??= this.factory(apiId, apiHash, session);
      // connect() resolves false when the client is already connected (e.g. right after sign-in),
      // so judge the outcome by the connection state, not by the return value.
      await this.client.connect();
      if (!this.client.connected) throw new Error("Could not reach Telegram.");
      // isUserAuthorized() is also false on network errors, so ask Telegram directly.
      this.account = await tg.accountName(this.client);
      this.lastError = null;
      this.connection = "connected";
      if (channel) await this.startUploads();
      this.changed();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/AUTH_KEY_UNREGISTERED|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED/.test(message)) {
        delete this.settings.session;
        this.save();
        await this.dropClient();
        this.lastError = "Telegram ended this session. Please sign in again.";
        this.setConnection("signed-out");
      } else {
        this.lastError = message;
        this.setConnection("offline");
      }
    } finally {
      this.starting = false;
    }
  }

  private async startUploads() {
    const channels = await tg.listChannels(this.client!);
    const found = channels.find((c) => c.id === this.settings.channel!.id);
    if (!found) throw new Error("The selected channel is no longer available to this account.");
    this.entity = found.entity;
    queue.startQueue(this.client!, found.entity);
    this.queueReady = true;
    if (this.settings.monitoring && !this.monitoring) await this.startMonitoring().catch((e) => { this.lastError = e.message; });
  }

  private async tick() {
    if (this.starting) return;
    if (this.connection === "offline" && Date.now() - this.lastConnect > 15000) return this.connect();
    if (!this.client || !this.account) return;
    const next = this.client.connected ? "connected" : "offline";
    if (next !== this.connection) {
      if (next === "connected" && !this.queueReady) return this.connect();
      this.setConnection(next);
    }
  }

  private async stopUploads(force = false) {
    await this.downloads.stopAll();
    await stopWatching();
    this.monitoring = false;
    this.queueReady = false;
    await queue.closeQueue({ force });
    this.active = null;
  }

  private async dropClient() {
    const client = this.client;
    this.client = null;
    this.account = null;
    await client?.destroy().catch(() => {});
  }

  isUploading() { return queue.isBusy(); }

  async shutdown({ force = false } = {}) {
    if (this.timer) clearInterval(this.timer);
    this.answer?.reject(new Error("AUTH_USER_CANCEL"));
    await this.stopUploads(force);
    await this.dropClient();
    if (this.dbOpen) db.closeDatabase();
    this.dbOpen = false;
  }

  /* ----------------------------------- state ------------------------------- */
  private setConnection(value: Service["connection"]) {
    this.connection = value;
    this.changed();
  }

  private changed() { this.emit("state"); }

  /** Everything the renderer may see. No API hash, session or file hashes. */
  snapshot() {
    const rows = this.dbOpen ? (db.getAllUploads() as unknown as db.UploadRow[]) : [];
    return {
      connection: this.connection,
      account: this.account,
      channel: this.settings.channel ?? null,
      folder: this.settings.folder ?? null,
      monitoring: this.monitoring,
      active: this.active,
      error: this.lastError,
      prompt: this.prompt,
      stars: this.dbOpen ? db.getStars() : [],
      folders: this.dbOpen ? db.getFolders() : [],
      uploads: rows.map(({ file_hash, message_id, ...row }) => ({ ...row, exists: existsSync(row.file_path) })),
    };
  }

  /* -------------------------------- commands ------------------------------- */
  async login(apiId?: number, apiHash?: string) {
    if (this.answer) throw new Error("A sign-in is already in progress.");
    if (apiId || apiHash) {
      if (!Number.isInteger(apiId) || apiId! <= 0 || !apiHash?.trim()) throw new Error("Enter a numeric API ID and the API hash.");
      this.settings.apiId = apiId;
      this.settings.apiHash = apiHash.trim();
      this.save();
    }
    if (!this.settings.apiId || !this.settings.apiHash) throw new Error("Enter your API ID and API hash first.");

    await this.stopUploads();
    await this.dropClient();
    this.lastError = null;
    const client = this.factory(this.settings.apiId, this.settings.apiHash, "");
    try {
      await tg.login(client, (step, error) => new Promise((resolveAnswer, reject) => {
        this.prompt = { step, error };
        this.answer = { resolve: resolveAnswer, reject };
        this.changed();
      }));
      this.settings.session = tg.sessionString(client);
      this.save();
      this.client = client;
    } catch (error) {
      await client.destroy().catch(() => {});
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes("AUTH_USER_CANCEL")) this.lastError = message;
    } finally {
      this.prompt = null;
      this.answer = null;
    }
    await this.connect();
  }

  answerPrompt(value: string | null) {
    const pending = this.answer;
    if (!pending) return;
    this.answer = null;
    this.prompt = null;
    this.changed();
    if (value === null) pending.reject(new Error("AUTH_USER_CANCEL"));
    else pending.resolve(value);
  }

  async logout() {
    await this.stopUploads(true);
    await this.client?.logOut().catch(() => {});
    await this.dropClient();
    delete this.settings.session;
    this.settings.monitoring = false;
    this.save();
    this.setConnection("signed-out");
  }

  async channels() {
    this.requireConnection();
    return (await tg.listChannels(this.client!)).filter((c) => c.isPrivate).map(({ id, title }) => ({ id, title }));
  }

  async setChannel(id: string) {
    if (queue.isBusy()) throw new Error("Wait for the current upload to finish before changing the channel.");
    const found = (await this.channels()).find((c) => c.id === id);
    if (!found) throw new Error("Choose one of your private channels.");
    await this.stopUploads();
    this.settings.channel = found;
    this.save();
    this.openHistory();
    await this.startUploads();
    this.changed();
  }

  async setFolder(folder: string) {
    this.settings.folder = resolve(folder);
    this.save();
    if (this.monitoring) await this.startMonitoring();
    this.changed();
  }

  private requireConnection() {
    if (this.connection !== "connected" || !this.client) throw new Error("Not connected to Telegram.");
  }
  private requireReady() {
    this.requireConnection();
    if (!this.settings.channel || !this.queueReady) throw new Error("Choose a destination channel in Settings first.");
  }

  async startMonitoring() {
    if (!this.settings.channel || !this.queueReady) this.requireReady();
    const folder = this.settings.folder;
    if (!folder || !existsSync(folder) || !statSync(folder).isDirectory()) throw new Error("Choose an existing folder to monitor first.");
    await startWatching(folder, (message) => { this.lastError = message; this.emit("notice", `Folder monitoring error: ${message}`); });
    this.monitoring = true;
    this.settings.monitoring = true;
    this.save();
    this.changed();
  }

  async stopMonitoring() {
    await stopWatching();
    this.monitoring = false;
    this.settings.monitoring = false;
    this.save();
    this.changed();
  }

  /** Files and whole folders. `target` is the app folder they are placed in ("" = My files). */
  async uploadPaths(paths: string[], target = "") {
    this.requireReady();
    const into = cleanPath(target);
    const results = { queued: 0, duplicate: 0, skipped: 0 };
    const files: { path: string; folder: string }[] = [];

    const walk = (path: string, folder: string) => {
      db.addFolder(folder);
      const entries = readdirSync(path, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      for (const entry of entries) {
        if (entry.name.startsWith(".")) continue;
        const child = join(path, entry.name);
        try {
          if (entry.isDirectory()) walk(child, `${folder}/${entry.name}`);
          else if (entry.isFile()) files.push({ path: child, folder });
        } catch {
          results.skipped++; // unreadable subfolder
        }
      }
    };

    for (const raw of paths) {
      const path = resolve(raw);
      if (statSync(path).isDirectory()) walk(path, [into, basename(path) || "Drive"].filter(Boolean).join("/"));
      else files.push({ path, folder: into });
    }
    this.changed();
    for (const f of files) results[await queue.enqueue(f.path, { manual: true, virtualPath: f.folder })]++;
    return results;
  }

  createFolder(parent: string, name: string) {
    if (!this.dbOpen) throw new Error("Choose a destination channel in Settings first.");
    const clean = name.trim();
    if (!clean || clean === "." || clean === ".." || /[\\/:*?"<>|]/.test(clean)) throw new Error("That name contains characters that are not allowed.");
    const path = [cleanPath(parent), clean].filter(Boolean).join("/");
    db.addFolder(path);
    this.changed();
  }

  /** Row id -> Telegram message id. Records without a saved id are matched by name and size. */
  private async findMessages(rows: db.UploadRow[]) {
    const targets = new Map<number, number>();
    for (const r of rows) if (r.message_id) targets.set(r.id, r.message_id);
    const unknown = rows.filter((r) => !r.message_id);
    if (!unknown.length) return targets;
    const claimed = new Set((db.getAllUploads() as unknown as db.UploadRow[]).map((r) => r.message_id).filter(Boolean));
    const names = new Set(unknown.map((r) => r.telegram_file_name));
    const matches = new Map<string, { id: number; size: number }[]>();
    for await (const m of (this.client as any).iterMessages(this.entity, {})) {
      const name = String(m.message ?? "").split("\n")[0];
      if (!m.document || !names.has(name) || claimed.has(m.id)) continue;
      matches.set(name, [...(matches.get(name) ?? []), { id: m.id, size: Number(m.document.size) }]);
    }
    for (const r of unknown) {
      const found = (matches.get(r.telegram_file_name) ?? []).filter((m) => r.size == null || m.size === r.size);
      if (found.length === 1) targets.set(r.id, found[0].id); // never guess between several
    }
    return targets;
  }

  /**
   * Moves files between app folders and rewrites the Telegram caption to match.
   * `folders` lists every folder being moved, so empty ones move too.
   */
  async move(items: { id: number; folder: string }[], folders: { from: string; to: string }[]) {
    if (!this.dbOpen) throw new Error("Choose a destination channel in Settings first.");
    const plan = items
      .map((i) => ({ row: db.getUpload(i.id), folder: cleanPath(i.folder) }))
      .filter((p): p is { row: db.UploadRow; folder: string } => !!p.row && p.row.status !== "Deleted");
    if (plan.some((p) => p.row.status === "Uploading")) throw new Error("Wait for the current upload to finish before moving it.");
    const remote = plan.filter((p) => p.row.status === "Uploaded").map((p) => p.row);
    if (remote.length) this.requireReady();
    const messages = await this.findMessages(remote);

    const notFound: string[] = [];
    let moved = 0;
    for (const { row, folder } of plan) {
      if (row.status === "Uploaded") {
        const message = messages.get(row.id);
        if (!message) { notFound.push(row.telegram_file_name); continue; }
        try {
          await (this.client as any).editMessage(this.entity, {
            message, parseMode: false,
            text: folder ? `${row.telegram_file_name}\n📁 ${folder}` : row.telegram_file_name,
          });
        } catch (error) {
          if (!String(error).includes("MESSAGE_NOT_MODIFIED")) { this.changed(); throw error; }
        }
        db.setMessageId(row.id, message);
      }
      db.setVirtualPath(row.id, folder);
      moved++;
    }
    for (const f of folders) {
      db.addFolder(cleanPath(f.to));
      if (!notFound.length) db.removeFolder(cleanPath(f.from));
    }
    this.changed();
    return { moved, notFound };
  }

  /**
   * Deletes from the Telegram channel, then from the app's lists. Files on this computer are never touched.
   * A row is only marked deleted once Telegram has accepted the deletion of its message.
   */
  async deleteItems(ids: number[], folders: string[]) {
    const rows = ids.map((id) => db.getUpload(id)).filter((r): r is db.UploadRow => !!r && r.status !== "Deleted");
    if (rows.some((r) => r.status === "Uploading")) throw new Error("Wait for the current upload to finish before deleting it.");
    const remote = rows.filter((r) => r.status === "Uploaded");
    if (remote.length) this.requireReady();

    for (const r of rows) if (r.status !== "Uploaded") db.markDeleted(r.id);

    const targets = new Map<number, number>(); // row id -> message id

    for (const [row, message] of await this.findMessages(remote)) targets.set(row, message);

    const entries = [...targets];
    for (let i = 0; i < entries.length; i += 100) {
      const chunk = entries.slice(i, i + 100);
      await this.client!.deleteMessages(this.entity as any, chunk.map(([, message]) => message), { revoke: true });
      for (const [row] of chunk) db.markDeleted(row);
      this.changed();
    }

    const notFound = remote.filter((r) => !targets.has(r.id)).map((r) => r.telegram_file_name);
    if (!notFound.length) for (const f of folders) db.removeFolder(cleanPath(f));
    this.changed();
    return { deleted: rows.length - notFound.length, notFound };
  }

  async retry(ids: number[]) {
    this.requireReady();
    let count = 0;
    for (const id of ids) if (await queue.retryUpload(id)) count++;
    return count;
  }

  pause(ids: number[]) { if (this.dbOpen) for (const id of ids) queue.stopUpload(id, "Paused"); }
  cancel(ids: number[]) { if (this.dbOpen) for (const id of ids) queue.stopUpload(id, "Cancelled"); }
  resume(ids: number[]) { this.requireReady(); for (const id of ids) queue.resumeUpload(id); }

  /** Throws if files cannot be saved there. */
  checkDestination(path: string) {
    const folder = this.settings.folder;
    if (this.monitoring && folder && !relative(folder, path).startsWith("..") && !isAbsolute(relative(folder, path))) {
      throw new Error("Choose a place outside the monitored folder, or the download would be uploaded again.");
    }
  }

  /** Looks up the Telegram messages for uploaded files. `name` is the path used inside a zip. */
  async downloadEntries(items: { id: number; name: string }[]): Promise<Entry[]> {
    this.requireReady();
    const rows = items.map((i) => db.getUpload(i.id)).filter((r): r is db.UploadRow => r?.status === "Uploaded");
    const messages = await this.findMessages(rows);
    const ids = [...messages.values()];
    const found = new Map<number, any>();
    for (let i = 0; i < ids.length; i += 100) {
      for (const m of await (this.client as any).getMessages(this.entity, { ids: ids.slice(i, i + 100) })) {
        if (m?.media) found.set(m.id, m);
      }
    }
    return rows.map((row) => {
      const message = found.get(messages.get(row.id)!);
      if (!message) throw new Error(`${row.telegram_file_name} could not be found in the channel.`);
      db.setMessageId(row.id, message.id);
      const name = items.find((i) => i.id === row.id)!.name || safeName(row.telegram_file_name);
      return { id: row.id, name, hash: row.file_hash, media: message.media, size: Number(message.document?.size ?? row.size ?? 0) };
    });
  }

  setStar(nodeIds: string[], on: boolean) {
    if (!this.dbOpen) return;
    for (const id of nodeIds) db.setStar(id, on);
    this.changed();
  }

  importHistory(file: string) {
    if (!this.dbOpen) throw new Error("Choose a destination channel before importing history.");
    if (this.monitoring || queue.isBusy()) throw new Error("Stop monitoring and let uploads finish before importing.");
    const added = db.importHistory(file);
    if (this.queueReady) void this.stopUploads().then(() => this.startUploads());
    this.changed();
    return added;
  }

  pathOf(id: number) {
    return this.dbOpen ? db.getUpload(id)?.file_path : undefined;
  }
}
