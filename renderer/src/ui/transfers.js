import { store } from '../state/store.js';
import * as actions from '../actions.js';
import { icon } from './icons.js';
import { esc, formatBytes, plural } from '../utils/format.js';

const el = document.getElementById('transfers');
let collapsed = false;
let sig = '';

function summary(list) {
  const count = (status, kind) => list.filter((t) => t.status === status && (!kind || t.kind === kind)).length;
  const up = count('active', 'upload'), down = count('active', 'download');
  if (up && down) return 'Uploading and downloading';
  if (up) return `Uploading ${plural(up + count('waiting', 'upload'), 'file')}`;
  if (down) return `Downloading ${plural(down + count('waiting', 'download'), 'item')}`;
  if (count('waiting')) return `${count('waiting')} waiting`;
  if (count('paused')) return `${count('paused')} paused`;
  return count('error') ? `${count('error')} failed` : 'Transfers complete';
}

const act = (name, ic, label) => `<button class="icon-btn sm" data-t="${name}" title="${label}" aria-label="${label}">${icon(ic, 14)}</button>`;

function buttons(t) {
  const open = t.status === 'active' || t.status === 'waiting';
  if (t.kind === 'download') return open ? act('cancel', 'x', 'Cancel download') : t.status === 'done' ? act('reveal', 'folder', 'Show in folder') : '';
  if (open) return act('pause', 'pause', 'Pause') + act('cancel', 'x', 'Cancel upload');
  return t.status === 'paused' ? act('resume', 'play', 'Resume (starts over)') + act('cancel', 'x', 'Cancel upload') : '';
}

const ICONS = { done: 'check', error: 'x', cancelled: 'x', waiting: 'clock', paused: 'pause' };
const NOTE = { done: 'Done', waiting: 'Waiting', paused: 'Paused', cancelled: 'Cancelled' };

function full(list) {
  return `<div class="t-head" data-toggle>
      <span class="t-title"></span>
      <span class="t-spacer"></span>
      <button class="icon-btn sm" data-toggle aria-label="${collapsed ? 'Expand' : 'Collapse'}">${icon(collapsed ? 'chevron-up' : 'chevron-down', 15)}</button>
      ${list.every((t) => !['active', 'waiting'].includes(t.status)) ? `<button class="icon-btn sm" data-dismiss aria-label="Dismiss">${icon('x', 15)}</button>` : ''}
    </div>
    <div class="t-list">${list.map((t) => `
      <div class="t-row" data-tid="${t.id}" data-status="${t.status}">
        <span class="t-ic">${icon(ICONS[t.status] ?? (t.kind === 'download' ? 'download' : 'upload'), 15)}</span>
        <div class="t-main"><div class="t-name" title="${esc(t.name)}">${esc(t.name)}</div>
          <div class="t-sub">${t.status === 'error' ? esc(t.error || 'Failed') : NOTE[t.status] ? `${formatBytes(t.size)} · ${NOTE[t.status]}` : formatBytes(t.size)}</div>
          ${t.status === 'active' ? '<div class="bar"><span class="bar-fill" style="transform:scaleX(0)"></span></div>' : ''}</div>
        <span class="t-pct"></span><span class="t-act">${buttons(t)}</span>
      </div>`).join('')}</div>`;
}

function render() {
  const { transfers: list } = store.get();
  if (!list.length) { el.dataset.open = 'false'; sig = ''; return; }
  const next = list.map((t) => t.id + t.status).join(',') + collapsed;
  if (next !== sig) { sig = next; el.innerHTML = full(list); }
  el.dataset.open = 'true';
  el.dataset.collapsed = String(collapsed);
  el.querySelector('.t-title').textContent = summary(list);
  for (const t of list) {
    const row = el.querySelector(`[data-tid="${t.id}"]`);
    if (!row) continue;
    const fill = row.querySelector('.bar-fill');
    if (fill) fill.style.transform = `scaleX(${t.progress})`;
    const pct = row.querySelector('.t-pct');
    if (t.status === 'active') row.querySelector('.t-sub').textContent = `${formatBytes(t.size)}${t.speed > 0 ? ` · ${formatBytes(Math.round(t.speed))}/s` : ''}`;
    pct.textContent = t.status === 'active' ? `${Math.round(t.progress * 100)}%` : '';
  }
}

el.addEventListener('click', (e) => {
  const b = e.target.closest('[data-t]');
  if (b) {
    const id = b.closest('[data-tid]').dataset.tid;
    const t = store.get().transfers.find((x) => String(x.id) === id);
    if (!t) return;
    if (b.dataset.t === 'reveal') actions.revealDownload(t.id);
    else if (t.kind === 'download') actions.cancelDownload(t.id);
    else actions.controlUploads(b.dataset.t, [t.id]);
    return;
  }
  if (e.target.closest('[data-dismiss]')) { actions.dismissTransfers(); return; }
  if (e.target.closest('[data-toggle]')) { collapsed = !collapsed; sig = ''; render(); }
});

export function initTransfers() {
  render();
  store.subscribe((s, p) => { if (s.transfers !== p.transfers) render(); });
}
