/**
 * Commands: user-level operations. Menus, shortcuts, buttons and the selection bar all call these.
 */
import { store } from '../state/store.js';
import * as actions from '../actions.js';
import { targetIds } from '../state/selectors.js';
import { typeOf } from '../utils/fileTypes.js';
import { toast } from './toast.js';

const selectedIds = () => targetIds(store.get());
const nodesOf = (ids) => store.get().items.filter((i) => ids.includes(i.id));

export const cmdUpload = () => actions.pickAndUpload(false);
export const cmdUploadFolder = () => actions.pickAndUpload(true);
export const cmdNewFolder = () => actions.newFolder();
export function cmdDelete(ids = selectedIds()) { if (ids.length) return actions.remove(ids); }

export function cmdOpen(id) {
  const node = nodesOf([id])[0];
  if (!node) return;
  if (node.type === 'folder') actions.navigate({ folderId: node.id });
  else if (node.localUrl && ['image', 'text', 'code', 'audio', 'video'].includes(typeOf(node))) actions.openQuickLook(node.id);
  else toast({ message: node.localUrl ? 'No preview for this file type.' : 'Preview needs the original file on this computer.' });
}

export function cmdStar(ids = selectedIds()) { if (ids.length) return actions.toggleStar(ids); }
export function cmdRetry(ids = selectedIds()) { return actions.retry(nodesOf(ids)); }
export function cmdReveal(id = selectedIds()[0]) { const n = nodesOf([id])[0]; if (n) return actions.reveal(n); }
