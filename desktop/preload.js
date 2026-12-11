// Tells the Morthane page it runs in its own app window (not a browser tab).
window.MORTHANE_NATIVE = true;
window.MORTHANE_DESKTOP = process.platform;
// the one-click update (see updater.js)
const { ipcRenderer } = require('electron');
window.MORTHANE_PICKZIPS = () => ipcRenderer.invoke('pick-zips');
window.MORTHANE_UPDATER = {
  status: () => ipcRenderer.invoke('update-status'),
  check: () => ipcRenderer.invoke('update-check'),
  install: () => ipcRenderer.invoke('update-install'),
};
