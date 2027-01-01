'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('REPLIKOrbitHud', Object.freeze({
  onEvent(listener) {
    if (typeof listener !== 'function') return () => {};
    const handler = (_event, payload) => {
      try { listener(payload); } catch { /* isolate HUD rendering */ }
    };
    ipcRenderer.on('replik:orbit-hud-event', handler);
    return () => ipcRenderer.removeListener('replik:orbit-hud-event', handler);
  },
  stopOrbit: () => ipcRenderer.invoke('replik:orbit-hud-stop')
}));
