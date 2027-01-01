'use strict';

const { app, BrowserWindow, Menu, shell, session, ipcMain, dialog, screen } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const APP_ORIGIN = 'https://rjrbyjtj-creator.github.io';
const APP_PREFIX = '/Madar-F/';
const LOGIN_URL = APP_ORIGIN + APP_PREFIX + 'auth.html#login';
const WINDOW_TITLE = 'REPLIK';
const ENGINE_STATUS_TIMEOUT_MS = 5_000;
const ENGINE_READY_TIMEOUT_MS = 90_000;
const ENGINE_READY_POLL_MS = 750;
const ENGINE_STOP_TIMEOUT_MS = 25_000;

let mainWindow = null;
let orbitEngineClient = null;
let orbitEngineLaunchPromise = null;
let orbitEngineStopPromise = null;
let orbitAccountToken = null;
let orbitStartupCancelled = false;
let quitting = false;
let orbitOverlayActive = false;
let orbitOverlayMonitors = [];
let orbitOverlayStatus = 'ready';
let overlayRefreshTimer = null;
let hudRefreshTimer = null;
let orbitHudWindow = null;
const orbitOverlayWindows = new Map();

function isInternalAppUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return url.protocol === 'https:' &&
      url.hostname === 'rjrbyjtj-creator.github.io' &&
      (url.pathname === '/Madar-F' || url.pathname.startsWith(APP_PREFIX));
  } catch {
    return false;
  }
}

function openExternalSafely(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (url.protocol === 'https:' || url.protocol === 'http:') {
      return shell.openExternal(url.toString());
    }
  } catch {
    // Ignore malformed or unsupported URLs.
  }
  return Promise.resolve();
}

function isTrustedWorkspaceUrl(value) {
  try {
    const url = new URL(value);
    return url.origin === APP_ORIGIN &&
      url.pathname === APP_PREFIX + 'ai/codex_workspace_settings%20(2).html';
  } catch {
    return false;
  }
}

function assertTrustedRenderer(event) {
  const frameUrl = event.senderFrame?.url || event.sender.getURL();
  if (event.sender !== mainWindow?.webContents ||
      (event.senderFrame && event.senderFrame !== event.sender.mainFrame) ||
      !isTrustedWorkspaceUrl(frameUrl)) {
    throw new Error('Untrusted REPLIK renderer');
  }
}

async function confirmOrbitPermission(title, message, detail) {
  if (!mainWindow || mainWindow.isDestroyed()) throw new Error('پنجره REPLIK در دسترس نیست.');
  const result = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title,
    message,
    detail,
    buttons: ['اجازه می‌دهم', 'انصراف'],
    defaultId: 1,
    cancelId: 1,
    noLink: true
  });
  if (result.response !== 0) throw new Error('درخواست مجوز توسط کاربر لغو شد.');
}

function sendOverlayEvent(win, payload) {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
    win.webContents.send('replik:orbit-overlay-event', payload);
  }
}

function sendOrbitHudEvent(payload) {
  if (orbitHudWindow && !orbitHudWindow.isDestroyed() && !orbitHudWindow.webContents.isDestroyed()) {
    orbitHudWindow.webContents.send('replik:orbit-hud-event', payload);
  }
}

function positionOrbitHudWindow() {
  if (!orbitHudWindow || orbitHudWindow.isDestroyed()) return;
  const bounds = screen.getPrimaryDisplay().bounds;
  const width = 300;
  const height = 142;
  orbitHudWindow.setBounds({
    x: Math.round(bounds.x + (bounds.width - width) / 2),
    y: Math.round(bounds.y + 8),
    width,
    height
  });
  orbitHudWindow.setAlwaysOnTop(true, 'screen-saver');
}

function createOrbitHudWindow() {
  if (orbitHudWindow && !orbitHudWindow.isDestroyed()) {
    positionOrbitHudWindow();
    orbitHudWindow.showInactive();
    return;
  }

  const hud = new BrowserWindow({
    width: 300,
    height: 142,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    show: false,
    focusable: true,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    title: 'ORBIT',
    webPreferences: {
      preload: path.join(__dirname, 'orbit-hud-preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true
    }
  });
  orbitHudWindow = hud;
  hud.setAlwaysOnTop(true, 'screen-saver');
  hud.setContentProtection(true);
  if (typeof hud.setVisibleOnAllWorkspaces === 'function') {
    try { hud.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch { /* supported on most Windows builds */ }
  }
  hud.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  hud.webContents.on('will-navigate', (event) => event.preventDefault());
  hud.once('ready-to-show', () => {
    if (!orbitOverlayActive || quitting || hud.isDestroyed()) return;
    positionOrbitHudWindow();
    // The engine can emit its first status while the HUD is still loading.
    // Replay the latest status once the renderer has installed its listener.
    sendOrbitHudEvent({ type: 'status', state: orbitOverlayStatus });
    hud.showInactive();
    hud.moveTop();
    hud.setAlwaysOnTop(true, 'screen-saver');
  });
  hud.on('closed', () => {
    if (orbitHudWindow === hud) orbitHudWindow = null;
    // If the HUD is dismissed or its native window is closed, restore it while
    // ORBIT remains active. A normal Stop clears orbitOverlayActive first.
    if (orbitOverlayActive && !quitting) scheduleOrbitHudRefresh();
  });
  hud.webContents.on('render-process-gone', () => {
    if (orbitHudWindow === hud) {
      orbitHudWindow = null;
      scheduleOrbitHudRefresh();
    }
  });
  void hud.loadFile(path.join(__dirname, 'orbit-hud.html')).catch((error) => {
    console.error('[REPLIK] Could not load native ORBIT HUD:', error);
  });
}

function destroyOrbitHudWindow() {
  clearTimeout(hudRefreshTimer);
  hudRefreshTimer = null;
  const hud = orbitHudWindow;
  orbitHudWindow = null;
  if (hud && !hud.isDestroyed()) hud.destroy();
}

function scheduleOrbitHudRefresh() {
  if (!orbitOverlayActive || hudRefreshTimer) return;
  hudRefreshTimer = setTimeout(() => {
    hudRefreshTimer = null;
    if (orbitOverlayActive && !quitting) createOrbitHudWindow();
  }, 250);
  hudRefreshTimer.unref?.();
}

function setOverlayStatus(state) {
  orbitOverlayStatus = state;
  for (const win of orbitOverlayWindows.values()) sendOverlayEvent(win, { type: 'status', state });
  sendOrbitHudEvent({ type: 'status', state });
}

function mapPhysicalPoint(x, y) {
  if (![x, y].every(Number.isFinite)) return null;
  const monitor = orbitOverlayMonitors.find((item) =>
    x >= item.x && y >= item.y && x < item.x + item.width && y < item.y + item.height
  );
  if (!monitor) return null;

  // Engine coordinates are physical pixels; Electron windows use DIPs. Let
  // Electron apply the correct per-display transform, including mixed DPI.
  const dip = screen.screenToDipPoint({ x, y });
  const display = screen.getDisplayNearestPoint(dip);
  if (!display) return null;
  return {
    display,
    x: Math.max(0, Math.min(display.bounds.width - 1, dip.x - display.bounds.x)),
    y: Math.max(0, Math.min(display.bounds.height - 1, dip.y - display.bounds.y))
  };
}

function createOrbitOverlayWindows() {
  const primaryId = screen.getPrimaryDisplay().id;
  for (const display of screen.getAllDisplays()) {
    if (orbitOverlayWindows.has(display.id)) continue;
    const bounds = display.bounds;
    const win = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      focusable: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      webPreferences: {
        preload: path.join(__dirname, 'overlay-preload.cjs'),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true
      }
    });
    win.setIgnoreMouseEvents(true, { forward: true });
    win.setAlwaysOnTop(true, 'screen-saver');
    // Keep the assistant's own pointer and labels out of the screenshots sent to Gemini.
    win.setContentProtection(true);
    orbitOverlayWindows.set(display.id, win);
    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      sendOverlayEvent(win, { type: 'status', state: orbitOverlayStatus });
      if (orbitOverlayActive && !quitting) {
        win.showInactive();
        win.moveTop();
        win.setAlwaysOnTop(true, 'screen-saver');
      }
    });
    win.on('closed', () => {
      if (orbitOverlayWindows.get(display.id) === win) orbitOverlayWindows.delete(display.id);
    });
    win.webContents.on('render-process-gone', () => {
      if (orbitOverlayWindows.get(display.id) === win) {
        orbitOverlayWindows.delete(display.id);
        scheduleOrbitOverlayRefresh();
      }
    });
    void win.loadFile(path.join(__dirname, 'overlay.html'), {
      query: { primary: display.id === primaryId ? '1' : '0' }
    }).catch((error) => {
      console.error('[REPLIK] Could not load ORBIT desktop overlay:', error);
    });
  }
}

function destroyOrbitOverlayWindows() {
  clearTimeout(overlayRefreshTimer);
  overlayRefreshTimer = null;
  for (const win of orbitOverlayWindows.values()) {
    if (!win.isDestroyed()) win.destroy();
  }
  orbitOverlayWindows.clear();
}

async function activateOrbitOverlay(client) {
  const monitors = await withTimeout(
    client.call('monitors.list'),
    ENGINE_STATUS_TIMEOUT_MS,
    'دریافت فهرست نمایشگرها برای پنجره شناور ORBIT ناموفق بود.'
  );
  if (!Array.isArray(monitors) || monitors.length === 0) {
    throw new Error('نمایشگر قابل استفاده‌ای برای پنجره شناور ORBIT پیدا نشد.');
  }
  orbitOverlayMonitors = monitors.filter((item) =>
    item && [item.x, item.y, item.width, item.height].every(Number.isFinite) &&
    item.width > 0 && item.height > 0
  );
  if (orbitOverlayMonitors.length === 0) throw new Error('اطلاعات نمایشگرها برای ORBIT معتبر نیست.');
  orbitOverlayActive = true;
  createOrbitOverlayWindows();
  createOrbitHudWindow();
  setOverlayStatus('connecting');
}

function routeOrbitOverlayEvent(event) {
  if (!orbitOverlayActive || !event || typeof event.name !== 'string') return;
  const data = event.data && typeof event.data === 'object' ? event.data : {};

  if (event.name === 'DESKTOP_POINTER') {
    const start = mapPhysicalPoint(Number(data.x), Number(data.y));
    if (!start) return;
    let end = null;
    if (data.hasEnd === true) end = mapPhysicalPoint(Number(data.x2), Number(data.y2));
    for (const [displayId, win] of orbitOverlayWindows) {
      if (displayId !== start.display.id) {
        sendOverlayEvent(win, { type: 'clear-pointer' });
        continue;
      }
      sendOverlayEvent(win, {
        type: 'pointer',
        phase: String(data.phase || 'preview'),
        action: String(data.action || ''),
        x: start.x,
        y: start.y,
        x2: end && end.display.id === start.display.id ? end.x : start.x,
        y2: end && end.display.id === start.display.id ? end.y : start.y,
        hasEnd: Boolean(end && end.display.id === start.display.id)
      });
    }
    if (data.phase === 'preview' || data.phase === 'running') setOverlayStatus('working');
    else if (data.phase === 'complete') setOverlayStatus('ready');
    else if (data.phase === 'cancelled') setOverlayStatus('ready');
    return;
  }

  if (event.name === 'TOOL_APPROVAL_REQUIRED') setOverlayStatus('approval');
  else if (event.name === 'TOOL_REQUESTED') setOverlayStatus('working');
  else if (event.name === 'TOOL_EXECUTED') setOverlayStatus('ready');
  else if (event.name === 'TOOL_FAILED' || event.name === 'ENGINE_ERROR') setOverlayStatus('error');
  else if (event.name === 'PAIRING_REQUIRED') setOverlayStatus('connecting');
  else if (event.name === 'SESSION_EXPIRED') setOverlayStatus('error');
  else if (event.name === 'BACKEND_DISCONNECTED') setOverlayStatus('offline');
  else if (event.name === 'BACKEND_CONNECTED') setOverlayStatus('connecting');
  else if (event.name === 'SESSION_CREATED' || event.name === 'LIVE_STOPPED') setOverlayStatus('ready');
  else if (event.name === 'LIVE_STARTED') setOverlayStatus('live');
  else if (event.name === 'ENGINE_STOPPED') setOverlayStatus('offline');
}

function scheduleOrbitOverlayRefresh() {
  if (!orbitOverlayActive || overlayRefreshTimer) return;
  overlayRefreshTimer = setTimeout(async () => {
    overlayRefreshTimer = null;
    const client = orbitEngineClient;
    if (!orbitOverlayActive || !client) return;
    try {
      const monitors = await client.call('monitors.list');
      if (Array.isArray(monitors)) {
        orbitOverlayMonitors = monitors.filter((item) =>
          item && [item.x, item.y, item.width, item.height].every(Number.isFinite) &&
          item.width > 0 && item.height > 0
        );
      }
      destroyOrbitOverlayWindows();
      createOrbitOverlayWindows();
      setOverlayStatus('ready');
    } catch (error) {
      console.error('[REPLIK] Could not refresh ORBIT display overlays:', error);
    }
  }, 350);
  overlayRefreshTimer.unref?.();
}

function sendOrbitEvent(event) {
  // The engine completes its legacy auto-pair handshake internally. Never
  // surface the temporary compatibility code or its manual-pairing event in
  // the signed-in REPLIK workspace.
  if (event?.name === 'PAIRING_REQUIRED') {
    setOverlayStatus('connecting');
    return;
  }
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('replik:orbit-event', event);
  }
  routeOrbitOverlayEvent(event);
}

function engineRoot() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'vendor', 'desktop-engine')
    : path.join(__dirname, 'vendor', 'desktop-engine');
}

function assertEngineBundle(root) {
  const fs = require('node:fs');
  const required = [
    path.join(root, 'dist', 'src', 'ipc-main.js'),
    path.join(root, 'dist', 'src', 'integration', 'ipc-client.js'),
    path.join(root, 'native', 'windows', 'replic-helper.ps1'),
    path.join(root, 'node_modules', 'ws', 'package.json'),
    path.join(root, 'package.json')
  ];
  const missing = required.filter((file) => !fs.existsSync(file));
  if (missing.length) {
    throw new Error(
      'بسته موتور ORBIT ناقص است. فایل‌های زیر پیدا نشدند: ' +
      missing.map((file) => path.relative(root, file)).join('، ')
    );
  }
}

async function getAccountToken() {
  const current = mainWindow;
  if (!current || current.isDestroyed() || !isTrustedWorkspaceUrl(current.webContents.getURL())) {
    throw new Error('برای روشن‌کردن ORBIT ابتدا وارد حساب REPLIK شوید.');
  }
  const token = await current.webContents.executeJavaScript(
    "localStorage.getItem('replik_token') || sessionStorage.getItem('replik_token') || localStorage.getItem('madar_token') || sessionStorage.getItem('madar_token') || ''",
    true
  );
  if (typeof token !== 'string' || !token.trim()) {
    throw new Error('نشست ورود REPLIK پیدا نشد؛ دوباره وارد حساب خود شوید.');
  }
  return token.trim();
}

function isOrbitConfigured(token = orbitAccountToken) {
  return typeof token === 'string' && token.length > 0 && token.length <= 8192;
}

/**
 * The desktop engine needs only a small, explicit environment allowlist.
 * Do not forward unrelated app, developer, or CI secrets to the child process.
 */
function createEngineEnvironment(accountToken) {
  const allowed = [
    'REPLIC_BACKEND_URL',
    'REPLIC_SCREEN_POLICY',
    'REPLIC_UI_ELEMENTS',
    'REPLIC_AUTO_PAIR',
    'REPLIC_LOG_LEVEL',
    'REPLIC_LOG_FILE',
    'REPLIC_BROWSER',
    'REPLIC_MONITOR',
    'REPLIC_APPROVAL_TIMEOUT_MS',
    'REPLIC_TOOL_DEADLINE_MS',
    'REPLIC_HELPER_IDLE_MS',
    'SYSTEMROOT',
    'WINDIR',
    'PATH',
    'TEMP',
    'TMP',
    'USERPROFILE',
    'LOCALAPPDATA',
    'APPDATA',
    'PROGRAMDATA',
    'PROGRAMFILES',
    'PROGRAMFILES(X86)',
    'COMMONPROGRAMFILES',
    'COMMONPROGRAMFILES(X86)'
  ];
  const env = {};
  for (const key of allowed) {
    if (typeof process.env[key] === 'string') env[key] = process.env[key];
  }
  env.ELECTRON_RUN_AS_NODE = '1';
  // The account bearer token is supplied only to the isolated engine process.
  // The API validates it against REPLIK's existing /users/me endpoint.
  env.AGENT_SHARED_TOKEN = accountToken;
  env.REPLIC_AUTO_PAIR = 'true';
  env.REPLIC_AUTH_MODE = 'shared-token-dev';
  env.REPLIC_BACKEND_URL = env.REPLIC_BACKEND_URL || 'https://api-i81g.onrender.com';
  return env;
}

function withTimeout(promise, timeoutMs, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      timer.unref?.();
    })
  ]).finally(() => clearTimeout(timer));
}

function normalizedError(error, fallback) {
  return error instanceof Error && error.message
    ? error.message
    : fallback;
}

async function waitForOrbitBackendReady(client) {
  const deadline = Date.now() + ENGINE_READY_TIMEOUT_MS;
  let latestStatus = null;
  let disconnectReason = '';
  const unsubscribe = client.onEvent((event) => {
    if (event?.name === 'BACKEND_CONNECTED') disconnectReason = '';
    if (event?.name === 'BACKEND_DISCONNECTED') {
      disconnectReason = String(event.data?.reason || '');
    }
  });

  try {
    while (Date.now() < deadline) {
      if (orbitStartupCancelled) throw new Error('راه‌اندازی ORBIT توسط کاربر لغو شد.');
      if (quitting || !mainWindow || mainWindow.isDestroyed()) {
        throw new Error('راه‌اندازی ORBIT به‌دلیل بسته‌شدن REPLIK لغو شد.');
      }
      if (orbitEngineClient !== client) {
        throw new Error('فرایند موتور ORBIT پیش از آماده‌شدن متوقف شد.');
      }

      latestStatus = await withTimeout(
        client.call('status'),
        ENGINE_STATUS_TIMEOUT_MS,
        'دریافت وضعیت موتور ORBIT ناموفق بود.'
      );

      if (latestStatus?.backend && latestStatus?.paired) {
        try {
          const backendState = await withTimeout(
            client.call('backend.status'),
            35_000,
            'تأیید نشست ORBIT از سرور بیش از حد طول کشید.'
          );
          if (backendState?.connected === true && backendState?.ready === true) {
            return latestStatus;
          }
        } catch (error) {
          if (orbitStartupCancelled || quitting) throw error;
          if (error?.code === 'UNAUTHORIZED') {
            throw new Error('نشست اتصال ORBIT منقضی یا رد شده است؛ دوباره وارد حساب REPLIK شوید.');
          }
        }
      }

      if (disconnectReason === 'agent token rejected') {
        throw new Error('سرور، نشست حساب REPLIK را نپذیرفت؛ از حساب خارج شوید و دوباره وارد شوید.');
      }
      if (disconnectReason === 'reconnect attempts exhausted') {
        throw new Error('ارتباط ORBIT با سرور برقرار نشد؛ اتصال اینترنت یا وضعیت سرویس را بررسی کنید.');
      }

      await new Promise((resolve) => setTimeout(resolve, ENGINE_READY_POLL_MS));
    }

    const detail = latestStatus?.backend
      ? 'ارتباط موتور برقرار شد، اما نشست حساب روی سرور تأیید نشد.'
      : 'موتور نتوانست به سرور ORBIT متصل شود.';
    throw new Error(detail + ' پس از ۹۰ ثانیه راه‌اندازی متوقف شد.');
  } finally {
    unsubscribe();
  }
}

async function startOrbitEngine() {
  if (quitting) throw new Error('REPLIK در حال بسته‌شدن است و نمی‌تواند ORBIT را روشن کند.');
  if (orbitEngineStopPromise) await orbitEngineStopPromise;
  if (quitting) throw new Error('REPLIK در حال بسته‌شدن است و نمی‌تواند ORBIT را روشن کند.');
  if (orbitEngineClient) return getOrbitStatus();
  if (orbitEngineLaunchPromise) return orbitEngineLaunchPromise;

  orbitStartupCancelled = false;
  const launch = (async () => {
    let client = null;
    try {
      const accountToken = await getAccountToken();
      if (orbitStartupCancelled || quitting) throw new Error('راه‌اندازی ORBIT لغو شد.');
      orbitAccountToken = accountToken;
      if (!isOrbitConfigured(accountToken)) {
        throw new Error('نشست حساب REPLIK معتبر نیست؛ دوباره وارد حساب خود شوید.');
      }

      const root = engineRoot();
      assertEngineBundle(root);

      const clientPath = path.join(root, 'dist', 'src', 'integration', 'ipc-client.js');
      const { EngineClient } = await import(pathToFileURL(clientPath).href);
      if (orbitStartupCancelled || quitting) throw new Error('راه‌اندازی ORBIT لغو شد.');

      client = EngineClient.launch({
        cwd: app.getPath('userData'),
        nodePath: process.execPath,
        env: createEngineEnvironment(accountToken)
      });
      orbitEngineClient = client;

      // Show connection progress immediately; do not report the engine as
      // ready until both the WebSocket and its authenticated backend session work.
      orbitOverlayActive = true;
      setOverlayStatus('connecting');
      createOrbitHudWindow();

      client.onEvent(sendOrbitEvent);
      client.onLog((line) => console.error('[ORBIT]', line));
      client.exited.then(() => {
        if (orbitEngineClient === client) {
          orbitEngineClient = null;
          orbitAccountToken = null;
          orbitOverlayActive = false;
          destroyOrbitHudWindow();
          destroyOrbitOverlayWindows();
          sendOrbitEvent({
            name: 'ENGINE_STOPPED',
            data: { reason: 'engine process exited' },
            at: Date.now(),
            seq: 0
          });
        }
      });

      const readyStatus = await waitForOrbitBackendReady(client);
      if (quitting || !mainWindow || mainWindow.isDestroyed()) {
        throw new Error('راه‌اندازی ORBIT به‌دلیل بسته‌شدن REPLIK لغو شد.');
      }
      if (orbitEngineClient !== client) {
        throw new Error('فرایند موتور ORBIT پیش از تکمیل راه‌اندازی متوقف شد.');
      }

      await activateOrbitOverlay(client);
      setOverlayStatus('ready');
      const status = await getOrbitStatus();
      sendOrbitEvent({
        name: 'ENGINE_READY',
        data: { engine: readyStatus },
        at: Date.now(),
        seq: 0
      });
      return status;
    } catch (error) {
      orbitOverlayActive = false;
      destroyOrbitOverlayWindows();
      if (orbitEngineClient === client) orbitEngineClient = null;
      orbitAccountToken = null;
      destroyOrbitHudWindow();
      if (client) {
        await withTimeout(
          client.close(),
          ENGINE_STOP_TIMEOUT_MS,
          'بستن فرایند ناموفق ORBIT بیش از حد طول کشید.'
        ).catch((closeError) => {
          console.error('[REPLIK] Failed to close an unsuccessful ORBIT launch:', closeError);
        });
      }
      throw error;
    }
  })();

  orbitEngineLaunchPromise = launch;
  try {
    return await launch;
  } finally {
    if (orbitEngineLaunchPromise === launch) orbitEngineLaunchPromise = null;
  }
}
async function getOrbitStatus() {
  const configured = isOrbitConfigured();
  const backendUrl = process.env.REPLIC_BACKEND_URL || 'https://api-i81g.onrender.com';

  if (!orbitEngineClient) {
    return {
      running: false,
      configured,
      backendUrl,
      engine: null,
      configurationMode: 'private-development'
    };
  }

  try {
    const engine = await withTimeout(
      orbitEngineClient.call('status'),
      ENGINE_STATUS_TIMEOUT_MS,
      'دریافت وضعیت ORBIT بیش از حد طول کشید.'
    );
    return {
      running: true,
      configured: true,
      backendUrl,
      engine,
      configurationMode: 'private-development'
    };
  } catch (error) {
    return {
      running: true,
      configured,
      backendUrl,
      engine: null,
      error: normalizedError(error, 'Engine status unavailable'),
      configurationMode: 'private-development'
    };
  }
}

async function stopOrbitEngine() {
  if (orbitEngineStopPromise) return orbitEngineStopPromise;
  if (orbitEngineLaunchPromise) orbitStartupCancelled = true;

  const stop = (async () => {
    // If Stop/Exit races with startup, wait for startup to settle so a child
    // process cannot appear after the UI has already reported that it stopped.
    if (orbitEngineLaunchPromise) {
      try { await orbitEngineLaunchPromise; } catch { /* startup reports its own error */ }
    }

    const client = orbitEngineClient;
    if (!client) {
      orbitOverlayActive = false;
      destroyOrbitHudWindow();
      destroyOrbitOverlayWindows();
      return getOrbitStatus();
    }

    orbitEngineClient = null;
    orbitAccountToken = null;
    await withTimeout(
      client.close(),
      ENGINE_STOP_TIMEOUT_MS,
      'توقف موتور ORBIT بیش از حد طول کشید.'
    );
    orbitOverlayActive = false;
    destroyOrbitHudWindow();
    destroyOrbitOverlayWindows();
    sendOrbitEvent({
      name: 'ENGINE_STOPPED',
      data: { reason: 'user stopped ORBIT' },
      at: Date.now(),
      seq: 0
    });
    return getOrbitStatus();
  })();

  orbitEngineStopPromise = stop;
  try {
    return await stop;
  } finally {
    if (orbitEngineStopPromise === stop) orbitEngineStopPromise = null;
  }
}

function requireOrbitClient() {
  if (!orbitEngineClient) throw new Error('ابتدا موتور ORBIT را از دکمه بالای صفحه روشن کنید.');
  return orbitEngineClient;
}

function registerOrbitIpc() {
  ipcMain.handle('replik:orbit-hud-stop', (event) => {
    const trusted = orbitHudWindow &&
      event.sender === orbitHudWindow.webContents &&
      (!event.senderFrame || event.senderFrame === event.sender.mainFrame) &&
      String(event.senderFrame?.url || event.sender.getURL()).startsWith('file://');
    if (!trusted) throw new Error('Untrusted ORBIT HUD renderer');
    return stopOrbitEngine();
  });
  ipcMain.handle('replik:orbit-status', (event) => {
    assertTrustedRenderer(event);
    return getOrbitStatus();
  });
  ipcMain.handle('replik:orbit-start', (event) => {
    assertTrustedRenderer(event);
    return startOrbitEngine();
  });
  ipcMain.handle('replik:orbit-stop', async (event) => {
    assertTrustedRenderer(event);
    return stopOrbitEngine();
  });
  ipcMain.handle('replik:orbit-chat', async (event, text) => {
    assertTrustedRenderer(event);
    if (typeof text !== 'string' || !text.trim() || text.length > 12000) throw new Error('متن پیام نامعتبر است.');
    return requireOrbitClient().call('chat.send', { text: text.trim() });
  });
  ipcMain.handle('replik:orbit-chat-cancel', (event) => {
    assertTrustedRenderer(event);
    return requireOrbitClient().call('chat.cancel');
  });
  ipcMain.handle('replik:orbit-monitors-list', (event) => {
    assertTrustedRenderer(event);
    return requireOrbitClient().call('monitors.list');
  });
  ipcMain.handle('replik:orbit-monitor-select', (event, index) => {
    assertTrustedRenderer(event);
    if (index !== null && (!Number.isInteger(index) || index < 0 || index > 15)) throw new Error('شناسه نمایشگر نامعتبر است.');
    return requireOrbitClient().call('monitors.select', { index });
  });
  ipcMain.handle('replik:orbit-live-start', (event) => {
    assertTrustedRenderer(event);
    return requireOrbitClient().call('live.start');
  });
  ipcMain.handle('replik:orbit-live-stop', (event) => {
    assertTrustedRenderer(event);
    return requireOrbitClient().call('live.stop');
  });
  ipcMain.handle('replik:orbit-live-mute', (event, muted) => {
    assertTrustedRenderer(event);
    if (typeof muted !== 'boolean') throw new Error('وضعیت میکروفون نامعتبر است.');
    return requireOrbitClient().call('live.mute', { muted });
  });
  ipcMain.handle('replik:orbit-live-silence', (event) => {
    assertTrustedRenderer(event);
    return requireOrbitClient().call('live.silence');
  });
  ipcMain.handle('replik:orbit-grant-screen', async (event, minutes) => {
    assertTrustedRenderer(event);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 30) throw new Error('مدت مجوز باید بین ۱ تا ۳۰ دقیقه باشد.');
    await confirmOrbitPermission(
      'اجازه مشاهده صفحه‌نمایش',
      'آیا به ORBIT اجازه می‌دهید تصویر صفحه را دریافت کند؟',
      'تصویر فقط هنگام درخواست تحلیل صفحه ثبت می‌شود و ممکن است برای پردازش درخواست شما به سرویس Gemini در Render ارسال شود. مدت مجوز: ' + minutes + ' دقیقه.'
    );
    return requireOrbitClient().call('permissions.grantScreen', { minutes });
  });
  ipcMain.handle('replik:orbit-grant-mouse', async (event, minutes) => {
    assertTrustedRenderer(event);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 30) throw new Error('مدت مجوز باید بین ۱ تا ۳۰ دقیقه باشد.');
    await confirmOrbitPermission(
      'اجازه کنترل ماوس',
      'آیا به ORBIT اجازه حرکت ماوس و اسکرول را می‌دهید؟',
      'کلیک، تایپ، فشردن کلیدها و بازکردن لینک همچنان برای هر اقدام به تأیید جداگانه نیاز دارند. مدت مجوز: ' + minutes + ' دقیقه.'
    );
    return requireOrbitClient().call('permissions.grantMouse', { minutes });
  });
  ipcMain.handle('replik:orbit-revoke-screen', (event) => {
    assertTrustedRenderer(event);
    return requireOrbitClient().call('permissions.revokeScreen');
  });
  ipcMain.handle('replik:orbit-revoke-mouse', (event) => {
    assertTrustedRenderer(event);
    return requireOrbitClient().call('permissions.revokeMouse');
  });
  ipcMain.handle('replik:orbit-revoke-all', (event) => {
    assertTrustedRenderer(event);
    return requireOrbitClient().call('permissions.revoke');
  });
  ipcMain.handle('replik:orbit-emergency-stop', (event) => {
    assertTrustedRenderer(event);
    return requireOrbitClient().call('panic');
  });
  ipcMain.handle('replik:orbit-capture-screen', (event) => {
    assertTrustedRenderer(event);
    return requireOrbitClient().call('screen.capture');
  });
}

function installSessionPermissions(appSession) {
  // The existing REPLIK voice feature can request microphone access.
  // Do not grant camera or unrelated permissions to remote content.
  appSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    let origin = '';
    try {
      origin = new URL(details?.requestingUrl || webContents.getURL()).origin;
    } catch {
      callback(false);
      return;
    }

    const audioOnlyMedia = permission === 'media' &&
      Array.isArray(details?.mediaTypes) &&
      details.mediaTypes.includes('audio') &&
      !details.mediaTypes.includes('video');

    callback(origin === APP_ORIGIN && audioOnlyMedia);
  });
}

function installApplicationMenu() {
  const template = [
    {
      label: 'REPLIK',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'Open REPLIK website',
          click: () => openExternalSafely(APP_ORIGIN + APP_PREFIX)
        },
        {
          label: 'GitHub repository',
          click: () => openExternalSafely('https://github.com/rjrbyjtj-creator/riplic')
        }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createMainWindow() {
  const appSession = session.fromPartition('persist:replik-session');

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 980,
    minHeight: 680,
    show: false,
    title: WINDOW_TITLE,
    autoHideMenuBar: true,
    backgroundColor: '#191919',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: true,
      session: appSession,
      preload: path.join(__dirname, 'preload.cjs')
    }
  });

  installSessionPermissions(appSession);
  mainWindow.setMenuBarVisibility(false);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafely(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isInternalAppUrl(url)) {
      event.preventDefault();
      openExternalSafely(url);
    }
  });

  mainWindow.webContents.on('will-redirect', (event, url) => {
    if (!isInternalAppUrl(url)) {
      event.preventDefault();
    }
  });

  mainWindow.webContents.on('page-title-updated', (event) => {
    event.preventDefault();
    mainWindow?.setTitle(WINDOW_TITLE);
  });

  // The original workspace keeps its own in-page HUD for browsers. In the
  // desktop app the same prepared HUD is rendered by the native topmost
  // window, so hide only the duplicate in-page HUD and pointer.
  mainWindow.webContents.on('did-finish-load', () => {
    const current = mainWindow;
    if (!current || current.isDestroyed() || !isTrustedWorkspaceUrl(current.webContents.getURL())) return;
    void current.webContents.insertCSS('#skydiveHud, #skydivePointer { display: none !important; }')
      .catch((error) => console.error('[REPLIK] Could not hide embedded Orbit HUD:', error));
  });

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  mainWindow.webContents.on('render-process-gone', () => {
    void stopOrbitEngine().catch((error) => console.error('[REPLIK] ORBIT shutdown after renderer crash failed:', error));
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    // The HUD and transparent overlays are independent windows. Stop the
    // engine explicitly so they cannot keep Electron alive after workspace exit.
    void stopOrbitEngine().catch((error) => {
      console.error('[REPLIK] ORBIT shutdown after the main window closed failed:', error);
    });
  });

  mainWindow.loadURL(LOGIN_URL).catch((error) => {
    console.error('[REPLIK] Could not load the sign-in page:', error);
  });
}

app.setAppUserModelId('com.replik.desktop');
app.setName(WINDOW_TITLE);

app.whenReady().then(() => {
  registerOrbitIpc();
  installApplicationMenu();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
  screen.on('display-added', scheduleOrbitOverlayRefresh);
  screen.on('display-removed', scheduleOrbitOverlayRefresh);
  screen.on('display-metrics-changed', () => {
    scheduleOrbitOverlayRefresh();
    positionOrbitHudWindow();
  });
});

app.on('before-quit', (event) => {
  if ((orbitEngineClient || orbitEngineLaunchPromise || orbitEngineStopPromise) && !quitting) {
    event.preventDefault();
    quitting = true;
    stopOrbitEngine()
      .catch((error) => console.error('[REPLIK] ORBIT shutdown failed:', error))
      .finally(() => app.quit());
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
