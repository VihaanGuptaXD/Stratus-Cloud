import { store } from '../state/store.js';
import { targetIds, selectedNodes, visibleItems, scopeTitle } from '../state/selectors.js';
import * as actions from '../actions.js';
import { canDownload } from './contextMenus.js';
import * as cmd from './commands.js';
import { icon } from './icons.js';
import { previewHtml, hydratePreview } from './preview.js';
import { typeInfo, TYPES } from '../utils/fileTypes.js';
import { esc, formatBytes, formatDateLong, plural } from '../utils/format.js';

const inner = document.getElementById('detailsInner');

const row = (k, v) => `<div class="d-row"><dt>${k}</dt><dd class="selectable">${v}</dd></div>`;
const btn = (c, ic, label, extra = '') => `<button class="d-btn${extra}" data-cmd="${c}">${icon(ic, 16)}<span>${label}</span></button>`;
const sizeOf = (n) => (n.type === 'folder' ? n.totalSize ?? 0 : n.size ?? 0);

function locationOf(n, s) {
  if (n.location) return esc(n.location);
  return esc(['My files', ...s.crumbs.map((c) => c.name)].join(' / '));
}

function header() {
  return `<div class="d-head"><span>Details</span><button class="icon-btn sm" data-cmd="close" aria-label="Close details">${icon('x', 15)}</button></div>`;
}

function summary(s) {
  const items = visibleItems(s);
  const total = items.reduce((a, n) => a + sizeOf(n), 0);
  const ic = s.scope === 'starred' ? 'star' : s.scope === 'recent' ? 'clock' : s.folderId ? 'folder' : 'drawer';
  return `${header()}
    <div class="d-body">
      <div class="d-hero"><span class="ficon" style="color:var(--k-folder)">${icon(ic, 40)}</span></div>
      <div class="d-title"><h2 class="selectable">${esc(scopeTitle(s))}</h2><p>${plural(items.length, 'item')}${items.length ? ` · ${formatBytes(total)}` : ''}</p></div>
      <p class="d-hint">Select a file or folder to see its details and a preview.</p>
    </div>`;
}

function single(n, s) {
  const t = typeInfo(n);
  const failed = n.status === 'Failed';
  const actionsHtml = (canDownload(n) ? btn('download', 'download', 'Download') : '') +
    (['Waiting', 'Uploading'].includes(n.status) ? btn('pause', 'pause', 'Pause') + btn('cancel', 'x', 'Cancel') : '') +
    (n.status === 'Paused' ? btn('resume', 'play', 'Resume') + btn('cancel', 'x', 'Cancel') : '') + (n.type === 'file' ? btn('reveal', 'folder', 'Show in folder') : btn('open', 'folder-open', 'Open')) +
    (failed ? btn('retry', 'restore', 'Retry') : '') + btn('star', 'star', n.starred ? 'Unstar' : 'Star', n.starred ? ' on' : '') + btn('move', 'folder', 'Move') + btn('delete', 'trash', 'Delete');
  const hero = n.type === 'folder'
    ? `<div class="d-hero"><span class="ficon" style="color:var(--k-folder)">${icon('folder', 52)}</span></div>`
    : `<div class="d-preview">${previewHtml(n)}</div>`;
  const size = n.size == null ? '—' : `${formatBytes(n.size)} <span class="dim">(${n.size.toLocaleString()} bytes)</span>`;
  return `${header()}
    <div class="d-body">
      ${hero}
      <div class="d-title"><h2 class="selectable" title="${esc(n.name)}">${esc(n.name)}</h2><p>${t.label}${n.type === 'file' ? ` · ${formatBytes(n.size)}` : ''}</p></div>
      <div class="d-actions">${actionsHtml}</div>
      <dl class="d-meta">
        ${row('Kind', t.label)}
        ${n.type === 'folder' ? row('Contains', plural(n.childCount ?? 0, 'item')) + row('Total size', formatBytes(n.totalSize ?? 0))
          : row('Size', size) + row('Status', esc(n.status)) + row('Attempts', String(n.attempts)) + row('Source', esc(n.sourcePath)) + (n.error ? row('Note', esc(n.error)) : '')}
        ${row('Location', locationOf(n, s))}
        ${row('Updated', formatDateLong(n.modified))}
        ${row('First seen', formatDateLong(n.created))}
      </dl>
    </div>`;
}

function many(sel) {
  const total = sel.reduce((a, n) => a + sizeOf(n), 0);
  const stack = sel.slice(0, 3).map((n, i) => `<span class="stack-ic" style="--k:${i}; color:${typeInfo(n).color}">${icon(typeInfo(n).icon, 30)}</span>`).join('');
  return `${header()}
    <div class="d-body">
      <div class="d-hero stack">${stack}</div>
      <div class="d-title"><h2>${plural(sel.length, 'item')} selected</h2><p>${formatBytes(total)} total</p></div>
      <div class="d-actions">${(sel.some((n) => n.status === 'Failed') ? btn('retry', 'restore', 'Retry') : '') + btn('star', 'star', 'Star') + btn('delete', 'trash', 'Delete')}</div>
    </div>`;
}

function render() {
  const s = store.get();
  if (!s.detailsOpen) return;
  const sel = selectedNodes(s);
  inner.innerHTML = sel.length === 0 ? summary(s) : sel.length === 1 ? single(sel[0], s) : many(sel);
  if (sel.length === 1 && sel[0].type === 'file') hydratePreview(inner, sel[0]);
}

inner.addEventListener('click', (e) => {
  const b = e.target.closest('[data-cmd]');
  if (!b) return;
  const ids = targetIds(store.get());
  switch (b.dataset.cmd) {
    case 'close': actions.setDetails(false); break;
    case 'reveal': cmd.cmdReveal(ids[0]); break;
    case 'open': cmd.cmdOpen(ids[0]); break;
    case 'retry': cmd.cmdRetry(ids); break;
    case 'star': cmd.cmdStar(ids); break;
    case 'delete': cmd.cmdDelete(ids); break;
    case 'move': actions.moveDialog(ids); break;
    case 'download': actions.download(ids); break;
    case 'pause': case 'resume': case 'cancel': actions.controlNodes(b.dataset.cmd, ids); break;
    default: break;
  }
});
// Double-clicking the preview opens Quick Look
inner.addEventListener('dblclick', (e) => {
  if (e.target.closest('.d-preview')) { const id = targetIds(store.get())[0]; if (id) cmd.cmdOpen(id); }
});

export function initDetails() {
  render();
  store.subscribe((s, p) => {
    if (['selection', 'selecting', 'focus', 'items', 'detailsOpen', 'scope', 'folderId', 'crumbs', 'filter', 'sort'].some((k) => s[k] !== p[k])) render();
  });
}

export { TYPES };
