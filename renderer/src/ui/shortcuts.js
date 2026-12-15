import { store } from '../state/store.js';
import { targetIds, visibleItems } from '../state/selectors.js';
import * as actions from '../actions.js';
import * as cmd from './commands.js';
import { isMenuOpen } from './menu.js';
import { gridColumns } from './browser.js';
import { isMod } from '../utils/platform.js';

const search = document.getElementById('search');

function move(dx, dy) {
  const s = store.get();
  const items = visibleItems(s);
  if (!items.length) return;
  const cols = s.view === 'grid' ? gridColumns() : 1;
  if (s.view === 'list' && dx) return;
  const idx = items.findIndex((i) => i.id === s.cursor);
  const next = items[Math.max(0, Math.min(items.length - 1, idx < 0 ? 0 : idx + dx + dy * cols))].id;
  if (s.selecting) store.set({ cursor: next }); else actions.focusItem(next);
}

export function initShortcuts() {
  document.addEventListener('keydown', (e) => {
    const s = store.get();
    if (s.quickLookId || isMenuOpen() || document.querySelector('.dialog')) return;

    const typing = e.target.matches?.('input, textarea, [contenteditable="true"]');
    const onButton = !!e.target.closest?.('button, a, [role="treeitem"]');
    const mod = isMod(e);
    const key = e.key.toLowerCase();

    if ((mod && key === 'k') || (!typing && !mod && e.key === '/')) { e.preventDefault(); search.focus(); search.select(); return; }
    if (mod && key === 'b') { e.preventDefault(); actions.toggleSidebar(); return; }
    if (mod && key === 'i') { e.preventDefault(); actions.toggleDetails(); return; }
    if (typing) return;

    if (e.key === 'Escape') {
      if (s.selecting) actions.setSelecting(false);
      else if (s.focus) actions.focusItem(null);
      else if (s.query) actions.setQuery('');
      return;
    }
    if (mod && key === 'a') { e.preventDefault(); actions.setSelecting(true); actions.select(visibleItems(store.get()).map((i) => i.id)); return; }
    if (mod && e.key === 'ArrowUp') {
      e.preventDefault();
      if (s.scope === 'folder' && s.crumbs.length) actions.navigate({ folderId: s.crumbs.length > 1 ? s.crumbs[s.crumbs.length - 2].id : null });
      return;
    }
    if (e.key === 'ArrowRight') { e.preventDefault(); move(1, 0); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); move(-1, 0); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); move(0, 1); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); move(0, -1); return; }

    const ids = targetIds(s);
    if (e.key === 'Delete' && ids.length) { e.preventDefault(); actions.remove(ids); return; }
    if (onButton) return; // let Enter / Space activate the focused control
    if (s.selecting) { if (e.key === ' ' && s.cursor) { e.preventDefault(); actions.select(s.selection.includes(s.cursor) ? s.selection.filter((i) => i !== s.cursor) : [...s.selection, s.cursor], s.cursor, s.cursor); } return; }
    if ((e.key === 'Enter' || e.key === ' ') && s.focus) { e.preventDefault(); cmd.cmdOpen(s.focus); }
  });
}
