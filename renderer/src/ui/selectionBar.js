import { store } from '../state/store.js';
import * as actions from '../actions.js';
import { canDownload } from './contextMenus.js';
import * as cmd from './commands.js';
import { icon } from './icons.js';
import { visibleItems } from '../state/selectors.js';

const bar = document.getElementById('selbar');

function render() {
  const s = store.get();
  const n = s.selection.length;
  bar.dataset.open = String(s.selecting);
  if (!s.selecting) return; // keep last content so it can animate out
  const sel = s.items.filter((i) => s.selection.includes(i.id));
  const b = (c, ic, label) => `<button class="sel-btn" data-cmd="${c}" title="${label}" ${n ? '' : 'disabled'}>${icon(ic, 16)}<span>${label}</span></button>`;
  bar.innerHTML = `<span class="count">${n} selected</span><button class="sel-btn" data-cmd="all">All</button><span class="sel-sep"></span>` +
    (sel.some(canDownload) ? b('download', 'download', 'Download') : '') + b('move', 'folder', 'Move') + b('delete', 'trash', 'Delete') + b('star', 'star', n && sel.every((i) => i.starred) ? 'Unstar' : 'Star') +
    (sel.some((i) => i.status === 'Failed') ? b('retry', 'restore', 'Retry') : '') +
    `<span class="sel-sep"></span><button class="sel-btn icon-only" data-cmd="done" aria-label="Done selecting">${icon('x', 15)}</button>`;
}

bar.addEventListener('click', (e) => {
  const b = e.target.closest('[data-cmd]');
  if (!b) return;
  const ids = store.get().selection;
  switch (b.dataset.cmd) {
    case 'retry': cmd.cmdRetry(ids); break;
    case 'star': cmd.cmdStar(ids); break;
    case 'delete': cmd.cmdDelete(ids); break;
    case 'done': actions.setSelecting(false); break;
    case 'all': actions.select(visibleItems(store.get()).map((i) => i.id)); break;
    case 'move': actions.moveDialog(ids); break;
    case 'download': actions.download(ids); break;
    default: break;
  }
});

export function initSelectionBar() {
  render();
  store.subscribe((s, p) => { if (s.selection !== p.selection || s.selecting !== p.selecting || s.items !== p.items || s.scope !== p.scope) render(); });
}
