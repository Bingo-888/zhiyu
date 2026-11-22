const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('zhiyu', {
  save: (name, bytes) => ipcRenderer.invoke('save-export', name, bytes),
  request: (url, options) => ipcRenderer.invoke('provider-request', url, options),
  openReader: id => ipcRenderer.invoke('open-reader', id),
  closeReader: () => ipcRenderer.invoke('close-reader'),
});
