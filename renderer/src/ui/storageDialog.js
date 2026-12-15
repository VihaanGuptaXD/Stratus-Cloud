import { store } from '../state/store.js';
import { openDialog } from './dialog.js';
import { USAGE_CATEGORIES } from '../utils/fileTypes.js';
import { formatBytes, plural } from '../utils/format.js';

/** Totals from upload history. Telegram reports no quota, so none is shown. */
export function openStorageDialog() {
  const u = store.get().usage;
  if (!u) return;
  const seg = USAGE_CATEGORIES.map((c) => ({ ...c, bytes: u.breakdown[c.id] || 0 }));
  openDialog({
    title: 'Uploaded', confirmLabel: 'Done', hideCancel: true, width: 440,
    body: `
      <div class="usage-big"><strong>${formatBytes(u.used)}</strong><span>in ${plural(u.count, 'file')}</span></div>
      <div class="usage-bar">${seg.map((c) => `<span style="flex:${c.bytes};background:${c.color}" title="${c.label}"></span>`).join('')}</div>
      <ul class="usage-legend">${seg.map((c) => `<li><span class="dot" style="background:${c.color}"></span><span class="name">${c.label}</span><span class="val">${formatBytes(c.bytes)}</span></li>`).join('')}</ul>`,
  });
}
