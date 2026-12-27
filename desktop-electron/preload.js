const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nedShellDesktop', {
  getWindowInfo: () => ipcRenderer.invoke('window:info'),
  getWindowFullscreen: () => ipcRenderer.invoke('window:fullscreen:get'),
  toggleWindowFullscreen: () => ipcRenderer.invoke('window:fullscreen:toggle'),
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximizeWindow: () => ipcRenderer.invoke('window:maximize:toggle'),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  getWindowPosition: () => ipcRenderer.invoke('window:position:get'),
  setWindowPosition: (x, y) => ipcRenderer.invoke('window:position:set', x, y),
});
