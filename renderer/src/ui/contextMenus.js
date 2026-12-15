import { store } from '../state/store.js';
import * as actions from '../actions.js';
import * as cmd from './commands.js';
import { FILTERS, typeOf } from '../utils/fileTypes.js';
import { sc } from '../utils/platform.js';
import { plural } from '../utils/format.js';

const SEP = { type: 'separator' };
const nodes = (ids) => store.get().items.filter((i) => ids.includes(i.id));

export const canDownload = (n) => n.type === 'folder' || n.status === 'Uploaded';

/** Menu for one or many selected items (context menu, "more" buttons). */
export function itemMenu(ids) {
  const sel = nodes(ids);
  if (!sel.length) return [];
  const single = sel.length === 1 ? sel[0] : null;
  const items = [];
  if (single) {
    items.push(single.type === 'folder'
      ? { label: 'Open', icon: 'folder-open', shortcut: '↵', onSelect: () => cmd.cmdOpen(single.id) }
      : { label: 'Preview', icon: 'info', shortcut: 'Space', onSelect: () => cmd.cmdOpen(single.id) });
    if (single.type === 'file') items.push({ label: 'Show in folder', icon: 'folder', onSelect: () => cmd.cmdReveal(single.id) });
  }
  if (sel.some((n) => n.status === 'Failed')) items.push({ label: 'Retry upload', icon: 'restore', onSelect: () => cmd.cmdRetry(ids) });
  items.push(SEP);
  items.push({ label: sel.every((n) => n.starred) ? 'Remove star' : 'Add star', icon: 'star', onSelect: () => cmd.cmdStar(ids) });
  if (sel.some(canDownload)) items.push({ label: 'Download', icon: 'download', onSelect: () => actions.download(ids) });
  if (sel.some((n) => ['Waiting', 'Uploading'].includes(n.status))) items.push({ label: 'Pause upload', icon: 'pause', onSelect: () => actions.controlNodes('pause', ids) });
  if (sel.some((n) => ['Paused', 'Cancelled'].includes(n.status))) items.push({ label: 'Resume upload', icon: 'play', onSelect: () => actions.controlNodes('resume', ids) });
  if (sel.some((n) => ['Waiting', 'Uploading', 'Paused'].includes(n.status))) items.push({ label: 'Cancel upload', icon: 'x', onSelect: () => actions.controlNodes('cancel', ids) });
  items.push({ label: 'Move to…', icon: 'folder', onSelect: () => actions.moveDialog(ids) });
  items.push({ label: 'Delete from Telegram', icon: 'trash', danger: true, shortcut: 'Del', onSelect: () => cmd.cmdDelete(ids) });
  if (single) items.push({ label: 'Show details', icon: 'info', shortcut: sc('I'), onSelect: () => actions.setDetails(true) });
  return items;
}

/** Menu for right-clicking empty space in the browser. */
export function backgroundMenu() {
  const s = store.get();
  return [
    { label: 'New folder', icon: 'folder-plus', onSelect: () => cmd.cmdNewFolder() },
    ...uploadMenu(),
    { label: 'Choose monitored folder…', icon: 'folder', onSelect: () => actions.chooseFolder() },
    SEP,
    { type: 'label', label: 'View' },
    { label: 'As grid', icon: 'grid', checked: s.view === 'grid', onSelect: () => actions.setView('grid') },
    { label: 'As list', icon: 'list', checked: s.view === 'list', onSelect: () => actions.setView('list') },
    SEP,
    { label: 'Select all', icon: 'select', shortcut: sc('A'), onSelect: () => { actions.setSelecting(true); actions.select(s.items.map((i) => i.id)); } },
  ];
}

export function uploadMenu() {
  return [
    { label: 'Upload files…', icon: 'upload', onSelect: () => cmd.cmdUpload() },
    { label: 'Upload folder…', icon: 'folder-open', onSelect: () => cmd.cmdUploadFolder() },
  ];
}

export function sortMenu() {
  const { sort } = store.get();
  const opt = (key, label) => ({ label, checked: sort.key === key, onSelect: () => actions.setSort(key, sort.key === key ? sort.dir : key === 'modified' ? 'desc' : 'asc') });
  return [
    { type: 'label', label: 'Sort by' },
    opt('name', 'Name'), opt('modified', 'Date modified'), opt('size', 'Size'), opt('kind', 'Kind'),
    SEP,
    { type: 'label', label: 'Order' },
    { label: 'Ascending', icon: 'chevron-up', checked: sort.dir === 'asc', onSelect: () => actions.setSort(sort.key, 'asc') },
    { label: 'Descending', icon: 'chevron-down', checked: sort.dir === 'desc', onSelect: () => actions.setSort(sort.key, 'desc') },
  ];
}

export function filterMenu() {
  const { filter } = store.get();
  return [
    { type: 'label', label: 'Show' },
    ...FILTERS.map((f) => ({ label: f.label, checked: filter === f.id, onSelect: () => actions.setFilter(f.id) })),
  ];
}

export { typeOf };
