'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('REPLIKOverlay', Object.freeze({
  onEvent(listener) {
    if (typeof listener !== 'function') return () => {};
    const handler = (_event, payload) => {
      try { listener(payload); } catch { /* isolate overlay rendering errors */ }
    };
    ipcRenderer.on('replik:orbit-overlay-event', handler);
    return () => ipcRenderer.removeListener('replik:orbit-overlay-event', handler);
  }
}));
