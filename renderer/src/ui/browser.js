import { store } from '../state/store.js';
import { targetIds, visibleItems, scopeTitle } from '../state/selectors.js';
import * as actions from '../actions.js';
import * as cmd from './commands.js';
import { icon } from './icons.js';
import { showMenu, isMenuOpenFor, closeMenu } from './menu.js';
import { itemMenu, backgroundMenu, sortMenu, filterMenu } from './contextMenus.js';
import { typeInfo, FILTERS, typeOf, TYPES, extBadge } from '../utils/fileTypes.js';
import { esc, formatBytes, formatDate, plural } from '../utils/format.js';

const $ = (id) => document.getElementById(id);
const root = $('browser');
const head = $('browserHead');
const scroll = $('scroll');

let lastKey = '';
let enterTimer;
const ACTIVITY = ['queue', 'failed', 'history'];
const sizeOf = (n) => (n.type === 'folder' ? n.totalSize ?? 0 : n.size ?? 0);
const dateOf = (n) => n.modified;

/* ------------------------------- markup ------------------------------- */
function headHtml(s, items) {
  const f = FILTERS.find((x) => x.id === s.filter);
  const sortLabel = { name: 'Name', modified: 'Date', size: 'Size', kind: 'Kind' }[s.sort.key];
  const total = items.reduce((sum, n) => sum + sizeOf(n), 0);
  const meta = `${plural(items.length, 'item')}${items.length ? ` · ${formatBytes(total)}` : ''}`;
  return `
    <div class="head-main"><h1 class="selectable">${esc(scopeTitle(s))}</h1><p class="meta">${meta}</p></div>
    <div class="head-tools">
      ${s.scope === 'queue' && items.some((i) => i.status !== 'Paused') ? `<button class="btn" data-act="pause-all">${icon('pause', 15)}Pause all</button>` : ''}
      ${s.scope === 'queue' && items.some((i) => i.status === 'Paused') ? `<button class="btn" data-act="resume-all">${icon('play', 15)}Resume all</button>` : ''}
      ${s.scope === 'failed' && items.length ? `<button class="btn" data-act="retry-all">${icon('restore', 15)}Retry all</button>` : ''}
      ${items.length ? `<button class="btn btn-ghost tool-btn${s.selecting ? ' active' : ''}" data-act="select" aria-pressed="${s.selecting}">${icon('select', 15)}<span>${s.selecting ? 'Done' : 'Select'}</span></button>` : ''}
      <button class="btn btn-ghost tool-btn${s.filter !== 'all' ? ' active' : ''}" data-act="filter" aria-haspopup="menu">${icon('filter', 15)}<span>${s.filter === 'all' ? 'Filter' : esc(f.label)}</span></button>
      <button class="btn btn-ghost tool-btn" data-act="sort" aria-haspopup="menu">${icon('sort', 15)}<span>${sortLabel}</span></button>
      <div class="seg" role="group" aria-label="View">
        <button data-view="grid" aria-pressed="${s.view === 'grid'}" aria-label="Grid view" title="Grid view">${icon('grid', 15)}</button>
        <button data-view="list" aria-pressed="${s.view === 'list'}" aria-label="List view" title="List view">${icon('list', 15)}</button>
      </div>
    </div>`;
}

function attrs(n, s, i) {
  return `data-id="${n.id}" data-type="${n.type}" role="option" aria-selected="false" draggable="true" style="--i:${i}"`;
}

function thumbInner(n, t) {
  if (n.thumbUrl) {
    return `<img src="${n.thumbUrl}" alt="" loading="lazy" draggable="false">${typeOf(n) === 'video' ? `<span class="play">${icon('play', 16)}</span>` : ''}`;
  }
  const ext = extBadge(n);
  if (ext) return `<span class="ficon big extic">${icon(TYPES.other.icon, 46)}<b>${ext}</b></span>`;
  return `<span class="ficon big" style="color:${t.color}">${icon(t.icon, n.type === 'folder' ? 44 : 38)}</span>`;
}

/** List rows: a small extension tag where there is nothing to preview, else the type icon. */
function listIcon(n) {
  const ext = extBadge(n);
  const t = typeInfo(n);
  return ext ? `<span class="ficon exttag">${ext}</span>` : `<span class="ficon" style="color:${t.color}">${icon(t.icon, 18)}</span>`;
}

const checkHtml = `<span draggable="false" class="check" data-check role="checkbox" aria-label="Select">${icon('check', 12)}</span>`;

function cardHtml(n, s, i) {
  const t = typeInfo(n);
  const sub = n.type === 'folder' ? plural(n.childCount ?? 0, 'item') : `${formatBytes(n.size)} · ${formatDate(dateOf(n))}`;
  return `<div class="item card${n.type === 'folder' ? ' is-folder' : ''}" ${attrs(n, s, i)}>
    <div class="thumb">${thumbInner(n, t)}${checkHtml}${n.starred ? `<span class="star-badge">${icon('star', 12)}</span>` : ''}</div>
    <div class="meta"><div class="label" title="${esc(n.name)}">${esc(n.name)}</div><div class="sub">${esc(sub)}</div></div>
  </div>`;
}

function rowHtml(n, s, i, showLoc) {
  const t = typeInfo(n);
  return `<div class="item row" ${attrs(n, s, i)}>
    <div class="cell name">${checkHtml}${listIcon(n)}<span class="label" title="${esc(n.name)}">${esc(n.name)}</span>${n.starred ? `<span class="star-inline">${icon('star', 12)}</span>` : ''}</div>
    <div class="cell dim">${formatDate(dateOf(n))}</div>
    <div class="cell dim num">${n.type === 'folder' ? plural(n.childCount ?? 0, 'item') : formatBytes(n.size)}</div>
    <div class="cell dim loc">${showLoc ? esc(n.location ?? '') : t.label}</div>
  </div>`;
}

function listHtml(s, items) {
  const showLoc = s.scope !== 'folder' || !!s.query;
  const arrow = (k) => (s.sort.key === k ? `<span class="arrow">${icon(s.sort.dir === 'asc' ? 'chevron-up' : 'chevron-down', 12)}</span>` : '');
  const col = (k, label, cls = '') => `<button class="col ${cls}" data-sort="${k}">${label}${arrow(k)}</button>`;
  return `<div class="list" role="listbox" aria-multiselectable="true">
    <div class="list-head">${col('name', 'Name', 'name')}${col('modified', 'Modified')}${col('size', 'Size', 'num')}${showLoc ? '<span class="col loc">Location</span>' : col('kind', 'Kind')}</div>
    ${items.map((n, i) => rowHtml(n, s, i, showLoc)).join('')}</div>`;
}

/** Queue / history / failed: the same list component with a status column. */
function activityHtml(s, items) {
  const row = (n, i) => `<div class="item row" ${attrs(n, s, i)}>
    <div class="cell name">${checkHtml}${listIcon(n)}<span class="label" title="${esc(n.sourcePath)}">${esc(n.name)}</span></div>
    <div class="cell dim">${formatDate(n.modified)}</div>
    <div class="cell dim num">${formatBytes(n.size)}</div>
    <div class="cell dim loc" title="${esc(n.error ?? '')}">${esc(n.status === 'Failed' ? n.error ?? 'Failed' : n.status)}</div>
  </div>`;
  return `<div class="list" role="listbox" aria-multiselectable="true">
    <div class="list-head"><button class="col name" data-sort="name">Name</button><button class="col" data-sort="modified">Updated</button><button class="col num" data-sort="size">Size</button><span class="col loc">Status</span></div>
    ${items.map(row).join('')}</div>`;
}

const gridHtml = (s, items) => `<div class="grid" role="listbox" aria-multiselectable="true">${items.map((n, i) => cardHtml(n, s, i)).join('')}</div>`;

function emptyHtml(s) {
  if (s.loading) return '';
  let ic = 'folder', title = 'Nothing uploaded here yet', text = 'Upload files, or monitor a folder to send new files automatically.', btns = `<button class="btn btn-primary" data-act="upload">${icon('upload', 15)}Upload files</button><button class="btn" data-act="upload-folder">${icon('folder-open', 15)}Upload folder</button><button class="btn" data-act="choose-folder">${icon('folder', 15)}Choose folder</button>`;
  if (s.filter !== 'all' && s.items.length) { ic = 'filter'; title = 'Nothing matches this filter'; text = 'Try a different filter to see the rest of the items here.'; btns = `<button class="btn" data-act="clear-filter">Show all items</button>`; }
  else if (s.query) { ic = 'search'; title = 'No results'; text = `Nothing matches “${s.query}”. Check the spelling or try a shorter search.`; btns = ''; }
  else if (s.scope === 'recent') { ic = 'clock'; title = 'Nothing recent yet'; text = 'Files you upload or change will show up here.'; btns = ''; }
  else if (s.scope === 'starred') { ic = 'star'; title = 'No starred items'; text = 'Star files and folders to find them here quickly.'; btns = ''; }
  else if (s.scope === 'queue') { ic = 'upload'; title = 'Nothing in the queue'; text = 'Files waiting to upload appear here.'; btns = ''; }
  else if (s.scope === 'failed') { ic = 'check'; title = 'No failed uploads'; text = 'Uploads that need attention appear here.'; btns = ''; }
  else if (s.scope === 'history') { ic = 'clock'; title = 'No upload history'; text = 'Every upload is recorded here.'; btns = ''; }
  return `<div class="empty"><span class="empty-icon">${icon(ic, 26)}</span><h2>${title}</h2><p>${text}</p>${btns ? `<div class="empty-actions">${btns}</div>` : ''}</div>`;
}

/* ------------------------------- render ------------------------------- */
function render() {
  const s = store.get();
  const items = visibleItems(s);
  const key = `${s.scope}|${s.folderId}|${s.query ? 1 : 0}`;
  const entering = key !== lastKey;
  lastKey = key;

  head.innerHTML = headHtml(s, items);
  scroll.innerHTML = s.loading ? '' : items.length ? (ACTIVITY.includes(s.scope) ? activityHtml(s, items) : s.view === 'grid' ? gridHtml(s, items) : listHtml(s, items)) : emptyHtml(s);
  root.dataset.mode = ACTIVITY.includes(s.scope) ? 'list' : s.view;
  if (entering) {
    scroll.scrollTop = 0;
    root.dataset.enter = '';
    clearTimeout(enterTimer);
    enterTimer = setTimeout(() => delete root.dataset.enter, 800);
  }
  paintSelection();
}

function paintSelection() {
  const sel = new Set(store.get().selection);
  scroll.querySelectorAll('.item').forEach((el) => {
    const on = sel.has(el.dataset.id);
    el.classList.toggle('selected', on);
    el.setAttribute('aria-selected', String(on));
    el.classList.toggle('focused', !store.get().selecting && el.dataset.id === store.get().focus);
  });
  root.classList.toggle('selecting', store.get().selecting);
  root.classList.toggle('has-selection', sel.size > 0);
}

function scrollToCursor() {
  const id = store.get().cursor;
  if (!id) return;
  scroll.querySelector(`.item[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
}

/** Number of columns in the grid (used for ↑/↓ keyboard navigation). */
export function gridColumns() {
  const cards = [...scroll.querySelectorAll('.card')];
  if (!cards.length) return 1;
  const top = cards[0].offsetTop;
  return cards.filter((c) => c.offsetTop === top).length || 1;
}

/* ------------------------------- interaction ------------------------------- */

function rangeSelect(id) {
  const s = store.get();
  const items = visibleItems(s);
  const a = items.findIndex((i) => i.id === (s.anchor ?? id));
  const b = items.findIndex((i) => i.id === id);
  if (b < 0) return;
  const [lo, hi] = [Math.min(a < 0 ? b : a, b), Math.max(a < 0 ? b : a, b)];
  actions.select(items.slice(lo, hi + 1).map((i) => i.id), s.anchor ?? id, id);
}
function toggleSelect(id) {
  const s = store.get();
  const next = s.selection.includes(id) ? s.selection.filter((x) => x !== id) : [...s.selection, id];
  actions.select(next, id, id);
}

// Single click shows info, double click opens. Items are only selected in Select mode.
let detailsTimer;
const wide = () => window.matchMedia('(min-width: 861px)').matches;

scroll.addEventListener('click', (e) => {
  const sortBtn = e.target.closest('[data-sort]');
  if (sortBtn) { actions.toggleSort(sortBtn.dataset.sort); return; }
  const act = e.target.closest('[data-act]');
  if (act) { runAct(act.dataset.act); return; }

  const s = store.get();
  const item = e.target.closest('.item');
  if (!item) { if (!s.selecting && !e.target.closest('.list-head')) actions.focusItem(null); return; }
  const id = item.dataset.id;
  if (s.selecting) {
    if (e.shiftKey) rangeSelect(id); else toggleSelect(id);
  } else if (e.ctrlKey || e.metaKey) {
    actions.setSelecting(true);
    toggleSelect(id);
  } else {
    actions.focusItem(id);
    // Delayed so the panel doesn't reflow the grid between the two clicks of a double click.
    clearTimeout(detailsTimer);
    if (wide()) detailsTimer = setTimeout(() => actions.setDetails(true), 320);
  }
  scroll.focus({ preventScroll: true });
});
scroll.addEventListener('dblclick', (e) => {
  const item = e.target.closest('.item');
  if (!item || store.get().selecting) return;
  clearTimeout(detailsTimer);
  cmd.cmdOpen(item.dataset.id);
});
scroll.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const s = store.get();
  const item = e.target.closest('.item');
  if (!item) { showMenu({ x: e.clientX, y: e.clientY, items: backgroundMenu() }); return; }
  const id = item.dataset.id;
  if (!s.selecting) actions.focusItem(id);
  else if (!s.selection.includes(id)) toggleSelect(id);
  showMenu({ x: e.clientX, y: e.clientY, items: itemMenu(targetIds(store.get())) });
});

function runAct(a) {
  if (a === 'pause-all') actions.controlAll('pause');
  else if (a === 'resume-all') actions.controlAll('resume');
  else if (a === 'select') actions.setSelecting(!store.get().selecting);
  else if (a === 'upload') cmd.cmdUpload();
  else if (a === 'upload-folder') cmd.cmdUploadFolder();
  else if (a === 'choose-folder') actions.chooseFolder();
  else if (a === 'clear-filter') actions.setFilter('all');
  else if (a === 'retry-all') actions.retry(visibleItems(store.get()));
}

head.addEventListener('click', (e) => {
  const v = e.target.closest('.seg [data-view]');
  if (v) { actions.setView(v.dataset.view); return; }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const a = b.dataset.act;
  if (a === 'filter' || a === 'sort') {
    if (isMenuOpenFor(b)) { closeMenu(); return; }
    showMenu({ anchor: b, items: a === 'filter' ? filterMenu() : sortMenu() });
  } else runAct(a);
});

export function initBrowser() {
  render();
  store.subscribe((s, p) => {
    const changed = ['items', 'filter', 'sort', 'view', 'scope', 'query', 'loading', 'crumbs', 'selecting'].some((k) => s[k] !== p[k]);
    if (changed) render();
    else {
      if (s.selection !== p.selection || s.focus !== p.focus) paintSelection();
    }
    if (s.cursor !== p.cursor) scrollToCursor();
  });
}
