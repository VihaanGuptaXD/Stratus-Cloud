import chokidar, { type FSWatcher } from "chokidar";
import { relative, sep } from "node:path";
import { enqueue } from "./upload-queue";

let watcher: FSWatcher | null = null;

export async function startWatching(folder: string, onError: (message: string) => void) {
  await stopWatching();
  watcher = chokidar.watch(folder, {
    persistent: true,
    ignoreInitial: false,
    awaitWriteFinish: { stabilityThreshold: 3000, pollInterval: 500 },
    // Skip hidden files and folders inside the watched folder (not in its parents).
    ignored: (path: string) => relative(folder, path).split(sep).some((p) => p.startsWith(".") && p !== ".."),
  });
  watcher.on("add", (path) => void enqueue(path));
  watcher.on("change", (path) => void enqueue(path)); // edits become new versions
  watcher.on("error", (error) => onError(error instanceof Error ? error.message : String(error)));
}

export async function stopWatching() {
  const current = watcher;
  watcher = null;
  await current?.close();
}
