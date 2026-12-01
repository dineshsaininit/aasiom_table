const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aasiomDesktop', {
  platform: process.platform,
  listScreens: () => ipcRenderer.invoke('screens:list'),
  chooseScreen: (id) => ipcRenderer.invoke('screens:choose', id),
  notify: (title, body) => ipcRenderer.invoke('notify', { title, body }),
  flash: () => ipcRenderer.invoke('window:flash'),
});
