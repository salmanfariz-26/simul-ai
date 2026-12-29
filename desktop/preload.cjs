// What the page can ask the app for: a folder that the user picks. Everything else goes through simul ai itself.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('simulApp', { folder: () => ipcRenderer.invoke('folder') });
