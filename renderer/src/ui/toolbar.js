import { store } from '../state/store.js';
import * as actions from '../actions.js';
import { icon } from './icons.js';
import { esc } from '../utils/format.js';
import { sc } from '../utils/platform.js';
import { showMenu } from './menu.js';

const $ = (id) => document.getElementById(id);
const crumbsEl = $('crumbs');
const search = $('search');
const clearBtn = $('searchClear');

function crumbParts(s) {
  if (s.query) return [{ label: 'Search results', current: true }];
  if (s.scope === 'recent') return [{ label: 'Recent', current: true }];
  if (s.scope === 'starred') return [{ label: 'Starred', current: true }];
  if (s.scope === 'queue') return [{ label: 'Upload queue', current: true }];
  if (s.scope === 'failed') return [{ label: 'Failed uploads', current: true }];
  if (s.scope === 'history') return [{ label: 'Upload history', current: true }];
  const parts = [{ label: 'My files', id: '' }, ...s.crumbs.map((c) => ({ label: c.name, id: c.id }))];
  parts[parts.length - 1].current = true;
  return parts;
}

let hiddenCrumbs = [];
function renderCrumbs() {
  let parts = crumbParts(store.get());
  hiddenCrumbs = [];
  if (parts.length > 4) { hiddenCrumbs = parts.slice(1, parts.length - 2); parts = [parts[0], { ellipsis: true }, ...parts.slice(-2)]; }
  const sep = `<span class="crumb-sep">${icon('chevron-right', 13)}</span>`;
  crumbsEl.innerHTML = parts.map((p, i) => (i ? sep : '') + (p.ellipsis
    ? '<button class="crumb" data-ellipsis aria-label="Show full path">…</button>'
    : `<button class="crumb" ${p.current ? 'aria-current="page"' : ''} ${p.id !== undefined ? `data-folder="${p.id}"` : ''}>${esc(p.label)}</button>`)).join('');
}

crumbsEl.addEventListener('click', (e) => {
  const b = e.target.closest('.crumb');
  if (!b) return;
  if (b.dataset.ellipsis !== undefined) {
    showMenu({ anchor: b, items: hiddenCrumbs.map((c) => ({ label: c.label, icon: 'folder', onSelect: () => actions.navigate({ folderId: c.id }) })) });
  } else if (b.dataset.folder !== undefined && !b.hasAttribute('aria-current')) {
    actions.navigate({ folderId: b.dataset.folder || null });
  }
});

function syncChrome() {
  const s = store.get();
  $('btnNewFolder').innerHTML = `${icon('folder-plus', 16)}<span class="btn-label">New folder</span>`;
  const on = !!s.app?.monitoring;
  $('btnMonitor').innerHTML = `${icon(on ? 'pause' : 'play', 16)}<span class="btn-label">${on ? 'Stop monitoring' : 'Start monitoring'}</span>`;
  $('btnDetails').setAttribute('aria-pressed', String(s.detailsOpen));
  if (search.value !== s.query) search.value = s.query;
  clearBtn.hidden = !s.query;
}

export function initToolbar() {
  $('sidebarOpen').innerHTML = icon('sidebar', 18);
  $('sidebarOpen').title = `Toggle sidebar (${sc('B')})`;
  $('searchIcon').innerHTML = icon('search', 15);
  $('searchHint').textContent = sc('K');
  clearBtn.innerHTML = icon('x', 13);
  $('btnUpload').innerHTML = `${icon('upload', 16)}<span class="btn-label">Upload</span>`;
  $('btnDetails').innerHTML = icon('info', 18);
  $('btnDetails').title = `Toggle details (${sc('I')})`;

  search.addEventListener('input', () => actions.setQuery(search.value));
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); if (search.value) actions.setQuery(''); search.blur(); }
    else if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); document.getElementById('scroll').focus(); }
  });
  clearBtn.addEventListener('click', () => { actions.setQuery(''); search.focus(); });

  renderCrumbs(); syncChrome();
  store.subscribe((s, p) => {
    if (s.crumbs !== p.crumbs || s.scope !== p.scope || s.query !== p.query) renderCrumbs();
    if (s.scope !== p.scope || s.detailsOpen !== p.detailsOpen || s.query !== p.query || s.app?.monitoring !== p.app?.monitoring) syncChrome();
  });
}
