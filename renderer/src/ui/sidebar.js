import { store } from '../state/store.js';
import * as actions from '../actions.js';
import { icon } from './icons.js';
import { esc, formatBytes } from '../utils/format.js';
import { openStorageDialog } from './storageDialog.js';
import { openSettings } from './settings.js';

const $ = (id) => document.getElementById(id);
const navEl = $('sideNav');
const treeEl = $('sideTree');
const storageEl = $('sideStorage');
const isMobile = () => window.matchMedia('(max-width: 860px)').matches;

function renderNav() {
  const s = store.get();
  const item = (id, ic, label, current, badge = '') =>
    `<button class="nav-item" data-nav="${id}" ${current ? 'aria-current="page"' : ''}>
       ${icon(ic, 17)}<span>${label}</span>${badge ? `<span class="badge">${badge}</span>` : ''}</button>`;
  const count = (...states) => s.app?.uploads.filter((r) => states.includes(r.status)).length || '';
  navEl.innerHTML =
    item('files', 'drawer', 'My files', s.scope === 'folder' && !s.folderId) +
    item('recent', 'clock', 'Recent', s.scope === 'recent') +
    item('starred', 'star', 'Starred', s.scope === 'starred') +
    '<div class="side-section"><span>Uploads</span></div>' +
    item('queue', 'upload', 'Queue', s.scope === 'queue', count('Waiting', 'Uploading')) +
    item('failed', 'x', 'Failed', s.scope === 'failed', count('Failed')) +
    item('history', 'layers', 'History', s.scope === 'history') +
    item('settings', 'more', 'Settings', false);
}

function renderTree() {
  const s = store.get();
  const node = (f, depth) => {
    const kids = s.tree.filter((c) => c.parentId === f.id);
    const open = s.expanded.includes(f.id);
    const current = s.scope === 'folder' && s.folderId === f.id;
    return `<div class="tree-node" data-open="${open}" data-id="${f.id}">
      <div class="tree-row" role="treeitem" tabindex="0" ${kids.length ? `aria-expanded="${open}"` : ''} ${current ? 'aria-current="page"' : ''} data-folder="${f.id}" style="--depth:${depth}">
        <button class="twisty" data-twisty="${f.id}" tabindex="-1" aria-label="Expand ${esc(f.name)}" ${kids.length ? '' : 'style="visibility:hidden"'}>${icon('chevron-right', 12)}</button>
        <span class="ficon" style="color:var(--k-folder)">${icon('folder', 16)}</span><span class="label">${esc(f.name)}</span>
      </div>
      ${kids.length ? `<div class="tree-children"><div class="tree-inner">${kids.map((k) => node(k, depth + 1)).join('')}</div></div>` : ''}
    </div>`;
  };
  treeEl.innerHTML = s.tree.filter((f) => !f.parentId).map((f) => node(f, 0)).join('') || '<p class="tree-empty">No folders yet</p>';
}

/** Expand/collapse without re-rendering so the CSS transition can play. */
function paintExpanded() {
  const open = new Set(store.get().expanded);
  treeEl.querySelectorAll('.tree-node').forEach((n) => {
    const isOpen = open.has(n.dataset.id);
    n.dataset.open = String(isOpen);
    n.querySelector(':scope > .tree-row')?.setAttribute('aria-expanded', String(isOpen));
  });
}

const LINK = { setup: 'Not set up', 'signed-out': 'Signed out', connecting: 'Connecting…', connected: 'Connected', offline: 'Offline, retrying' };

/** Connection status and uploaded total, in the sidebar's storage card. */
function renderStorage() {
  const { usage: u, app } = store.get();
  if (!u || !app) { storageEl.innerHTML = ''; return; }
  const color = app.connection === 'connected' ? 'var(--success)' : app.connection === 'connecting' ? 'var(--warning)' : 'var(--danger)';
  storageEl.innerHTML = `<button class="storage" data-action="storage" aria-label="Telegram status">
    <div class="storage-top"><span>Telegram</span><span class="storage-pct" style="color:${color}">● ${LINK[app.connection]}</span></div>
    <div class="storage-sub">${esc(app.channel?.title ?? 'No channel selected')}</div>
    <div class="storage-sub">${formatBytes(u.used)} uploaded · ${app.monitoring ? 'Monitoring on' : 'Monitoring off'}</div></button>`;
}

function go(fn) { fn(); if (isMobile()) actions.setSidebar(false); }

navEl.addEventListener('click', (e) => {
  const b = e.target.closest('[data-nav]');
  if (!b) return;
  const id = b.dataset.nav;
  if (id === 'settings') { openSettings(); return; }
  go(() => (id === 'files' ? actions.navigate({ folderId: null }) : actions.navigate({ scope: id })));
});
treeEl.addEventListener('click', (e) => {
  const tw = e.target.closest('[data-twisty]');
  if (tw) { e.stopPropagation(); actions.toggleExpanded(tw.dataset.twisty); return; }
  const row = e.target.closest('[data-folder]');
  if (row) go(() => actions.navigate({ folderId: row.dataset.folder }));
});
treeEl.addEventListener('keydown', (e) => {
  const row = e.target.closest('.tree-row');
  if (!row) return;
  const id = row.dataset.folder;
  const open = store.get().expanded.includes(id);
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); actions.navigate({ folderId: id }); }
  else if (e.key === 'ArrowRight' && !open) { e.preventDefault(); actions.toggleExpanded(id); }
  else if (e.key === 'ArrowLeft' && open) { e.preventDefault(); actions.toggleExpanded(id); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    // only rows whose ancestor folders are all expanded
    const rows = [...treeEl.querySelectorAll('.tree-row')].filter((r) => {
      let n = r.closest('.tree-node').parentElement.closest('.tree-node');
      while (n) { if (n.dataset.open !== 'true') return false; n = n.parentElement.closest('.tree-node'); }
      return true;
    });
    const i = rows.indexOf(row);
    rows[i + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
  }
});

export function initSidebar() {
  $('logo').innerHTML = icon('cloud', 15);
  $('sidebarClose').innerHTML = icon('sidebar', 18);
  renderNav(); renderTree(); renderStorage();
  store.subscribe((s, p) => {
    const locationChanged = s.scope !== p.scope || s.folderId !== p.folderId;
    if (locationChanged || s.app !== p.app) renderNav();
    if (locationChanged || s.tree !== p.tree) renderTree();
    else if (s.expanded !== p.expanded) paintExpanded();
    if (s.usage !== p.usage || s.app !== p.app) renderStorage();
  });
}
