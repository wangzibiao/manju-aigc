const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  platform: process.platform,
  version: process.versions.electron,
  retry: () => ipcRenderer.invoke("desktop:retry"),
  openDownloads: () => ipcRenderer.invoke("desktop:open-downloads"),
  chooseDownloadDir: () => ipcRenderer.invoke("desktop:choose-download-dir"),
  getDownloadDir: () => ipcRenderer.invoke("desktop:get-download-dir"),
});
