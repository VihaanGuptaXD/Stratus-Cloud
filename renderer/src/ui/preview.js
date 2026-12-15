import { icon } from './icons.js';
import { esc } from '../utils/format.js';
import { typeOf, TYPES , extBadge } from '../utils/fileTypes.js';
import { getPreview } from '../actions.js';

const baseName = (name) => name.replace(/\.[^.]+$/, '');

/** Synchronous preview markup. Text-like content is filled in later by hydratePreview(). */
export function previewHtml(node, { large = false } = {}) {
  const t = typeOf(node);
  const info = TYPES[t];
  const cls = `pv${large ? ' large' : ''}`;
  if (node.thumbUrl) {
    return `<div class="${cls} pv-media"><img src="${node.thumbUrl}" alt="" draggable="false"></div>`;
  }
  const ext = extBadge(node);
  if (ext) return `<div class="${cls} pv-icon"><span class="ficon extic">${icon(TYPES.other.icon, large ? 72 : 56)}<b>${ext}</b></span></div>`;
  const textual = ['text', 'code'].includes(t);
  return `<div class="${cls} pv-icon" ${textual ? 'data-hydrate' : ''}><span class="ficon" style="color:${info.color}">${icon(info.icon, large ? 56 : 44)}</span></div>`;
}

export async function hydratePreview(root, node) {
  const slot = root.querySelector('[data-hydrate]');
  if (!slot) return;
  let p;
  try { p = await getPreview(node.id); } catch { return; }
  if (!slot.isConnected || !p || p.type !== 'text') return;
  slot.removeAttribute('data-hydrate');
  slot.classList.remove('pv-icon');
  slot.classList.add('pv-text', 'loaded');
  slot.innerHTML = p.mode === 'paper'
    ? `<div class="paper"><h4>${esc(baseName(node.name))}</h4>${p.text.split('\n\n').map((x) => `<p>${esc(x)}</p>`).join('')}</div>`
    : `<pre class="code">${esc(p.text)}</pre>`;
}
