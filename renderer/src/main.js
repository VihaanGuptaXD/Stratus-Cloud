import { store } from './state/store.js';
import { showMenu } from './ui/menu.js';
import { uploadMenu } from './ui/contextMenus.js';
import { toast } from './ui/toast.js';
import * as actions from './actions.js';
import * as cmd from './ui/commands.js';
import { initSidebar } from './ui/sidebar.js';
import { initToolbar } from './ui/toolbar.js';
import { initBrowser } from './ui/browser.js';
import { initDetails } from './ui/details.js';
import { initSelectionBar } from './ui/selectionBar.js';
import { initTransfers } from './ui/transfers.js';
import { initQuickLook } from './ui/quicklook.js';
import { initDnd } from './ui/dnd.js';
import { initShortcuts } from './ui/shortcuts.js';
import { openStorageDialog } from './ui/storageDialog.js';
import { initSettings } from './ui/settings.js';

const app = document.getElementById('app');
const sidebar = document.getElementById('sidebar');
const details = document.getElementById('details');

/** Mirror open/closed panel state onto the DOM (CSS handles the animation). */
function syncShell(s) {
  app.dataset.sidebar = s.sidebarOpen ? 'open' : 'closed';
  app.dataset.details = s.detailsOpen ? 'open' : 'closed';
  sidebar.inert = !s.sidebarOpen;
  details.inert = !s.detailsOpen;
}

// Global [data-action] buttons
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-action]');
  if (!b) return;
  switch (b.dataset.action) {
    case 'toggle-sidebar': actions.toggleSidebar(); break;
    case 'toggle-details': actions.toggleDetails(); break;
    case 'monitor': actions.toggleMonitoring(); break;
    case 'new-folder': cmd.cmdNewFolder(); break;
    case 'upload': showMenu({ anchor: b, align: 'end', items: uploadMenu() }); break;
    case 'storage': openStorageDialog(); break;
    default: break;
  }
});
document.getElementById('panelScrim').addEventListener('click', () => { actions.setSidebar(false); actions.setDetails(false); });

// Collapse panels when the viewport becomes narrow
window.matchMedia('(max-width: 860px)').addEventListener('change', (m) => {
  if (m.matches) { actions.setSidebar(false); actions.setDetails(false); }
});

initSidebar();
initToolbar();
initBrowser();
initDetails();
initSelectionBar();
initTransfers();
initQuickLook();
initDnd();
initShortcuts();

syncShell(store.get());
store.subscribe((s, p) => { if (s.sidebarOpen !== p.sidebarOpen || s.detailsOpen !== p.detailsOpen) syncShell(s); });

initSettings();
actions.initEngine().catch((e) => toast({ message: e.message, tone: 'error' }));
