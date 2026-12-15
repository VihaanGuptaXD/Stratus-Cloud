const { contextBridge, ipcRenderer, webUtils } = require("electron");

const call = async (channel, ...args) => {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (r.error) throw new Error(r.error);
  return r.value;
};
const names = ["state", "login", "answer", "logout", "channels", "setChannel", "chooseFolder", "startMonitoring",
  "stopMonitoring", "pickAndUpload", "retry", "star", "reveal", "importHistory", "createFolder", "remove", "move", "theme", "download", "downloads", "cancelDownload", "clearDownloads", "revealDownload", "pause", "resume", "cancel"];
const on = (channel) => (fn) => ipcRenderer.on(channel, (_e, value) => fn(value));

contextBridge.exposeInMainWorld("stratus", {
  ...Object.fromEntries(names.map((n) => [n, (...args) => call(n, ...args)])),
  // Paths are resolved here from real dropped File objects; the page cannot name arbitrary paths.
  uploadFiles: (files, target) => call("uploadPaths", [...files].map((f) => webUtils.getPathForFile(f)), target),
  onState: on("state"),
  onDownloads: on("downloads"),
  onProgress: on("progress"),
  onNotice: on("notice"),
});
