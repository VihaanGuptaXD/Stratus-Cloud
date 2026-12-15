import { EventEmitter } from "node:events";
import { CustomFile } from "teleproto/client/uploads";
import { stat } from "node:fs/promises";

import {
  createUploadVersion,
  markUploading,
  markUploaded,
  markFailed,
  updateStatus,
  recoverInterruptedUploads,
  getWaitingUploads,
  retryFailedUpload,
  getUpload,
  setSize,
  setMessageId,
  setVirtualPath,
} from "./database";

import { calculateFileHash } from "./file-hash";

/** The part of TelegramClient the queue needs. */
export type Uploader = { sendFile(entity: any, params: any): Promise<any> };

/** "changed" = history rows changed, "progress" = bytes moved, "failed" = an upload failed. */
export const queueEvents = new EventEmitter();

type UploadJob = {
  id: number;
  filePath: string;
  telegramFileName: string;
  hash: string;
};

const queue: UploadJob[] = [];
const queued = new Set<string>();

const requeue = new Set<string>(); // changed again while queued or uploading

let processing = false;
// The running transfer. Setting isCanceled on its callback makes the library abort it.
let current: { id: number; callback: { isCanceled?: boolean } } | null = null;
let shuttingDown = false;
let aborted = false;
let client: Uploader | null = null;
let channel: any;
let generation = 0;

export function startQueue(uploader: Uploader, destination: unknown) {
  client = uploader;
  channel = destination;
  shuttingDown = false;
  aborted = false;
  generation++;
  queue.length = 0;
  queued.clear();
  requeue.clear();

  recoverInterruptedUploads();

  for (const item of getWaitingUploads()) {
    if (!item.file_hash) continue;

    queue.push({
      id: item.id,
      filePath: item.file_path,
      telegramFileName: item.telegram_file_name,
      hash: item.file_hash,
    });

    queued.add(item.file_path);
  }

  queueEvents.emit("changed");
  void processQueue();
}

export const isBusy = () => processing;

export type EnqueueResult = "queued" | "duplicate" | "skipped";

export async function enqueue(
  filePath: string,
  options: { manual?: boolean; virtualPath?: string } = {}
): Promise<EnqueueResult> {
  if (!client || shuttingDown) return "skipped";

  if (queued.has(filePath)) {
    requeue.add(filePath);
    return "skipped";
  }

  queued.add(filePath); // reserve before the first await so two events cannot double-queue
  const startedIn = generation;
  let added = false;

  try {
    const fileInfo = await stat(filePath);

    if (!fileInfo.isFile()) return "skipped";

    const hash = await calculateFileHash(filePath);

    if (startedIn !== generation || shuttingDown) return "skipped";

    const upload = createUploadVersion(filePath, hash, options.manual);

    if (!upload) return "duplicate"; // already uploaded and unchanged

    setSize(upload.id, fileInfo.size);
    if (options.virtualPath !== undefined) setVirtualPath(upload.id, options.virtualPath);
    updateStatus(upload.id, "Waiting");

    queue.push({
      id: upload.id,
      filePath,
      telegramFileName: upload.telegramFileName,
      hash,
    });
    added = true;

    queueEvents.emit("changed");
    void processQueue();
    return "queued";
  } catch (error) {
    queueEvents.emit("failed", { name: filePath, reason: error instanceof Error ? error.message : String(error) });
    return "skipped";
  } finally {
    if (!added && startedIn === generation) release(filePath);
  }
}

function release(filePath: string) {
  queued.delete(filePath);
  if (requeue.delete(filePath)) void enqueue(filePath);
}

async function processQueue() {
  if (processing) return;

  processing = true;

  try {
    while (queue.length > 0 && !shuttingDown) { 
      const job = queue.shift()!;
      let requeued = false;

      try {
        const fileInfo = await stat(job.filePath);

        if (!fileInfo.isFile()) {
          throw new Error("Original path is not a file.");
        }

        const hashBeforeUpload =
          await calculateFileHash(job.filePath);

        if (hashBeforeUpload !== job.hash) {
          throw new Error(
            "File changed before upload. A new version must be queued."
          );
        }

        const row = getUpload(job.id);
        if (!row || row.status !== "Waiting") continue; // paused, cancelled or removed while waiting

        markUploading(job.id);
        queueEvents.emit("changed");

        const telegramFile = new CustomFile(
          job.telegramFileName,
          fileInfo.size,
          job.filePath
        );

        let lastTime = Date.now();
        let lastBytes = 0;
        let speed = 0;

        const onProgress: { (progress: number): void; isCanceled?: boolean } = (progress: number) => {
          const fraction = Math.min(1, progress);
          const now = Date.now();
          const bytes = fraction * fileInfo.size;
          if (now - lastTime >= 500) {
            speed = ((bytes - lastBytes) * 1000) / (now - lastTime);
            lastTime = now;
            lastBytes = bytes;
          }
          queueEvents.emit("progress", { id: job.id, progress: fraction, speed });
        };
        current = { id: job.id, callback: onProgress };

        const message = await client!.sendFile(channel, {
          file: telegramFile,
          caption: row.virtual_path ? `${job.telegramFileName}\n📁 ${row.virtual_path}` : job.telegramFileName,
          forceDocument: true,
          parseMode: false, // names with _ or * must reach the channel unchanged
          progressCallback: onProgress,
        });

        if (aborted) return;
        if (message?.id) setMessageId(job.id, Number(message.id));

        const hashAfterUpload =
          await calculateFileHash(job.filePath);

        if (hashAfterUpload !== job.hash) {
          throw new Error(
            "File changed during upload. Check Telegram before retrying."
          );
        }

        markUploaded(job.id);
      } catch (error) {
        if (aborted) return; // leave it "Uploading": it is recovered on the next start

        if (current?.id === job.id && current.callback.isCanceled) {
          // Stopped by the user. If they already pressed Resume, start it again.
          if (getUpload(job.id)?.status === "Waiting") {
            queue.unshift(job);
            requeued = true;
          }
          continue;
        }

        const reason =
          error instanceof Error ? error.message : String(error);

        markFailed(job.id, reason);
        queueEvents.emit("failed", { name: job.telegramFileName, reason });
      } finally {
        current = null;
        if (!aborted) {
          if (!requeued) release(job.filePath);
          queueEvents.emit("changed");
        }
      }
    }
  } finally {
    processing = false;
  }
}

/** Stops the queue. With force, the current transfer is abandoned and retried next start. */
export async function closeQueue({ force = false } = {}) {
  shuttingDown = true;
  if (force) aborted = true;

  while (processing && !aborted) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  client = null;
}

export async function retryUpload(id: number) {
  const row = getUpload(id);
  if (!client || !row || row.status !== "Failed" || queued.has(row.file_path)) return false;

  let hash: string;
  try {
    hash = await calculateFileHash(row.file_path);
  } catch {
    markFailed(id, "The file no longer exists at its original location.");
    queueEvents.emit("changed");
    return false;
  }

  // The file was edited after the failure: queue its current content as a new version.
  if (hash !== row.file_hash) {
    updateStatus(id, "Superseded", row.error_message);
    await enqueue(row.file_path);
    queueEvents.emit("changed");
    return true;
  }

  if (!retryFailedUpload(id)) return false;

  queued.add(row.file_path);
  queue.push({
    id,
    filePath: row.file_path,
    telegramFileName: row.telegram_file_name,
    hash,
  });

  queueEvents.emit("changed");
  void processQueue();
  return true;
}

/** Pause or cancel. A running transfer is aborted; Telegram cannot resume it part-way. */
export function stopUpload(id: number, status: "Paused" | "Cancelled") {
  const row = getUpload(id);
  const allowed = status === "Paused" ? ["Waiting", "Uploading"] : ["Waiting", "Uploading", "Paused", "Failed"];
  if (!row || !allowed.includes(row.status)) return false;
  updateStatus(id, status);
  if (current?.id === id) current.callback.isCanceled = true;
  queueEvents.emit("changed");
  return true;
}

export function resumeUpload(id: number) {
  const row = getUpload(id);
  if (!client || !row || !["Paused", "Cancelled"].includes(row.status) || !row.file_hash) return false;
  updateStatus(id, "Waiting");
  if (current?.id !== id && !queue.some((job) => job.id === id)) {
    queued.add(row.file_path);
    queue.push({ id, filePath: row.file_path, telegramFileName: row.telegram_file_name, hash: row.file_hash });
  }
  queueEvents.emit("changed");
  void processQueue();
  return true;
}
