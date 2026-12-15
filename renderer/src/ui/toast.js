import { esc } from '../utils/format.js';

/** @param {{message:string, action?:{label:string,onClick:Function}, tone?:'error', duration?:number}} opts */
export function toast({ message, action, tone, duration = 5000 }) {
  const host = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = 'toast' + (tone === 'error' ? ' error' : '');
  el.setAttribute('role', 'status');
  el.innerHTML = `<span class="toast-msg">${esc(message)}</span>${action ? `<button class="toast-action">${esc(action.label)}</button>` : ''}`;
  host.appendChild(el);
  while (host.children.length > 3) host.firstElementChild.remove();

  let timer;
  const dismiss = () => {
    clearTimeout(timer);
    if (!el.isConnected || el.classList.contains('leaving')) return;
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 180);
  };
  const arm = () => { timer = setTimeout(dismiss, duration); };
  el.addEventListener('pointerenter', () => clearTimeout(timer));
  el.addEventListener('pointerleave', arm);
  el.querySelector('.toast-action')?.addEventListener('click', () => { dismiss(); action.onClick(); });
  arm();
  return dismiss;
}
