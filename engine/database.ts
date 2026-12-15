
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, statSync } from "node:fs";
import { basename, dirname, parse } from "node:path";

let db: DatabaseSync;

const SCHEMA = `
  CREATE TABLE uploads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_name TEXT NOT NULL,
    file_path TEXT NOT NULL,
    folder_path TEXT NOT NULL,
    telegram_file_name TEXT NOT NULL,
    file_hash TEXT,
    version INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'Waiting',
    attempts INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`;

export function openDatabase(file: string) {
  mkdirSync(dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout = 10000;");
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("CREATE TABLE IF NOT EXISTS schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);");
  migrate();
}

function columns(table: string) {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
}

function migrate() {
  const version = db.prepare("SELECT value FROM schema_meta WHERE key = 'schema_version'").get();

  if (!version) {
    db.exec("BEGIN");
    try {
      const legacy = columns("uploads").length > 0; // a fresh install has no table yet
      if (legacy) db.exec("ALTER TABLE uploads RENAME TO uploads_old;");
      db.exec(SCHEMA);
      if (legacy) {
        db.exec(`
          INSERT INTO uploads (file_name, file_path, folder_path, telegram_file_name, file_hash,
            version, status, attempts, error_message, created_at, updated_at)
          SELECT file_name, file_path, '', file_name, file_hash, 0, status, attempts,
            error_message, created_at, updated_at
          FROM uploads_old;
          DROP TABLE uploads_old;
        `);
      }
      db.exec("INSERT INTO schema_meta (key, value) VALUES ('schema_version', '2');");
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  // Additive columns only; older tools can still read the database.
  const have = columns("uploads");
  if (!have.includes("size")) db.exec("ALTER TABLE uploads ADD COLUMN size INTEGER;");
  if (!have.includes("message_id")) db.exec("ALTER TABLE uploads ADD COLUMN message_id INTEGER;");
  if (!have.includes("virtual_path")) db.exec("ALTER TABLE uploads ADD COLUMN virtual_path TEXT;");
  db.exec("CREATE TABLE IF NOT EXISTS folders (path TEXT PRIMARY KEY);");
  db.exec("CREATE INDEX IF NOT EXISTS idx_uploads_path ON uploads(file_path);");
  db.exec("CREATE INDEX IF NOT EXISTS idx_uploads_hash ON uploads(file_hash);");
  db.exec("CREATE TABLE IF NOT EXISTS stars (node_id TEXT PRIMARY KEY);");
}


export function createUploadVersion(
  filePath: string,
  hash: string,
  manual = false
) {
  const fileName = basename(filePath);
  const folderPath = dirname(filePath);

  const previous = db.prepare(`
    SELECT *
    FROM uploads
    WHERE file_path = ?
    ORDER BY version DESC
    LIMIT 1
  `).get(filePath) as
    | {
        id: number;
        file_hash: string | null;
        version: number;
        telegram_file_name: string;
        status: string;
      }
    | undefined;

  // Same content: skip if already uploaded.
  // Otherwise reuse the existing pending/failed version.
  if (previous?.file_hash === hash) {
    if (previous.status === "Uploaded") {
      return null;
    }

    // Deleted by the user: folder rescans must not bring it back, an explicit upload may.
    // Paused and cancelled uploads likewise stay that way across rescans.
    if (["Deleted", "Cancelled", "Paused"].includes(previous.status)) {
      if (!manual) return null;
      db.prepare("UPDATE uploads SET status = 'Waiting', message_id = NULL, error_message = NULL WHERE id = ?").run(previous.id);
    }

    return {
      id: previous.id,
      fileName,
      telegramFileName: previous.telegram_file_name,
      version: previous.version,
    };
  }

  const versionNumber = previous ? previous.version + 1 : 0;
  const parsed = parse(fileName);

  const telegramFileName =
    versionNumber === 0
      ? fileName
      : `${parsed.name} (${versionNumber})${parsed.ext}`;

  const result = db.prepare(`
    INSERT INTO uploads (
      file_name,
      file_path,
      folder_path,
      telegram_file_name,
      file_hash,
      version
    )
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    fileName,
    filePath,
    folderPath,
    telegramFileName,
    hash,
    versionNumber
  );

  db.prepare("UPDATE uploads SET virtual_path = (SELECT virtual_path FROM uploads WHERE file_path = ? AND id <> ? ORDER BY version DESC LIMIT 1) WHERE id = ?")
    .run(filePath, result.lastInsertRowid, result.lastInsertRowid);

  return {
    id: Number(result.lastInsertRowid),
    fileName,
    telegramFileName,
    version: versionNumber,
  };
}


export function updateStatus(
  id: number,
  status: string,
  errorMessage: string | null = null
) {
  db.prepare(`
    UPDATE uploads
    SET status = ?,
        error_message = ?,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(status, errorMessage, id);
}

export function markUploading(id: number) {
  db.prepare(`
    UPDATE uploads
    SET status = 'Uploading',
        attempts = attempts + 1,
        error_message = NULL,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(id);
}

export function markUploaded(id: number) {
  updateStatus(id, "Uploaded");
}

export function markFailed(id: number, reason: string) {
  updateStatus(id, "Failed", reason);
}

export function recoverInterruptedUploads() {
  const result = db.prepare(`
    UPDATE uploads
    SET status = 'Waiting',
        error_message = 'Previous upload was interrupted.',
        updated_at = CURRENT_TIMESTAMP
    WHERE status = 'Uploading'
  `).run();

  return result.changes;
}

export function getAllUploads() {
  return db.prepare(`
    SELECT * FROM uploads ORDER BY id DESC
  `).all();
}
export function getWaitingUploads() {
  return db.prepare(`
    SELECT id, file_path, telegram_file_name, file_hash
    FROM uploads
    WHERE status = 'Waiting'
    ORDER BY id ASC
  `).all() as {
    id: number;
    file_path: string;
    telegram_file_name: string;
    file_hash: string | null;
  }[];
}
export function closeDatabase() {
  db.close();
}

export function getQueueStats() {
  return db.prepare(`
    SELECT
      COUNT(CASE WHEN status = 'Waiting' THEN 1 END) AS waiting,
      COUNT(CASE WHEN status = 'Uploading' THEN 1 END) AS uploading,
      COUNT(CASE WHEN status = 'Uploaded' THEN 1 END) AS completed,
      COUNT(CASE WHEN status = 'Failed' THEN 1 END) AS failed
    FROM uploads
  `).get() as {
    waiting: number;
    uploading: number;
    completed: number;
    failed: number;
  };
}

export function getFailedUploads() {
  return db.prepare(`
    SELECT id, file_path, telegram_file_name, error_message, attempts
    FROM uploads
    WHERE status = 'Failed'
    ORDER BY id ASC
  `).all() as {
    id: number;
    file_path: string;
    telegram_file_name: string;
    error_message: string | null;
    attempts: number;
  }[];
}

export function retryFailedUpload(id: number) {
  const result = db.prepare(`
    UPDATE uploads
    SET status = 'Waiting',
        error_message = NULL,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'Failed'
  `).run(id);

  return result.changes > 0;
}


export type UploadRow = {
  id: number;
  file_name: string;
  file_path: string;
  folder_path: string;
  telegram_file_name: string;
  file_hash: string | null;
  version: number;
  status: string;
  attempts: number;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  size: number | null;
  message_id: number | null;
  virtual_path: string | null;
};

export function getUpload(id: number) {
  return db.prepare("SELECT * FROM uploads WHERE id = ?").get(id) as UploadRow | undefined;
}

export function setSize(id: number, size: number) {
  db.prepare("UPDATE uploads SET size = ? WHERE id = ?").run(size, id);
}

export function setMessageId(id: number, messageId: number) {
  db.prepare("UPDATE uploads SET message_id = ? WHERE id = ?").run(messageId, id);
}

export function getStars() {
  return (db.prepare("SELECT node_id FROM stars").all() as { node_id: string }[]).map((r) => r.node_id);
}

export function setStar(nodeId: string, on: boolean) {
  db.prepare(on ? "INSERT OR IGNORE INTO stars (node_id) VALUES (?)" : "DELETE FROM stars WHERE node_id = ?").run(nodeId);
}

/** Copies history from the command-line tool's uploads.db so old files are not sent twice. */
export function importHistory(sourceFile: string) {
  const source = new DatabaseSync(sourceFile, { readOnly: true });
  try {
    const rows = source.prepare("SELECT * FROM uploads ORDER BY id ASC").all() as UploadRow[];
    const exists = db.prepare("SELECT 1 FROM uploads WHERE file_path = ? AND version = ?");
    const insert = db.prepare(`
      INSERT INTO uploads (file_name, file_path, folder_path, telegram_file_name, file_hash,
        version, status, attempts, error_message, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    let added = 0;
    db.exec("BEGIN");
    try {
      for (const r of rows) {
        if (exists.get(r.file_path, r.version ?? 0)) continue;
        const inserted = insert.run(r.file_name, r.file_path, r.folder_path ?? "", r.telegram_file_name ?? r.file_name,
          r.file_hash, r.version ?? 0, r.status === "Uploading" ? "Waiting" : r.status,
          r.attempts, r.error_message, r.created_at, r.updated_at);
        const size = statSync(r.file_path, { throwIfNoEntry: false })?.size;
        if (size !== undefined) setSize(Number(inserted.lastInsertRowid), size);
        added++;
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return added;
  } finally {
    source.close();
  }
}

/** App folders. Telegram channels have no folders, so these live here and in file captions. */
export function setVirtualPath(id: number, path: string) {
  db.prepare("UPDATE uploads SET virtual_path = ? WHERE id = ?").run(path, id);
}

export function getFolders() {
  return (db.prepare("SELECT path FROM folders").all() as { path: string }[]).map((r) => r.path);
}

export function addFolder(path: string) {
  db.prepare("INSERT OR IGNORE INTO folders (path) VALUES (?)").run(path);
}

export function removeFolder(path: string) {
  db.prepare("DELETE FROM folders WHERE path = ? OR substr(path, 1, ?) = ?").run(path, path.length + 1, `${path}/`);
}

export function markDeleted(id: number) {
  db.prepare("UPDATE uploads SET status = 'Deleted', message_id = NULL, error_message = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(id);
}
