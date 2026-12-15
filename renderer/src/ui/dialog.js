import { icon } from './icons.js';
import { esc } from '../utils/format.js';
import { closeMenu } from './menu.js';

/**
 * Generic modal. `onSubmit(el, api)` may return a string (shown as an inline error) or nothing
 * (dialog closes). Resolves to true when confirmed, false when dismissed.
 */
export function openDialog({
  title, description = '', body = '', confirmLabel = 'Done', cancelLabel = 'Cancel',
  danger = false, hideCancel = false, width = 440, className = '', onMount, onSubmit,
}) {
  closeMenu(true);
  return new Promise((resolve) => {
    const host = document.getElementById('overlays');
    const previous = document.activeElement;
    const scrim = document.createElement('div');
    scrim.className = 'scrim';
    scrim.innerHTML = `
      <div class="dialog ${className}" role="dialog" aria-modal="true" aria-label="${esc(title)}" style="--w:${width}px">
        <header class="dialog-head"><h2>${esc(title)}</h2><button type="button" class="icon-btn sm" data-close aria-label="Close">${icon('x', 16)}</button></header>
        ${description ? `<p class="dialog-desc">${esc(description)}</p>` : ''}
        <form class="dialog-body" novalidate>${body}<p class="field-error" role="alert" hidden></p></form>
        <footer class="dialog-foot">
          ${hideCancel ? '' : `<button type="button" class="btn" data-close>${esc(cancelLabel)}</button>`}
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-confirm>${esc(confirmLabel)}</button>
        </footer>
      </div>`;
    host.appendChild(scrim);
    const el = scrim.querySelector('.dialog');
    const form = el.querySelector('form');
    const confirmBtn = el.querySelector('[data-confirm]');
    const errorEl = el.querySelector('.field-error');
    let closed = false;

    const api = {
      el, form,
      close: (ok = false) => {
        if (closed) return;
        closed = true;
        document.removeEventListener('keydown', onKey, true);
        scrim.classList.add('closing');
        setTimeout(() => scrim.remove(), 140);
        previous?.focus?.({ preventScroll: true });
        resolve(ok);
      },
      setError(msg) {
        errorEl.textContent = msg || '';
        errorEl.hidden = !msg;
        form.querySelectorAll('.input').forEach((i) => i.classList.toggle('invalid', !!msg));
      },
      setConfirmDisabled(v) { confirmBtn.disabled = !!v; },
    };

    const submit = async () => {
      if (closed || confirmBtn.disabled) return;
      api.setError('');
      confirmBtn.disabled = true;
      try {
        const err = await onSubmit?.(el, api);
        if (err) { api.setError(err); confirmBtn.disabled = false; return; }
        api.close(true);
      } catch (e) {
        api.setError(e?.message || 'Something went wrong.');
        confirmBtn.disabled = false;
      }
    };
    confirmBtn.addEventListener('click', submit);
    form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
    el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => api.close(false)));
    scrim.addEventListener('pointerdown', (e) => { if (e.target === scrim) api.close(false); });

    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); api.close(false); return; }
      if (e.key !== 'Tab') return;
      const f = [...el.querySelectorAll('button:not(:disabled), input, [tabindex="0"]')].filter((x) => x.offsetParent !== null);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    document.addEventListener('keydown', onKey, true);

    onMount?.(el, api);
    if (!el.contains(document.activeElement)) (el.querySelector('input') || confirmBtn).focus();
  });
}

/** Single text field dialog (new folder / rename). onSubmit(value) returns an error string or nothing. */
export function promptName({ title, label = 'Name', value = '', confirmLabel = 'Save', selectBase = false, onSubmit }) {
  return openDialog({
    title, confirmLabel, width: 400,
    body: `<label class="field"><span class="field-label">${esc(label)}</span><input class="input" name="name" value="${esc(value)}" autocomplete="off" spellcheck="false" maxlength="120" /></label>`,
    onMount(el, api) {
      const input = el.querySelector('input');
      input.focus();
      const dot = value.lastIndexOf('.');
      input.setSelectionRange(0, selectBase && dot > 0 ? dot : value.length);
      input.addEventListener('input', () => { api.setError(''); api.setConfirmDisabled(!input.value.trim()); });
    },
    onSubmit: (el) => onSubmit(el.querySelector('input').value),
  });
}

export function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return openDialog({ title, description: message, confirmLabel, danger, width: 400 });
}
