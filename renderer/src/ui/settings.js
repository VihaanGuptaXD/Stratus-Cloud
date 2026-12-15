/** Settings, first-run setup and the Telegram sign-in prompts, built on the existing dialog. */
import { store } from '../state/store.js';
import * as actions from '../actions.js';
import { openDialog, confirmDialog } from './dialog.js';
import { toast } from './toast.js';
import { esc, plural } from '../utils/format.js';

const api = window.stratus;
const field = (label, name, type = 'text', value = '') =>
  `<label class="field" style="margin-bottom:12px"><span class="field-label">${label}</span><input class="input" name="${name}" type="${type}" value="${esc(value)}" autocomplete="off" spellcheck="false" /></label>`;
const button = (act, label) => `<button type="button" class="btn btn-sm" data-s="${act}">${label}</button>`;

function openSetup() {
  openDialog({
    title: 'Connect Telegram', confirmLabel: 'Continue',
    description: 'Enter the API ID and hash from my.telegram.org. They are encrypted on this computer.',
    body: field('API ID', 'apiId') + field('API hash', 'apiHash', 'password'),
    onSubmit: (el) => {
      const apiId = el.querySelector('[name=apiId]').value.trim();
      const apiHash = el.querySelector('[name=apiHash]').value.trim();
      if (!/^\d+$/.test(apiId) || !apiHash) return 'Enter a numeric API ID and the API hash.';
      api.login(Number(apiId), apiHash).catch((e) => toast({ message: e.message, tone: 'error' }));
    },
  });
}

const STEPS = {
  phone: ['Phone number (with country code)', 'tel'], code: ['Login code', 'text'], password: ['Two-step verification password', 'password'],
  email: ['Login email', 'email'], emailCode: ['Email verification code', 'text'],
};
let prompting = false;

async function showPrompt({ step, error }) {
  if (prompting) return;
  prompting = true;
  const [label, type] = STEPS[step];
  let value = null;
  await openDialog({
    title: 'Sign in to Telegram', confirmLabel: 'Continue', description: error ? `Telegram said: ${error}` : '',
    body: field(label, 'value', type),
    onSubmit: (el) => { value = el.querySelector('input').value; if (!value.trim()) return 'This field is required.'; },
  });
  prompting = false;
  await actions.run(api.answer(value === null ? null : step === 'password' ? value : value.trim()));
}

export async function openSettings() {
  const app = store.get().app;
  if (!app) return;
  if (app.connection === 'setup') return openSetup();
  let channels = [];
  if (app.connection === 'connected') channels = (await actions.run(api.channels())) ?? [];
  const options = ['<option value="">Choose a private channel…</option>', ...channels.map((c) => `<option value="${esc(c.id)}" ${c.id === app.channel?.id ? 'selected' : ''}>${esc(c.title)}</option>`)].join('');

  const card = (ic, title, hint, content) => `<section class="set-card">
    <div class="set-main"><h3>${title}</h3><p class="set-hint">${hint}</p>${content}</div></section>`;
  const online = app.connection === 'connected';
  const theme = await api.theme();
  const themes = ['system', 'light', 'dark'].map((t) => `<button type="button" data-theme-set="${t}" aria-pressed="${t === theme}">${t[0].toUpperCase()}${t.slice(1)}</button>`).join('');

  openDialog({
    title: 'Settings', confirmLabel: 'Done', hideCancel: true, width: 540, className: 'settings',
    body: `
      ${app.error ? `<p class="set-alert">${esc(app.error)}</p>` : ''}
      ${card('grid', 'Appearance', 'System follows your Windows setting.', `<div class="seg themes" role="group" aria-label="Theme">${themes}</div>`)}
      ${card('cloud', 'Account', app.account ? esc(app.account) : 'Not signed in', `
        <div class="set-row"><span class="set-pill ${online ? 'ok' : 'bad'}">${online ? 'Connected' : 'Not connected'}</span>
        <span class="set-actions">${app.account ? button('logout', 'Sign out') : button('setup', 'API credentials') + button('login', 'Sign in')}</span></div>`)}
      ${card('upload', 'Destination channel', 'Uploads and deletions apply to this private channel.',
        `<select class="input" name="channel" aria-label="Destination channel" ${channels.length ? '' : 'disabled'}>${options}</select>`)}
      ${card('folder', 'Monitored folder', 'New and changed files in this folder upload automatically.', `
        <div class="set-row"><span class="set-path selectable" data-folder-label>${esc(app.folder ?? 'None selected')}</span>${button('folder', 'Choose…')}</div>`)}
      ${card('clock', 'Import history', 'Bring in data\\uploads.db from the command-line version so files are not sent twice.',
        `<div>${button('import', 'Import…')}</div>`)}`,
    onMount(el, dialog) {
      el.querySelector('[name=channel]').addEventListener('change', async (e) => {
        if (!e.target.value) return;
        dialog.setError('');
        try { await api.setChannel(e.target.value); toast({ message: 'Destination channel saved' }); }
        catch (err) { dialog.setError(err.message); }
      });
      el.addEventListener('click', async (e) => {
        const set = e.target.closest('[data-theme-set]')?.dataset.themeSet;
        if (set) {
          await api.theme(set);
          el.querySelectorAll('[data-theme-set]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.themeSet === set)));
          return;
        }
        const act = e.target.closest('[data-s]')?.dataset.s;
        if (!act) return;
        if (act === 'folder') { await actions.chooseFolder(); el.querySelector('[data-folder-label]').textContent = store.get().app.folder ?? 'None selected'; return; }
        if (act === 'import') {
          const added = await actions.run(api.importHistory());
          if (added != null) toast({ message: `Imported ${plural(added, 'record')}` });
          return;
        }
        dialog.close();
        if (act === 'setup') openSetup();
        if (act === 'login') actions.run(api.login());
        if (act === 'logout' && (await confirmDialog({ title: 'Sign out?', message: 'Monitoring stops and the saved session is removed.', confirmLabel: 'Sign out', danger: true }))) actions.run(api.logout());
      });
    },
  });
}

export function initSettings() {
  let offered = false;
  store.subscribe((s, p) => {
    if (s.app === p.app || !s.app) return;
    if (s.app.prompt) showPrompt(s.app.prompt);
    else if (!offered && s.app.connection === 'setup') { offered = true; openSetup(); }
  });
}
