'use strict';

const { app, BrowserWindow, Menu, shell, session } = require('electron');
const path = require('node:path');

const APP_ORIGIN = 'https://rjrbyjtj-creator.github.io';
const APP_PREFIX = '/Madar-F/';
const LOGIN_URL = APP_ORIGIN + APP_PREFIX + 'auth.html#login';
const WINDOW_TITLE = 'REPLIK';

let mainWindow = null;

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

function installSessionPermissions() {
  const appSession = session.defaultSession;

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
      partition: 'persist:replik-session'
    }
  });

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
  installSessionPermissions();
  installApplicationMenu();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Keep new renderer windows under the same navigation policy.
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', (event, url) => {
    if (!isInternalAppUrl(url)) {
      event.preventDefault();
      openExternalSafely(url);
    }
  });

  contents.setWindowOpenHandler(({ url }) => {
    openExternalSafely(url);
    return { action: 'deny' };
  });
});
