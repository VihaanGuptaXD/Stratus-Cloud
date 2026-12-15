// End-to-end: real Electron, real GUI, real IPC, engine and SQLite. Only Telegram is faked.
import { build } from "esbuild";
import { _electron } from "playwright-core";
import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const out = join(root, "test/.out");
rmSync(out, { recursive: true, force: true });
const fake = join(root, "test/fake-teleproto.cjs");
await build({ entryPoints: [join(root, "main/main.ts")], bundle: true, platform: "node", format: "cjs", outfile: join(out, "dist/main.js"), external: ["electron"], alias: { "teleproto/sessions": fake, "teleproto/client/uploads": fake, teleproto: fake }, logLevel: "warning", banner: { js: "require('electron').safeStorage.setUsePlainTextEncryption(true);" } });
cpSync(join(root, "renderer"), join(out, "renderer"), { recursive: true });
mkdirSync(join(out, "main"));
cpSync(join(root, "main/preload.cjs"), join(out, "main/preload.cjs"));
writeFileSync(join(out, "package.json"), '{"name":"stratus-test","main":"dist/main.js"}');

const tmp = mkdtempSync(join(tmpdir(), "stratus-"));
const watch = join(tmp, "Cloud");
mkdirSync(join(watch, "Albums"), { recursive: true });
writeFileSync(join(watch, "Albums", "song.flac"), "audio-v1");
writeFileSync(join(watch, "notes.txt"), "hello from disk");
writeFileSync(join(watch, "fail.bin"), "x");
const env = { ...process.env, SENT: join(tmp, "sent.log"), ALLOW: join(tmp, "allow"), REMOTE: join(tmp, "remote.json") };
const remote = () => JSON.parse(readFileSync(env.REMOTE, "utf8")).map((m) => m.message);
const sent = () => (existsSync(env.SENT) ? readFileSync(env.SENT, "utf8").trim().split("\n") : []);
const errors = [];

// Linux test machines have no OS keyring, so use Chromium's basic store for this run only.
const launch = async () => {
  const app = await _electron.launch({ args: ["--no-sandbox", "--password-store=basic", `--user-data-dir=${join(tmp, "profile")}`, out], env });
  const page = await app.firstWindow();
  await page.emulateMedia({ colorScheme: null }); // let the app's own theme setting apply
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  return { app, page };
};
const state = (page) => page.evaluate(() => window.stratus.state());
const until = async (fn, label, ms = 25000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn().catch(() => false)) return; await new Promise((r) => setTimeout(r, 150)); }
  throw new Error(`Timed out: ${label}`);
};
const uploaded = async (page, name) => (await state(page)).uploads.filter((u) => u.file_name === name && u.status === "Uploaded").length;
const step = (s) => console.log("ok -", s);

let { app, page } = await launch();
await page.fill("[name=apiId]", "111");
await page.fill("[name=apiHash]", "SECRET-HASH");
await page.click("[data-confirm]");
const answer = async (v) => { await page.fill(".dialog [name=value]", v); await page.click(".dialog [data-confirm]"); await page.waitForTimeout(400); };
await answer("+10000000000");
await answer("00000");
assert.match(await page.textContent(".dialog-desc"), /PHONE_CODE_INVALID/);
await answer("12345");
await until(async () => (await state(page)).connection === "connected", "connected");
step("first-run setup and sign-in, including a wrong code");

await page.click('[data-nav="settings"]');
await page.selectOption("select[name=channel]", "-100123");
await until(async () => (await state(page)).channel?.title === "Vault", "channel");
await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, watch);
await page.click('[data-s="folder"]');
await page.click(".dialog [data-confirm]");
await page.click("#btnMonitor");
await until(async () => (await uploaded(page, "song.flac")) === 1 && (await uploaded(page, "notes.txt")) === 1 && (await state(page)).uploads.some((u) => u.status === "Failed"), "initial scan");
step("channel, folder, recursive scan, upload and failure");

await page.waitForSelector('.item[data-type="folder"]');
assert.match(await page.textContent("#scroll"), /Albums.*|notes\.txt/);
await page.screenshot({ path: join(root, "test/.out/files.png") });

await page.click('[data-nav="failed"]');
await page.waitForSelector(".item.row");
assert.match(await page.textContent("#scroll"), /NETWORK_DOWN/);
writeFileSync(env.ALLOW, "");
await page.click('[data-act="retry-all"]');
await until(async () => (await uploaded(page, "fail.bin")) === 1, "retry");
step("failed list and retry");

writeFileSync(join(watch, "Albums", "song.flac"), "audio-v2-changed");
await until(async () => (await uploaded(page, "song.flac")) === 2, "new version");
assert.ok(sent().includes("song (1).flac"));
step("live edit uploads a new version");

await page.click('[data-nav="files"]');
await page.dblclick('.item:has-text("notes.txt")');
await page.waitForSelector(".ql .code");
assert.match(await page.textContent(".ql .code"), /hello from disk/);
await page.keyboard.press("Escape");
step("preview reads the local original");

const snapshot = JSON.stringify(await state(page));
assert.ok(!snapshot.includes("SECRET-HASH") && !snapshot.includes("SECRET-SESSION"));
step("credentials are not exposed to the page");

await page.click("#btnMonitor");
await until(async () => !(await state(page)).monitoring, "stop");
writeFileSync(join(watch, "later.txt"), "later");
await page.waitForTimeout(4500);
assert.ok(!sent().includes("later.txt"));
await page.click("#btnMonitor");
await until(async () => (await uploaded(page, "later.txt")) === 1, "restart monitoring");
step("stop and start monitoring");

await app.close();
const before = sent().length;
({ app, page } = await launch());
await until(async () => (await state(page)).connection === "connected" && (await state(page)).monitoring, "resume");
await page.waitForTimeout(5000);
assert.equal(sent().length, before);
step("restart restores session and monitoring without duplicates");

// Kill the process in the middle of a transfer.
writeFileSync(join(watch, "slow.bin"), "y".repeat(5000));
await until(async () => (await state(page)).uploads.some((u) => u.file_name === "slow.bin" && u.status === "Uploading"), "uploading");
await page.screenshot({ path: join(root, "test/.out/uploading.png") });
app.process().kill("SIGKILL");
await new Promise((r) => setTimeout(r, 1500));
({ app, page } = await launch());
await until(async () => (await uploaded(page, "slow.bin")) === 1, "recovered");
step("interrupted upload is recovered after a hard kill");

await page.click('[data-nav="files"]');
await page.click("#btnNewFolder");
await page.fill(".dialog [name=name]", "Trips");
await page.click(".dialog [data-confirm]");
await page.waitForSelector('.item:has-text("Trips")');
step("new folder");

const pack = join(tmp, "Album");
mkdirSync(join(pack, "Disc 2"), { recursive: true });
for (const n of ["10 ten.flac", "2 two.flac", "Disc 2/1 one.flac"]) writeFileSync(join(pack, n), n);
await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, pack);
await page.dblclick('.item:has-text("Trips")');
await page.click("#btnUpload");
await page.click('.menu-item:has-text("Upload folder")');
await until(async () => (await uploaded(page, "10 ten.flac")) === 1 && (await uploaded(page, "1 one.flac")) === 1, "folder upload");
assert.ok(remote().includes("1 one.flac\n📁 Trips/Album/Disc 2"));
assert.ok(sent().indexOf("2 two.flac") < sent().indexOf("10 ten.flac"));
step("folder upload keeps structure and natural order");

const count = remote().length;
await page.click('.item:has-text("Album")');
await page.keyboard.press("Delete");
await page.click(".dialog [data-confirm]");
await until(async () => remote().length === count - 3, "delete folder");
assert.ok(existsSync(join(pack, "2 two.flac")));
step("deleting a folder removes its messages from Telegram, keeps local files");

await page.click('[data-nav="files"]');
await page.click('.item:has-text("notes.txt")');
await page.keyboard.press("Delete");
await page.click(".dialog [data-confirm]");
await until(async () => !remote().some((m) => m.startsWith("notes.txt")), "delete file");
await page.click("#btnMonitor");
await page.waitForTimeout(500);
await page.click("#btnMonitor");
await page.waitForTimeout(5000);
assert.ok(!remote().some((m) => m.startsWith("notes.txt")));
step("a deleted file is not re-uploaded by a rescan");

await page.click('[data-nav="files"]');
const card = (n) => page.locator(`.item:has-text("${n}")`);
await card("later.txt").click();
assert.equal(await page.locator(".item.selected").count(), 0);
assert.match(await page.textContent("#details"), /later\.txt/);
assert.equal(await page.locator("#selbar[data-open=true]").count(), 0);
step("single click shows info without selecting");

await page.click('[data-act="select"]');
await card("later.txt").click();
await card("fail.bin").click();
assert.equal(await page.locator(".item.selected").count(), 2);
await page.click('[data-cmd="move"]');
await page.click('.pick:has-text("Trips")');
await page.click(".dialog [data-confirm]");
await until(async () => remote().includes("later.txt\n📁 Trips") && remote().includes("fail.bin\n📁 Trips"), "move");
step("select mode moves several files and updates captions");

await card("Trips").waitFor();
// Automation can't start a native drag in Electron, so dispatch the DOM drag events with one DataTransfer.
const drag = async (from, to) => {
  const data = await page.evaluateHandle(() => new DataTransfer());
  await from.dispatchEvent("dragstart", { dataTransfer: data });
  await to.dispatchEvent("dragover", { dataTransfer: data });
  await to.dispatchEvent("drop", { dataTransfer: data });
  await page.evaluate(() => document.dispatchEvent(new DragEvent("dragend")));
};
await drag(card("slow.bin"), card("Trips"));
await until(async () => remote().includes("slow.bin\n📁 Trips"), "drag file");
await drag(card("Albums"), page.locator('.tree-row:has-text("Trips")'));
await until(async () => remote().some((m) => m.startsWith("song.flac\n📁 Trips/Albums")), "drag folder");
step("drag and drop moves files and folders");

await card("Trips").click();
await page.waitForTimeout(500);
await page.evaluate(() => window.stratus.theme("dark"));
await page.waitForTimeout(400);
await page.click('[data-act="select"]');
await card("Trips").click();
await page.waitForTimeout(500);
await page.screenshot({ path: join(root, "test/.out/dark.png") });
assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(22, 22, 22)");
await page.click('[data-act="select"]');
await page.click('[data-nav="settings"]');
await page.click('[data-theme-set="light"]');
await page.waitForTimeout(500);
await page.screenshot({ path: join(root, "test/.out/light-settings.png") });
await page.click(".dialog [data-confirm]");
await page.click('[data-act="select"]');
await card("Trips").click();
await page.waitForTimeout(500);
await page.screenshot({ path: join(root, "test/.out/light.png") });
await page.click('[data-act="select"]');
assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(255, 255, 255)");
step("light theme");

await page.click('[data-nav="settings"]');
await page.waitForSelector(".set-card");
await page.waitForTimeout(400);
await page.screenshot({ path: join(root, "test/.out/settings.png") });
await page.click(".dialog [data-confirm]");

// downloads
const out1 = join(tmp, "out"); mkdirSync(out1);
await page.click('[data-nav="files"]');
await card("Trips").click();
await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, join(out1, "Trips.zip"));
await page.waitForSelector('#details [data-cmd="download"]');
await page.click('#details [data-cmd="download"]');
await until(async () => existsSync(join(out1, "Trips.zip")), "zip");
const listing = execFileSync("python3", ["-c", "import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print('|'.join(sorted(z.namelist())));print(z.read('later.txt').decode())", join(out1, "Trips.zip")]).toString();
assert.match(listing, /Albums\/song\.flac/);
assert.match(listing, /\nlater/);
step("folder downloads as a zip with its structure");

await card("Trips").dblclick();
assert.ok(await card("slow.bin").locator(".extic b").textContent() === "BIN");
await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, out1);
await page.click('[data-act="select"]');
await card("later.txt").click();
await card("slow.bin").click();
await page.click('[data-cmd="download"]');
await until(async () => existsSync(join(out1, "later.txt")) && existsSync(join(out1, "slow.bin")), "multi download");
assert.equal(readFileSync(join(out1, "slow.bin"), "utf8"), "y".repeat(5000));
step("multiple files download with matching content; extension label shown");

// pause, resume, cancel
const status = async (n) => (await state(page)).uploads.find((u) => u.file_name === n)?.status;
const idOf = async (n) => (await state(page)).uploads.find((u) => u.file_name === n).id;
writeFileSync(join(watch, "slow2.bin"), "a".repeat(3000));
await until(async () => (await status("slow2.bin")) === "Uploading", "uploading slow2");
await page.click('.t-row:has-text("slow2.bin") [data-t="pause"]');
await page.waitForTimeout(5000);
assert.equal(await status("slow2.bin"), "Paused");
assert.ok(!sent().includes("slow2.bin"));
await page.click('.t-row:has-text("slow2.bin") [data-t="resume"]');
await until(async () => (await status("slow2.bin")) === "Uploaded", "resumed");
writeFileSync(join(watch, "slow3.bin"), "b".repeat(3000));
await until(async () => (await status("slow3.bin")) === "Uploading", "uploading slow3");
await page.click('.t-row:has-text("slow3.bin") [data-t="cancel"]');
await page.click("#btnMonitor"); await page.waitForTimeout(500); await page.click("#btnMonitor");
await page.waitForTimeout(6000);
assert.equal(await status("slow3.bin"), "Cancelled");
assert.ok(!sent().includes("slow3.bin"));
step("pause, resume and cancel; a cancelled file stays cancelled after a rescan");

await page.click('[data-nav="history"]');
await page.waitForSelector(".item.row");
await page.click(".item.row >> nth=0");
await page.screenshot({ path: join(root, "test/.out/history.png") });
await app.close();
assert.deepEqual(errors, []);
step("no renderer errors");
rmSync(tmp, { recursive: true, force: true });
