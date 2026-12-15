export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
/** Human-readable shortcut, e.g. sc('B') → "⌘B" on macOS, "Ctrl+B" elsewhere. */
export const sc = (key) => (isMac ? `⌘${key}` : `Ctrl+${key}`);
export const isMod = (e) => (isMac ? e.metaKey : e.ctrlKey);
