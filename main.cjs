'use strict';

const { app, BrowserWindow, Menu, shell, session, ipcMain, dialog } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const APP_ORIGIN = 'https://rjrbyjtj-creator.github.io';
const APP_PREFIX = '/Madar-F/';
const LOGIN_URL = APP_ORIGIN + APP_PREFIX + 'auth.html#login';
const WINDOW_TITLE = 'REPLIK';

let mainWindow = null;
let orbitEngineClient = null;
let orbitEngineLaunchPromise = null;
let quitting = false;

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

function sendOrbitEvent(event) {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('replik:orbit-event', event);
  }
}

function engineRoot() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'vendor', 'desktop-engine')
    : path.join(__dirname, 'vendor', 'desktop-engine');
}

async function startOrbitEngine() {
  if (orbitEngineClient) return getOrbitStatus();
  if (orbitEngineLaunchPromise) return orbitEngineLaunchPromise;
  orbitEngineLaunchPromise = (async () => {
    const sharedToken = process.env.AGENT_SHARED_TOKEN?.trim();
    if (!sharedToken || sharedToken.startsWith('PASTE_')) {
      throw new Error('اتصال موتور دسکتاپ هنوز پیکربندی نشده است. AGENT_SHARED_TOKEN فقط برای توسعه خصوصی لازم است؛ کلید در برنامه یا سایت ذخیره نمی‌شود.');
    }

    const root = engineRoot();
    const clientPath = path.join(root, 'dist', 'src', 'integration', 'ipc-client.js');
    const fs = require('node:fs');
    if (!fs.existsSync(clientPath) || !fs.existsSync(path.join(root, 'native', 'windows', 'replic-helper.ps1'))) {
      throw new Error('فایل‌های موتور ORBIT در بسته ویندوز پیدا نشدند. نسخه دسکتاپ باید همراه موتور API ساخته شود.');
    }

    const { EngineClient } = await import(pathToFileURL(clientPath).href);
    const client = EngineClient.launch({
      cwd: app.getPath('userData'),
      nodePath: process.execPath,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        REPLIC_AUTH_MODE: 'shared-token-dev',
        REPLIC_BACKEND_URL: process.env.REPLIC_BACKEND_URL || 'https://api-i81g.onrender.com'
      }
    });
    orbitEngineClient = client;
    client.onEvent(sendOrbitEvent);
    client.onLog((line) => console.error('[ORBIT]', line));
    client.exited.then(() => {
      if (orbitEngineClient === client) {
        orbitEngineClient = null;
        sendOrbitEvent({ name: 'ENGINE_STOPPED', data: { reason: 'engine process exited' }, at: Date.now(), seq: 0 });
      }
    });

    try {
      await client.call('status');
      return await getOrbitStatus();
    } catch (error) {
      await client.close().catch(() => {});
      if (orbitEngineClient === client) orbitEngineClient = null;
      throw error;
    }
  })();
  try {
    return await orbitEngineLaunchPromise;
  } finally {
    orbitEngineLaunchPromise = null;
  }
}

async function getOrbitStatus() {
  const configured = Boolean(process.env.AGENT_SHARED_TOKEN?.trim());
  if (!orbitEngineClient) {
    return {
      running: false,
      configured,
      backendUrl: process.env.REPLIC_BACKEND_URL || 'https://api-i81g.onrender.com',
      engine: null
    };
  }
  try {
    return {
      running: true,
      configured: true,
      backendUrl: process.env.REPLIC_BACKEND_URL || 'https://api-i81g.onrender.com',
      engine: await orbitEngineClient.call('status')
    };
  } catch (error) {
    return {
      running: true,
      configured: true,
      backendUrl: process.env.REPLIC_BACKEND_URL || 'https://api-i81g.onrender.com',
      engine: null,
      error: error instanceof Error ? error.message : 'Engine status unavailable'
    };
  }
}

async function stopOrbitEngine() {
  const client = orbitEngineClient;
  if (!client) return getOrbitStatus();
  orbitEngineClient = null;
  await client.close();
  sendOrbitEvent({ name: 'ENGINE_STOPPED', data: { reason: 'user stopped ORBIT' }, at: Date.now(), seq: 0 });
  return getOrbitStatus();
}

function requireOrbitClient() {
  if (!orbitEngineClient) throw new Error('ابتدا موتور ORBIT را از دکمه بالای صفحه روشن کنید.');
  return orbitEngineClient;
}

function registerOrbitIpc() {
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
  ipcMain.handle('replik:orbit-pair', (event, code) => {
    assertTrustedRenderer(event);
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw new Error('کد جفت‌سازی باید ۶ رقم باشد.');
    return requireOrbitClient().call('pair', { code });
  });
  ipcMain.handle('replik:orbit-pairing-request', (event) => {
    assertTrustedRenderer(event);
    return requireOrbitClient().call('pairing.request');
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
});

app.on('before-quit', (event) => {
  if (orbitEngineClient && !quitting) {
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
