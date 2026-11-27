const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  printUrl: (url) => ipcRenderer.invoke('print-url', url),
  restartApp: () => ipcRenderer.send('restart-app')
});