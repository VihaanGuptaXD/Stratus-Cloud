import { store } from '../state/store.js';
import * as actions from '../actions.js';

let fileDepth = 0; // dragenter/leave counter for OS files

const dropzone = document.getElementById('dropzone');
const dropLabel = document.getElementById('dropLabel');
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files') && !e.dataTransfer.types.includes('application/x-stratus');

function showDropzone(on) {
  if (on) dropLabel.textContent = `Drop to upload to “${store.get().app?.channel?.title ?? 'Telegram'}”`;
  dropzone.dataset.open = String(on);
}

const DRAG = 'application/x-stratus';
let dragged = [];

/** Folder id under the pointer: undefined = not a target, null = My files. */
function folderUnder(e) {
  const el = e.target.closest?.('.item[data-type="folder"], .tree-row, [data-folder], [data-nav="files"]');
  if (!el) return undefined;
  const id = el.dataset.nav === 'files' ? null : (el.dataset.folder ?? el.dataset.id) || null;
  const target = id === 'null' ? null : id;
  return dragged.includes(target) ? undefined : { el, id: target };
}

function initMoveDrag() {
  let marked = null;
  const mark = (el) => { marked?.classList.remove('drop-target'); marked = el; el?.classList.add('drop-target'); };
  document.addEventListener('dragstart', (e) => {
    const item = e.target.closest?.('.item');
    if (!item) return;
    const s = store.get();
    const id = item.dataset.id;
    dragged = s.selecting && s.selection.includes(id) ? s.selection : [id];
    e.dataTransfer.setData(DRAG, JSON.stringify(dragged));
    e.dataTransfer.effectAllowed = 'move';
  });
  document.addEventListener('dragover', (e) => {
    if (!e.dataTransfer.types.includes(DRAG)) return;
    const t = folderUnder(e);
    mark(t?.el ?? null);
    if (t) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }
  });
  document.addEventListener('drop', (e) => {
    if (!e.dataTransfer.types.includes(DRAG)) return;
    e.preventDefault();
    const t = folderUnder(e);
    mark(null);
    if (t && dragged.length) actions.moveTo(dragged, t.id);
  });
  document.addEventListener('dragend', () => { mark(null); dragged = []; });
}

/** Files dragged in from Windows upload; items dragged within the app move. */
export function initDnd() {
  initMoveDrag();
  document.addEventListener('dragenter', (e) => { if (hasFiles(e)) { fileDepth++; showDropzone(true); } });
  document.addEventListener('dragleave', (e) => { if (hasFiles(e)) { fileDepth = Math.max(0, fileDepth - 1); if (!fileDepth) showDropzone(false); } });
  document.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  document.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    fileDepth = 0;
    showDropzone(false);
    const files = [...e.dataTransfer.files];
    if (files.length) actions.uploadFiles(files);
  });
}
