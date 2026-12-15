import { icon } from './icons.js';
import { esc } from '../utils/format.js';

/**
 * Menu item shapes:
 *  { label, icon?, shortcut?, danger?, disabled?, checked?, onSelect }
 *  { type: 'separator' } | { type: 'label', label }
 */
let current = null;

export const isMenuOpenFor = (anchor) => !!current && current.anchor === anchor;
export const isMenuOpen = () => !!current;

export function closeMenu(immediate = false) {
  if (!current) return;
  const { el, cleanup, restoreFocus } = current;
  current = null;
  cleanup();
  if (immediate) el.remove();
  else { el.classList.add('closing'); setTimeout(() => el.remove(), 110); }
  restoreFocus?.focus?.({ preventScroll: true });
}

export function showMenu({ x = 0, y = 0, items, anchor = null, align = 'start' }) {
  closeMenu(true);
  const host = document.getElementById('overlays');
  const el = document.createElement('div');
  el.className = 'menu';
  el.setAttribute('role', 'menu');
  el.tabIndex = -1;
  el.innerHTML = items.map((it, i) => {
    if (it.type === 'separator') return '<div class="menu-sep" role="separator"></div>';
    if (it.type === 'label') return `<div class="menu-label">${esc(it.label)}</div>`;
    const lead = 'checked' in it ? (it.checked ? icon('check', 15) : '') : it.icon ? icon(it.icon, 16) : '';
    return `<button class="menu-item${it.danger ? ' danger' : ''}" role="menuitem" data-i="${i}" ${it.disabled ? 'disabled' : ''}>
      <span class="mi-icon">${lead}</span><span class="mi-label">${esc(it.label)}</span>${it.shortcut ? `<kbd>${esc(it.shortcut)}</kbd>` : ''}</button>`;
  }).join('');
  host.appendChild(el);

  // Position + clamp to the viewport; scale from the point of origin (spatial consistency).
  const r = el.getBoundingClientRect();
  const pad = 8;
  let left = x, top = y, flipped = false;
  if (anchor) {
    const a = anchor.getBoundingClientRect();
    left = align === 'end' ? a.right - r.width : a.left;
    top = a.bottom + 6;
    if (top + r.height > innerHeight - pad) { top = a.top - r.height - 6; flipped = true; }
  }
  left = Math.max(pad, Math.min(left, innerWidth - r.width - pad));
  top = Math.max(pad, Math.min(top, innerHeight - r.height - pad));
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
  el.style.transformOrigin = anchor
    ? `${align === 'end' ? 'right' : 'left'} ${flipped ? 'bottom' : 'top'}`
    : `${Math.max(0, x - left)}px ${Math.max(0, y - top)}px`;

  const focusables = () => [...el.querySelectorAll('.menu-item:not(:disabled)')];
  const onKey = (e) => {
    const list = focusables();
    const i = list.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); list[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); list[list.length - 1]?.focus(); }
    else if (e.key === 'Tab') { e.preventDefault(); closeMenu(); }
  };
  const onDown = (e) => {
    if (el.contains(e.target)) return;
    if (anchor && anchor.contains(e.target)) return; // the anchor's own click toggles
    closeMenu();
  };
  const onAway = (e) => { if (!el.contains(e.target)) closeMenu(); };
  const restoreFocus = anchor || (document.activeElement !== document.body ? document.activeElement : null);

  el.addEventListener('keydown', onKey);
  el.addEventListener('click', (e) => {
    const btn = e.target.closest('.menu-item');
    if (!btn || btn.disabled) return;
    const item = items[Number(btn.dataset.i)];
    closeMenu(true);
    item.onSelect?.();
  });
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('scroll', onAway, true);
  window.addEventListener('resize', closeMenu);
  window.addEventListener('blur', closeMenu);
  const cleanup = () => {
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('scroll', onAway, true);
    window.removeEventListener('resize', closeMenu);
    window.removeEventListener('blur', closeMenu);
  };

  current = { el, anchor, cleanup, restoreFocus };
  el.focus({ preventScroll: true });
}
