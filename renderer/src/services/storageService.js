/**
 * The seam between the UI and the upload engine. Every method maps to something the backend
 * really does; see adapters/ipcAdapter.js.
 */
import { IpcAdapter } from './adapters/ipcAdapter.js';

export const storage = new IpcAdapter();
