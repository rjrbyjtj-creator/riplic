'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const onOrbitEvent = (listener) => {
  if (typeof listener !== 'function') return () => {};
  const handler = (_event, payload) => {
    try {
      listener(payload);
    } catch (error) {
      console.error('[REPLIK] Orbit event listener failed:', error);
    }
  };
  ipcRenderer.on('replik:orbit-event', handler);
  return () => ipcRenderer.removeListener('replik:orbit-event', handler);
};

// Narrow, promise-only native API. No ipcRenderer, Node API, filesystem, or
// arbitrary IPC channel is exposed to the hosted workspace.
const api = Object.freeze({
  getOrbitStatus: () => ipcRenderer.invoke('replik:orbit-status'),
  startOrbit: () => ipcRenderer.invoke('replik:orbit-start'),
  stopOrbit: () => ipcRenderer.invoke('replik:orbit-stop'),
  sendChat: (text) => ipcRenderer.invoke('replik:orbit-chat', text),
  cancelChat: () => ipcRenderer.invoke('replik:orbit-chat-cancel'),
  listMonitors: () => ipcRenderer.invoke('replik:orbit-monitors-list'),
  selectMonitor: (index) => ipcRenderer.invoke('replik:orbit-monitor-select', index),
  pair: (code) => ipcRenderer.invoke('replik:orbit-pair', code),
  requestPairingCode: () => ipcRenderer.invoke('replik:orbit-pairing-request'),
  startLive: () => ipcRenderer.invoke('replik:orbit-live-start'),
  stopLive: () => ipcRenderer.invoke('replik:orbit-live-stop'),
  setLiveMuted: (muted) => ipcRenderer.invoke('replik:orbit-live-mute', muted),
  silenceLiveOutput: () => ipcRenderer.invoke('replik:orbit-live-silence'),
  grantScreen: (minutes) => ipcRenderer.invoke('replik:orbit-grant-screen', minutes),
  grantMouse: (minutes) => ipcRenderer.invoke('replik:orbit-grant-mouse', minutes),
  revokeScreen: () => ipcRenderer.invoke('replik:orbit-revoke-screen'),
  revokeMouse: () => ipcRenderer.invoke('replik:orbit-revoke-mouse'),
  revokeAllPermissions: () => ipcRenderer.invoke('replik:orbit-revoke-all'),
  emergencyStop: () => ipcRenderer.invoke('replik:orbit-emergency-stop'),
  captureScreen: () => ipcRenderer.invoke('replik:orbit-capture-screen'),
  onOrbitEvent
});

// The hosted REPLIK workspace already integrates with REPLIKDesktop. Keep that
// stable bridge name while also exposing the explicitly native REPLIKNative API.
contextBridge.exposeInMainWorld('REPLIKDesktop', api);
contextBridge.exposeInMainWorld('REPLIKNative', api);
