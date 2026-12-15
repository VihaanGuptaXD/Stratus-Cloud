/**
 * Actions: the only layer that mutates the store and calls the storage service.
 * UI components call these; they never touch `storage` directly.
 */
import { store } from './state/store.js';
import { storage } from './services/storageService.js';
import { toast } from './ui/toast.js';
import { plural } from './utils/format.js';
import { confirmDialog, openDialog, promptName } from './ui/dialog.js';
import { esc } from './utils/format.js';

/* ------------------------------- loading ------------------------------- */
let loadSeq = 0;

export async function loadLibrary() {
  const seq = ++loadSeq;
  const s = store.get();
  const [items, tree, usage, crumbs] = await Promise.all([
    storage.list({ scope: s.scope, parentId: s.folderId, text: s.query }),
    storage.getFolderTree(),
    storage.getUsage(),
    storage.getPath(s.folderId),
  ]);
  if (seq !== loadSeq) return; // a newer load superseded this one
  const ids = new Set(items.map((i) => i.id));
  const cur = store.get();
  store.set({
    items, tree, usage, crumbs, loading: false,
    selection: cur.selection.filter((id) => ids.has(id)),
    focus: ids.has(cur.focus) ? cur.focus : null,
    quickLookId: cur.quickLookId && ids.has(cur.quickLookId) ? cur.quickLookId : null,
  });
}

function ancestorsOf(id, tree) {
  const m = new Map(tree.map((f) => [f.id, f]));
  const out = [];
  let cur = m.get(id)?.parentId;
  while (cur) { out.push(cur); cur = m.get(cur)?.parentId; }
  return out;
}

export async function navigate({ scope = 'folder', folderId = null } = {}) {
  const s = store.get();
  const patch = {
    scope, folderId: scope === 'folder' ? folderId : null,
    query: '', selection: [], selecting: false, focus: null, anchor: null, cursor: null, filter: 'all', quickLookId: null,
  };
  if (['recent', 'queue', 'failed', 'history'].includes(scope)) patch.sort = { key: 'modified', dir: 'desc' };
  else if (['recent', 'queue', 'failed', 'history'].includes(s.scope)) patch.sort = { key: 'name', dir: 'asc' };
  if (patch.folderId) patch.expanded = [...new Set([...s.expanded, ...ancestorsOf(patch.folderId, s.tree)])];
  store.set(patch);
  await loadLibrary();
}

export async function setQuery(text) {
  if (text === store.get().query) return;
  store.set({ query: text, selection: [], anchor: null, cursor: null });
  await loadLibrary();
}

/* ------------------------------- view state ------------------------------- */
export const setView = (view) => store.set({ view });
export const setFilter = (filter) => store.set({ filter, selection: [] });
export const setSort = (key, dir) => store.set({ sort: { key, dir } });
export function toggleSort(key) {
  const { sort } = store.get();
  store.set({ sort: { key, dir: sort.key === key && sort.dir === 'asc' ? 'desc' : 'asc' } });
}
export const toggleSidebar = () => store.set((s) => ({ sidebarOpen: !s.sidebarOpen }));
export const toggleDetails = () => store.set((s) => ({ detailsOpen: !s.detailsOpen }));
export const setSidebar = (open) => store.set({ sidebarOpen: open });
export const setDetails = (open) => store.set({ detailsOpen: open });
export function toggleExpanded(id) {
  store.set((s) => ({ expanded: s.expanded.includes(id) ? s.expanded.filter((x) => x !== id) : [...s.expanded, id] }));
}

/* ------------------------------- selection ------------------------------- */
export const select = (ids, anchor = ids[0] ?? null, cursor = ids[ids.length - 1] ?? null) =>
  store.set({ selection: ids, anchor, cursor });
export const clearSelection = () => store.set({ selection: [], anchor: null, cursor: null });
export const setSelecting = (on) => store.set({ selecting: on, selection: [], focus: null, anchor: null, cursor: null });
export const focusItem = (id) => store.set({ focus: id, cursor: id });

/* ------------------------------- engine ------------------------------- */
const api = window.stratus;

/** Runs an engine command and shows its error, if any. */
export async function run(promise) {
  try { return await promise; }
  catch (e) { toast({ message: e.message, tone: 'error', duration: 8000 }); return undefined; }
}

const nameOf = (id) => store.get().items.find((i) => i.id === id)?.name;

export async function toggleStar(ids) {
  const items = store.get().items.filter((i) => ids.includes(i.id));
  const value = !items.every((i) => i.starred);
  const label = ids.length === 1 ? `“${nameOf(ids[0]) ?? 'Item'}”` : plural(ids.length, 'item');
  await run(storage.setStarred(ids, value));
  toast({ message: value ? `Starred ${label}` : `Removed star from ${label}` });
}

function report(r) {
  if (!r) return;
  const parts = [];
  if (r.queued) parts.push(`${plural(r.queued, 'file')} queued`);
  if (r.duplicate) parts.push(`${r.duplicate} already uploaded`);
  if (r.skipped) parts.push(`${r.skipped} skipped (folders or already in the queue)`);
  if (parts.length) toast({ message: parts.join(' · ') });
}
/** The app folder currently open, so uploads and new folders land there. */
const currentPath = async () => {
  const s = store.get();
  return s.scope === 'folder' && s.folderId ? storage.folderPath(s.folderId) : '';
};
export const pickAndUpload = async (folder = false) => report(await run(api.pickAndUpload(folder, await currentPath())));
export const uploadFiles = async (files) => report(await run(api.uploadFiles(files, await currentPath())));

export async function newFolder() {
  const parent = await currentPath();
  if (store.get().scope !== 'folder') navigate({ folderId: null });
  await promptName({
    title: 'New folder', confirmLabel: 'Create',
    onSubmit: async (name) => { try { await api.createFolder(parent, name); } catch (e) { return e.message; } },
  });
}

export async function remove(nodeIds) {
  const { ids, paths } = await storage.expand(nodeIds);
  if (!ids.length && !paths.length) return;
  const what = paths.length ? `${plural(paths.length, 'folder')} and ${plural(ids.length, 'file')}` : plural(ids.length, 'file');
  const ok = await confirmDialog({
    title: 'Delete from Telegram?', danger: true, confirmLabel: 'Delete',
    message: `${what} will be permanently deleted from your channel. Files on this computer are kept. This cannot be undone.`,
  });
  if (!ok) return;
  const r = await run(api.remove(ids, paths));
  if (!r) return;
  setSelecting(false);
  if (r.notFound.length) toast({ message: `Not found in the channel, so kept: ${r.notFound.slice(0, 3).join(', ')}${r.notFound.length > 3 ? '…' : ''}. Delete these in Telegram.`, tone: 'error', duration: 12000 });
  else toast({ message: 'Deleted from Telegram' });
}
export const retry = (nodes) => run(api.retry(nodes.filter((n) => n.status === 'Failed').map((n) => n.uploadId)));
export const reveal = (node) => run(api.reveal(node.uploadId));
export const chooseFolder = () => run(api.chooseFolder());
export const toggleMonitoring = () => run(store.get().app?.monitoring ? api.stopMonitoring() : api.startMonitoring());

/* ------------------------------- transfers ------------------------------- */
const hidden = new Set();   // finished rows the user dismissed
const sessionStart = Date.now() - 1000; // SQLite timestamps have one-second precision

function transfersFrom(app) {
  const rows = [...app.uploads].reverse();
  const out = [];
  for (const r of rows) {
    if (r.status === 'Uploading' || r.status === 'Waiting') { hidden.delete(r.id); }
    const queued = ['Uploading', 'Waiting', 'Paused'].includes(r.status);
    const recent = Date.parse(`${r.updated_at.replace(' ', 'T')}Z`) >= sessionStart;
    if ((!queued && !recent) || hidden.has(r.id) || r.status === 'Superseded' || r.status === 'Deleted' || r.status === 'Cancelled') continue;
    const live = app.active?.id === r.id ? app.active : null;
    const status = { Uploading: 'active', Waiting: 'waiting', Uploaded: 'done', Failed: 'error', Paused: 'paused' }[r.status];
    out.push({ id: r.id, kind: 'upload', name: r.telegram_file_name, size: r.size, status, error: r.error_message, progress: live?.progress ?? (status === 'done' ? 1 : 0), speed: live?.speed ?? 0 });
  }
  const rank = { active: 0, waiting: 1, paused: 2, error: 3, done: 4 };
  return out.sort((a, b) => rank[a.status] - rank[b.status]).slice(0, 30);
}

export const dismissTransfers = () => {
  store.get().transfers.forEach((t) => { if (t.kind === 'upload') hidden.add(t.id); });
  store.set({ transfers: store.get().transfers.filter((t) => t.kind === 'download' && (t.status === 'active' || t.status === 'waiting')) });
  run(api.clearDownloads());
};

const downloadRows = (list) => list.map((d) => ({
  id: d.key, kind: 'download', name: d.name, size: d.size, status: d.status, error: d.error,
  progress: d.size ? d.done / d.size : 0, speed: d.speed,
})).reverse();
const allTransfers = (app, downloads) => [...downloadRows(downloads), ...transfersFrom(app)];

export async function download(nodeIds) {
  const spec = await storage.planDownload(nodeIds);
  if (await run(api.download(spec))) setSelecting(false);
}
export const cancelDownload = (key) => run(api.cancelDownload(key));
export const revealDownload = (key) => run(api.revealDownload(key));

const uploadIds = (nodeIds) => store.get().items.filter((n) => nodeIds.includes(n.id) && n.uploadId).map((n) => n.uploadId);
export const controlUploads = (verb, ids) => run(api[verb](ids));
export const controlNodes = (verb, nodeIds) => controlUploads(verb, uploadIds(nodeIds));
export const controlAll = (verb) => {
  const wanted = verb === 'resume' ? ['Paused'] : ['Waiting', 'Uploading'];
  return controlUploads(verb, store.get().app.uploads.filter((r) => wanted.includes(r.status)).map((r) => r.id));
};

function applyState(app) {
  storage.setSnapshot(app);
  store.set({ app, transfers: allTransfers(app, store.get().downloads) });
  return loadLibrary();
}

export async function initEngine() {
  api.onState(applyState);
  api.onDownloads((downloads) => store.set({ downloads, transfers: allTransfers(store.get().app, downloads) }));
  api.onProgress((p) => store.set((s) => ({ transfers: s.transfers.map((t) => (t.id === p.id ? { ...t, status: 'active', progress: p.progress, speed: p.speed } : t)) })));
  api.onNotice((message) => toast({ message, tone: 'error', duration: 8000 }));
  await applyState(await api.state());
}

/** Preview content for the details panel / quick look. Goes through the service like everything else. */
export const getPreview = (id) => storage.getPreview(id);

export const openQuickLook = (id) => store.set({ quickLookId: id });
export const closeQuickLook = () => store.set({ quickLookId: null });

/* --------------------------------- move --------------------------------- */
export async function moveTo(nodeIds, destId) {
  const plan = await storage.planMove(nodeIds, destId);
  if (!plan) { toast({ message: 'Already there, or a folder can’t go inside itself.' }); return; }
  const r = await run(api.move(plan.items, plan.folders));
  if (!r) return;
  setSelecting(false);
  if (r.notFound.length) toast({ message: `Couldn’t find in the channel, so not moved: ${r.notFound.slice(0, 3).join(', ')}`, tone: 'error', duration: 10000 });
  else toast({ message: plan.items.length ? `Moved ${plural(plan.items.length, 'file')}` : 'Folder moved' });
}

export async function moveDialog(nodeIds) {
  const tree = await storage.getFolderTree();
  const paths = nodeIds.map((id) => tree.find((f) => f.id === id)?.path).filter(Boolean);
  const allowed = tree.filter((f) => !paths.some((p) => f.path === p || f.path.startsWith(`${p}/`)))
    .sort((a, b) => a.path.localeCompare(b.path));
  const option = (id, name, depth) => `<label class="pick" style="--depth:${depth}"><input type="radio" name="dest" value="${id}" /><span>${esc(name)}</span></label>`;
  let dest;
  const ok = await openDialog({
    title: 'Move to', confirmLabel: 'Move', width: 420,
    body: `<div class="pick-list">${option('', 'My files', 0)}${allowed.map((f) => option(f.id, f.name, f.path.split('/').length)).join('')}</div>`,
    onSubmit: (el) => { const c = el.querySelector('[name=dest]:checked'); if (!c) return 'Choose a folder.'; dest = c.value || null; },
  });
  if (ok) await moveTo(nodeIds, dest);
}
