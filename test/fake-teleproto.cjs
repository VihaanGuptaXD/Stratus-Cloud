// TEST ONLY. Stands in for Telegram; never part of the production build.
const fs = require("node:fs");
const remote = () => (fs.existsSync(process.env.REMOTE) ? JSON.parse(fs.readFileSync(process.env.REMOTE)) : []);
class StringSession { constructor(s) { this.s = s; } save() { return "SECRET-SESSION"; } }
class CustomFile { constructor(name, size, path) { Object.assign(this, { name, size, path }); } }
class TelegramClient {
  constructor(session) { this.session = session; this.connected = false; }
  async connect() { if (this.connected) return false; this.connected = true; return false; } // real library: false when already connected
  async destroy() { this.connected = false; }
  async logOut() { return true; }
  async getMe() { return { username: "tester" }; }
  async start(p) {
    await p.phoneNumber();
    for (;;) { if ((await p.phoneCode()) === "12345") return; if (await p.onError(new Error("PHONE_CODE_INVALID"))) throw new Error("AUTH_USER_CANCEL"); }
  }
  async deleteMessages(_c, ids) { fs.writeFileSync(process.env.REMOTE, JSON.stringify(remote().filter((m) => !ids.includes(m.id)))); return []; }
  async editMessage(_c, { message, text }) { fs.writeFileSync(process.env.REMOTE, JSON.stringify(remote().map((m) => (m.id === message ? { ...m, message: text } : m)))); }
  async *iterMessages() { for (const m of remote()) yield { id: m.id, message: m.message, document: { size: m.size } }; }
  async getMessages(_c, { ids }) { return ids.map((id) => remote().find((m) => m.id === id)).map((m) => m && { id: m.id, media: m.data, document: { size: m.size } }); }
  async *iterDownload(media, { signal }) {
    const buffer = Buffer.from(media, "base64");
    for (let i = 0; i < buffer.length; i += 1024) { if (signal.aborted) throw new Error("aborted"); await new Promise((r) => setTimeout(r, 5)); yield buffer.subarray(i, i + 1024); }
  }
  async *iterDialogs() { yield { isChannel: true, id: -100123n, title: "Vault", entity: { broadcast: true, creator: true } }; }
  async sendFile(_c, { file, progressCallback }) {
    if (file.name.startsWith("fail") && !fs.existsSync(process.env.ALLOW)) throw new Error("NETWORK_DOWN");
    const delay = file.name.startsWith("slow") ? 700 : 60;
    for (let i = 1; i <= 5; i++) {
      await new Promise((r) => setTimeout(r, delay));
      if (progressCallback.isCanceled) throw new Error("USER_CANCELED"); // same behaviour as the real uploader
      progressCallback(i / 5);
    }
    fs.appendFileSync(process.env.SENT, file.name + "\n");
    const all = remote();
    const id = all.reduce((m, x) => Math.max(m, x.id), 0) + 1;
    all.push({ id, message: arguments[1].caption, size: file.size, data: fs.readFileSync(file.path).toString("base64") });
    fs.writeFileSync(process.env.REMOTE, JSON.stringify(all));
    return file.name === "notes.txt" ? {} : { id }; // {} = an older record with no saved message id
  }
}
module.exports = { TelegramClient, StringSession, CustomFile };
