import { store } from '../state/store.js';
import { visibleItems } from '../state/selectors.js';
import * as actions from '../actions.js';
import * as cmd from './commands.js';
import { icon } from './icons.js';
import { previewHtml, hydratePreview } from './preview.js';
import { typeInfo, typeOf } from '../utils/fileTypes.js';
import { esc, formatBytes, formatDate } from '../utils/format.js';

let scrim = null;

const files = () => visibleItems(store.get()).filter((n) => n.type === 'file');
const fmtTime = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

function stopPlayer() { audio?.pause(); audio = null; }

/** Plays the local original with the built-in player controls. */
let audio = null;
function bindPlayer(root, node) {
  const player = root.querySelector('.player');
  if (!player) return;
  const media = root.querySelector('video') || new Audio(node.localUrl);
  audio = media;
  const btn = player.querySelector('[data-play]');
  const fill = player.querySelector('.track-fill');
  const time = player.querySelector('.time');
  const paint = () => {
    const d = media.duration || 0;
    fill.style.transform = `scaleX(${d ? media.currentTime / d : 0})`;
    time.textContent = `${fmtTime(media.currentTime)} / ${fmtTime(d)}`;
  };
  const sync = () => {
    btn.innerHTML = icon(media.paused ? 'play' : 'pause', 18);
    btn.setAttribute('aria-label', media.paused ? 'Play' : 'Pause');
    root.classList.toggle('playing', !media.paused);
  };
  media.addEventListener('timeupdate', paint);
  media.addEventListener('loadedmetadata', paint);
  media.addEventListener('play', sync);
  media.addEventListener('pause', sync);
  media.addEventListener('error', () => { time.textContent = 'Can’t play this format'; });
  btn.addEventListener('click', () => (media.paused ? media.play().catch(() => {}) : media.pause()));
  player.querySelector('.track').addEventListener('pointerdown', (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (media.duration) media.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * media.duration;
  });
  paint();
}

function body(node) {
  const t = typeOf(node);
  const player = (t === 'audio' || t === 'video') && node.localUrl
    ? `<div class="player"><button class="icon-btn" data-play>${icon('play', 18)}</button><div class="track"><span class="track-fill"></span></div><span class="time"></span></div>` : '';
  return `<div class="ql-stage">${t === 'video' && node.localUrl ? `<video src="${node.localUrl}" style="max-width:100%;max-height:100%"></video>` : previewHtml(node, { large: true })}</div>${player}`;
}

function paint(id) {
  const list = files();
  const idx = list.findIndex((n) => n.id === id);
  const node = list[idx] ?? store.get().items.find((n) => n.id === id);
  if (!node) { actions.closeQuickLook(); return; }
  const t = typeInfo(node);
  stopPlayer();
  scrim.querySelector('.ql').innerHTML = `
    <header class="ql-head">
      <span class="ficon" style="color:${t.color}">${icon(t.icon, 20)}</span>
      <div class="ql-title"><h2>${esc(node.name)}</h2><p>${t.label} · ${formatBytes(node.size)} · ${formatDate(node.modified)}</p></div>
      <div class="ql-tools">
        <button class="icon-btn" data-ql="prev" aria-label="Previous file" ${idx > 0 ? '' : 'disabled'}>${icon('chevron-left', 18)}</button>
        <button class="icon-btn" data-ql="next" aria-label="Next file" ${idx >= 0 && idx < list.length - 1 ? '' : 'disabled'}>${icon('chevron-right', 18)}</button>
        <button class="btn" data-ql="reveal">${icon('folder', 15)}Show in folder</button>
        <button class="icon-btn" data-ql="close" aria-label="Close preview">${icon('x', 18)}</button>
      </div>
    </header>
    <div class="ql-body">${body(node)}</div>`;
  const bodyEl = scrim.querySelector('.ql-body');
  hydratePreview(bodyEl, node);
  bindPlayer(bodyEl, node);
}

function step(dir) {
  const list = files();
  const i = list.findIndex((n) => n.id === store.get().quickLookId);
  const next = list[i + dir];
  if (next) { actions.select([next.id], next.id, next.id); actions.openQuickLook(next.id); }
}

function onKey(e) {
  if (e.key === 'Escape' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); actions.closeQuickLook(); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); step(-1); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); step(1); }
  else if (e.key === 'Tab') { e.preventDefault(); }
}

let returnFocus = null;
function open(id) {
  returnFocus = document.activeElement;
  scrim = document.createElement('div');
  scrim.className = 'scrim ql-scrim';
  scrim.innerHTML = '<div class="ql" role="dialog" aria-modal="true" aria-label="File preview"></div>';
  document.getElementById('overlays').appendChild(scrim);
  scrim.addEventListener('pointerdown', (e) => { if (e.target === scrim) actions.closeQuickLook(); });
  scrim.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ql]');
    if (!b) return;
    const k = b.dataset.ql;
    if (k === 'close') actions.closeQuickLook();
    else if (k === 'prev') step(-1);
    else if (k === 'next') step(1);
    else if (k === 'reveal') cmd.cmdReveal(store.get().quickLookId);
  });
  document.addEventListener('keydown', onKey, true);
  paint(id);
  const panel = scrim.querySelector('.ql'); panel.tabIndex = -1; panel.focus({ preventScroll: true });
}

function close() {
  stopPlayer();
  document.removeEventListener('keydown', onKey, true);
  const el = scrim;
  scrim = null;
  el.classList.add('closing');
  setTimeout(() => el.remove(), 140);
  returnFocus?.focus?.({ preventScroll: true });
}

export function initQuickLook() {
  store.subscribe((s, p) => {
    if (s.quickLookId === p.quickLookId) return;
    if (!s.quickLookId) { if (scrim) close(); }
    else if (scrim) paint(s.quickLookId);
    else open(s.quickLookId);
  });
}
