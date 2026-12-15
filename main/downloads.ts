import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdtemp, open, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, parse } from "node:path";
import { pipeline } from "node:stream/promises";
import { ZipFile } from "yazl";

export type Entry = { id: number; name: string; hash: string | null; media: unknown; size: number };
export type Job = { name: string; dest: string; zip: boolean; entries: Entry[] };
export type Download = {
  key: string; name: string; dest: string; status: "waiting" | "active" | "done" | "error" | "cancelled";
  done: number; size: number; speed: number; error?: string;
};
type Fetch = (media: unknown, signal: AbortSignal) => AsyncIterable<Buffer>;

/** Characters Windows rejects in file names; also stops "../" from leaving the target folder. */
export function safeName(name: string) {
  const clean = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "");
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? `_${clean}` : clean || "file";
}

export function freePath(path: string, taken: (p: string) => boolean = existsSync) {
  const { dir, name, ext } = parse(path);
  let next = path;
  for (let i = 1; taken(next); i++) next = join(dir, `${name} (${i})${ext}`);
  return next;
}

export class Downloads {
  list: Download[] = [];
  private jobs = new Map<string, { job: Job; abort: AbortController }>();
  private running: Promise<void> | null = null;
  private counter = 0;

  constructor(private fetch: Fetch, private changed: () => void) {}

  add(job: Job) {
    const key = `dl${++this.counter}`;
    this.jobs.set(key, { job, abort: new AbortController() });
    this.list.push({ key, name: job.name, dest: job.dest, status: "waiting", done: 0, speed: 0, size: job.entries.reduce((n, e) => n + e.size, 0) });
    this.changed();
    this.running ??= this.run().finally(() => { this.running = null; });
  }

  cancel(key: string) {
    const item = this.list.find((d) => d.key === key);
    if (!item || (item.status !== "waiting" && item.status !== "active")) return;
    item.status = "cancelled";
    this.jobs.get(key)?.abort.abort();
    this.changed();
  }

  async stopAll() {
    for (const d of this.list) this.cancel(d.key);
    await this.running;
  }

  clear() {
    this.list = this.list.filter((d) => d.status === "waiting" || d.status === "active");
    this.changed();
  }

  private async run() {
    for (let item; (item = this.list.find((d) => d.status === "waiting")); ) {
      const { job, abort } = this.jobs.get(item.key)!;
      item.status = "active";
      this.changed();
      let temp: string | null = null;
      try {
        if (!job.zip) {
          await this.file(job.entries[0], job.dest, item, abort.signal);
        } else {
          temp = await mkdtemp(join(tmpdir(), "stratus-zip-"));
          const zip = new ZipFile();
          const used = new Set<string>();
          for (const [i, entry] of job.entries.entries()) {
            const local = join(temp, String(i));
            await this.file(entry, local, item, abort.signal);
            const inside = entry.name.split("/").map(safeName).join("/");
            const unique = freePath(inside, (p) => used.has(p.toLowerCase().replace(/\\/g, "/"))).replace(/\\/g, "/");
            used.add(unique.toLowerCase());
            zip.addFile(local, unique, { compress: false }); // media does not shrink; storing is fast
          }
          zip.end();
          await pipeline(zip.outputStream, createWriteStream(`${job.dest}.part`), { signal: abort.signal });
          await rename(`${job.dest}.part`, job.dest);
        }
        item.status = "done";
      } catch (error) {
        if (!abort.signal.aborted) {
          item.status = "error";
          item.error = error instanceof Error ? error.message : String(error);
        }
        await rm(`${job.dest}.part`, { force: true });
      } finally {
        if (temp) await rm(temp, { recursive: true, force: true });
        this.jobs.delete(item.key);
        this.changed();
      }
    }
  }

  /** Streams one message to disk and checks it against the SHA-256 recorded at upload. */
  private async file(entry: Entry, dest: string, item: Download, signal: AbortSignal) {
    const part = `${dest}.part`;
    const handle = await open(part, "w");
    const hash = createHash("sha256");
    let time = Date.now();
    let bytes = item.done;
    try {
      for await (const chunk of this.fetch(entry.media, signal)) {
        signal.throwIfAborted();
        await handle.writeFile(chunk);
        hash.update(chunk);
        item.done += chunk.length;
        if (Date.now() - time >= 300) {
          item.speed = ((item.done - bytes) * 1000) / (Date.now() - time);
          time = Date.now();
          bytes = item.done;
          this.changed();
        }
      }
      signal.throwIfAborted();
    } catch (error) {
      await handle.close();
      await rm(part, { force: true });
      throw error;
    }
    await handle.close();
    if (entry.hash && hash.digest("hex") !== entry.hash) {
      await rm(part, { force: true });
      throw new Error(`${parse(entry.name).base} does not match what was uploaded (integrity check failed).`);
    }
    await rename(part, dest);
  }
}
