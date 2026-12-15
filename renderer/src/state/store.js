export function createStore(initial) {
  let state = initial;
  const subs = new Set();
  return {
    get: () => state,
    set(patch) {
      const prev = state;
      state = { ...state, ...(typeof patch === 'function' ? patch(prev) : patch) };
      subs.forEach((fn) => fn(state, prev));
    },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
  };
}

const PREFS_KEY = 'stratus:prefs:v1';
const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { return {}; } };
const savePrefs = (p) => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* storage unavailable */ } };

const prefs = loadPrefs();
const wide = window.innerWidth > 860;

export const store = createStore({
  // location
  scope: 'folder',          // 'folder' | 'recent' | 'starred' | 'queue' | 'failed' | 'history'
  folderId: null,
  query: '',
  // data (from the storage service)
  items: [],
  tree: [],
  crumbs: [],
  usage: null,
  app: null, // latest engine snapshot
  loading: true,
  // selection
  downloads: [],
  selection: [],
  selecting: false, // multi-select mode
  focus: null,      // item whose info is shown (single click)
  anchor: null,
  cursor: null,
  // view
  view: prefs.view === 'list' ? 'list' : 'grid',
  sort: { key: 'name', dir: 'asc' },
  filter: 'all',
  sidebarOpen: wide ? prefs.sidebarOpen !== false : false,
  detailsOpen: wide && window.innerWidth >= 1280 ? prefs.detailsOpen !== false : false,
  expanded: [],
  // overlays / transient
  quickLookId: null,
  transfers: [],
});

let last = '';
store.subscribe((s) => {
  const p = { view: s.view, sidebarOpen: s.sidebarOpen, detailsOpen: s.detailsOpen };
  const j = JSON.stringify(p);
  if (j !== last) { last = j; savePrefs(p); }
});
