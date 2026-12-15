/**
 * Real adapter: builds the view from the engine's upload history (delivered over IPC).
 * There are no rename / move / download operations.
 */
import { typeOf, usageCategory } from '../../utils/fileTypes.js';

const api = window.stratus;
export const ACTIVITY = { queue: ['Uploading', 'Waiting', 'Paused'], failed: ['Failed'], history: null };

const ts = (s) => Date.parse(`${s.replace(' ', 'T')}Z`); // SQLite timestamps are UTC
const enc = (s) => 'd' + btoa(unescape(encodeURIComponent(s))).replace(/[^A-Za-z0-9]/g, (c) => ({ '+': '-', '/': '_', '=': '' })[c]);

function folderParts(path, root) {
  const norm = (p) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const p = norm(path);
  if (root) {
    const r = norm(root);
    if (p.toLowerCase() === r.toLowerCase()) return [];
    if (p.toLowerCase().startsWith(`${r.toLowerCase()}/`)) return p.slice(r.length + 1).split('/');
  }
  return ['Other locations', p.split('/').pop() || 'Drive'];
}

export class IpcAdapter {
  constructor() { this.snapshot = null; this.index = null; }

  setSnapshot(snapshot) { this.snapshot = snapshot; this.index = null; }

  async _state() {
    if (!this.snapshot) this.setSnapshot(await api.state());
    return this.snapshot;
  }

  async _index() {
    const s = await this._state();
    if (this.index) return this.index;
    const stars = new Set(s.stars);
    const folders = new Map();
    const latest = new Map();
    for (const r of s.uploads) if ((latest.get(r.file_path)?.version ?? -1) < r.version) latest.set(r.file_path, r);

    const ensure = (parts, time) => {
      let path = '', parentId = null;
      for (const name of parts) {
        path = path ? `${path}/${name}` : name;
        const id = enc(path);
        if (!folders.has(id)) folders.set(id, { id, parentId, path, name, type: 'folder', starred: stars.has(id), created: time, modified: time, trashedAt: null });
        const f = folders.get(id);
        f.modified = Math.max(f.modified, time);
        parentId = id;
      }
      return parentId;
    };
    for (const path of s.folders) ensure(path.split('/'), 0);

    const rows = s.uploads.filter((r) => r.status !== 'Deleted').map((r) => {
      const parts = r.virtual_path != null
        ? r.virtual_path.split('/').filter(Boolean)
        : folderParts(r.folder_path || r.file_path.replace(/[\\/][^\\/]*$/, ''), s.folder);
      const parentId = r.status === 'Uploaded' ? ensure(parts, ts(r.updated_at)) : null;
      const node = {
        id: `f${r.id}`, uploadId: r.id, type: 'file', parentId, name: r.telegram_file_name, size: r.size,
        created: ts(r.created_at), modified: ts(r.updated_at), starred: stars.has(`f${r.id}`), trashedAt: null,
        status: r.status, attempts: r.attempts, error: r.error_message, sourcePath: r.file_path,
        location: parts.join(' / ') || 'My files', path: parts.join('/'),
      };
      // Previews come from the local original, and only for its newest version.
      node.localUrl = r.exists && latest.get(r.file_path) === r ? `_file/${r.id}` : null;
      if (node.localUrl && typeOf(node) === 'image') node.thumbUrl = node.localUrl;
      return node;
    });

    const files = rows.filter((n) => n.status === 'Uploaded');
    for (const f of folders.values()) {
      f.childCount = 0; f.totalSize = 0;
      f.location = this._path(folders, f.parentId).map((x) => x.name).join(' / ') || 'My files';
    }
    for (const f of folders.values()) if (f.parentId) folders.get(f.parentId).childCount++;
    for (const n of files) {
      if (n.parentId) folders.get(n.parentId).childCount++;
      for (let id = n.parentId; id; id = folders.get(id).parentId) folders.get(id).totalSize += n.size ?? 0;
    }
    return (this.index = { rows, files, folders });
  }

  _path(folders, id) {
    const out = [];
    for (let f = folders.get(id); f; f = folders.get(f.parentId)) out.unshift({ id: f.id, name: f.name });
    return out;
  }

  async list({ scope, parentId, text }) {
    const { rows, files, folders } = await this._index();
    const all = [...folders.values(), ...files];
    if (scope in ACTIVITY) {
      const wanted = ACTIVITY[scope];
      const q = text.trim().toLowerCase();
      return rows.filter((n) => (!wanted || wanted.includes(n.status)) && n.name.toLowerCase().includes(q));
    }
    if (text) return all.filter((n) => n.name.toLowerCase().includes(text.trim().toLowerCase()));
    if (scope === 'recent') return [...files].sort((a, b) => b.modified - a.modified).slice(0, 50);
    if (scope === 'starred') return all.filter((n) => n.starred);
    return all.filter((n) => n.parentId === parentId);
  }

  async folderPath(id) { return (await this._index()).folders.get(id)?.path ?? ''; }

  /** Upload ids and folder paths covered by the selected nodes (folders include everything inside). */
  async expand(nodeIds) {
    const { rows, folders } = await this._index();
    const paths = nodeIds.map((id) => folders.get(id)?.path).filter(Boolean);
    const inside = (p) => paths.some((f) => p === f || p.startsWith(`${f}/`));
    const ids = rows.filter((r) => nodeIds.includes(r.id) || inside(r.path)).map((r) => r.uploadId);
    return { ids, paths };
  }

  /** What has to change to put the given nodes into folder `destId` (null = My files). */
  async planMove(nodeIds, destId) {
    const { rows, folders } = await this._index();
    const dest = destId ? folders.get(destId)?.path : '';
    if (dest === undefined) return null;
    const join = (...p) => p.filter(Boolean).join('/');
    const items = new Map();
    const moved = [];
    const roots = nodeIds.map((id) => folders.get(id)).filter(Boolean)
      .filter((f) => dest !== f.path && !dest.startsWith(`${f.path}/`) && join(dest, f.name) !== f.path);
    for (const f of roots) {
      const base = join(dest, f.name);
      for (const sub of folders.values()) if (sub.path === f.path || sub.path.startsWith(`${f.path}/`)) moved.push({ from: sub.path, to: base + sub.path.slice(f.path.length) });
      for (const r of rows) if (r.path === f.path || r.path.startsWith(`${f.path}/`)) items.set(r.uploadId, base + r.path.slice(f.path.length));
    }
    for (const r of rows) if (nodeIds.includes(r.id) && r.path !== dest && !items.has(r.uploadId)) items.set(r.uploadId, dest);
    if (!items.size && !moved.length) return null;
    // Remove old paths deepest-first only after all new ones exist.
    return { items: [...items].map(([id, folder]) => ({ id, folder })), folders: moved.reverse() };
  }

  /** Selected files are saved as themselves; each selected folder becomes a zip. */
  async planDownload(nodeIds) {
    const { rows, folders } = await this._index();
    const picked = nodeIds.map((id) => folders.get(id)).filter(Boolean);
    const inside = (path, f) => path === f.path || path.startsWith(`${f.path}/`);
    const zips = picked.filter((f) => !picked.some((o) => o !== f && inside(f.path, o))).map((f) => ({
      name: f.name,
      entries: rows.filter((r) => r.status === 'Uploaded' && inside(r.path, f))
        .map((r) => ({ id: r.uploadId, name: [r.path.slice(f.path.length + 1), r.name].filter(Boolean).join('/') })),
    }));
    const files = rows.filter((r) => r.status === 'Uploaded' && nodeIds.includes(r.id) && !picked.some((f) => inside(r.path, f))).map((r) => r.uploadId);
    return { files, folders: zips };
  }

  async getFolderTree() { return [...(await this._index()).folders.values()].sort((a, b) => a.name.localeCompare(b.name)); }
  async getPath(id) { return this._path((await this._index()).folders, id); }

  async getUsage() {
    const { files } = await this._index();
    const breakdown = {};
    let used = 0;
    for (const n of files) {
      const c = usageCategory(typeOf(n));
      breakdown[c] = (breakdown[c] || 0) + (n.size ?? 0);
      used += n.size ?? 0;
    }
    return { used, count: files.length, breakdown };
  }

  async getPreview(id) {
    const node = (await this._index()).rows.find((n) => n.id === id);
    if (!node?.localUrl || !['text', 'code'].includes(typeOf(node))) return null;
    const res = await fetch(node.localUrl, { headers: { Range: 'bytes=0-4095' } });
    return res.ok ? { type: 'text', mode: 'code', text: (await res.text()).slice(0, 4096) } : null;
  }

  setStarred(ids, value) { return api.star(ids, value); }
}
