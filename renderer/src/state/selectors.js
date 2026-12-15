import { matchesFilter, typeInfo } from '../utils/fileTypes.js';

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
const sizeOf = (n) => (n.type === 'folder' ? n.totalSize ?? 0 : n.size ?? 0);

let cache = { deps: null, value: [] };

/** Filtered + sorted items for the current view. Memoised on its inputs. */
export const targetIds = (s) => (s.selecting ? s.selection : s.focus ? [s.focus] : []);

export function visibleItems(s) {
  const deps = [s.items, s.filter, s.sort.key, s.sort.dir, s.scope, s.query];
  if (cache.deps && cache.deps.every((v, i) => v === deps[i])) return cache.value;

  const dir = s.sort.dir === 'asc' ? 1 : -1;
  const foldersFirst = s.scope === 'folder' && !s.query;
  const value = s.items
    .filter((n) => matchesFilter(n, s.filter))
    .sort((a, b) => {
      if (foldersFirst && a.type !== b.type) return a.type === 'folder' ? -1 : 1;
      let r = 0;
      switch (s.sort.key) {
        case 'modified': r = a.modified - b.modified; break;
        case 'size': r = sizeOf(a) - sizeOf(b); break;
        case 'kind': r = typeInfo(a).label.localeCompare(typeInfo(b).label) || byName(a, b); break;
        default: r = byName(a, b);
      }
      return r * dir || byName(a, b);
    });
  cache = { deps, value };
  return value;
}

export function selectedNodes(s) {
  const set = new Set(targetIds(s));
  return visibleItems(s).filter((n) => set.has(n.id));
}

export function scopeTitle(s) {
  if (s.query) return `Results for “${s.query}”`;
  if (s.scope === 'recent') return 'Recent';
  if (s.scope === 'starred') return 'Starred';
  if (s.scope === 'queue') return 'Upload queue';
  if (s.scope === 'failed') return 'Failed uploads';
  if (s.scope === 'history') return 'Upload history';
  return s.crumbs.length ? s.crumbs[s.crumbs.length - 1].name : 'My files';
}
