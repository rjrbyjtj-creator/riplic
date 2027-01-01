import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const repositoryRoot = process.cwd();
const engineRoot = path.resolve(process.argv[2] || 'vendor/desktop-engine');
const requiredShellFiles = [
  'overlay.html',
  'overlay.css',
  'overlay.js',
  'overlay-preload.cjs'
];
const missingShell = [];
for (const relative of requiredShellFiles) {
  try { await access(path.join(repositoryRoot, relative)); }
  catch { missingShell.push(relative); }
}
if (missingShell.length) {
  console.error('ORBIT desktop overlay is incomplete:');
  for (const file of missingShell) console.error(` - ${file}`);
  process.exitCode = 1;
}

const requiredHudFiles = ['orbit-hud.html', 'orbit-hud.css', 'orbit-hud.js', 'orbit-hud-preload.cjs'];
const missingHud = [];
for (const relative of requiredHudFiles) {
  try { await access(path.join(repositoryRoot, relative)); }
  catch { missingHud.push(relative); }
}
if (missingHud.length) {
  console.error('Native ORBIT HUD is incomplete:');
  for (const file of missingHud) console.error(` - ${file}`);
  process.exitCode = 1;
}

const requiredEngineFiles = [
  'dist/src/ipc-main.js',
  'dist/src/integration/ipc-client.js',
  'native/windows/replic-helper.ps1',
  'node_modules/ws/package.json',
  'package.json'
];

const missing = [];
for (const relative of requiredEngineFiles) {
  try {
    await access(path.join(engineRoot, relative));
  } catch {
    missing.push(relative);
  }
}

if (missing.length) {
  console.error('ORBIT engine bundle is incomplete:');
  for (const file of missing) console.error(` - ${file}`);
  process.exitCode = 1;
} else {
  const metadata = JSON.parse(await readFile(path.join(engineRoot, 'package.json'), 'utf8'));
  const wsMetadata = JSON.parse(await readFile(path.join(engineRoot, 'node_modules/ws/package.json'), 'utf8'));
  const ipcClient = await readFile(path.join(engineRoot, 'dist/src/integration/ipc-client.js'), 'utf8');

  if (!metadata.dependencies?.ws) {
    throw new Error('The staged ORBIT engine package does not declare ws as a runtime dependency.');
  }
  if (!wsMetadata.version) {
    throw new Error('The staged ws runtime dependency has no version.');
  }
  if (!ipcClient.includes('../ipc-main.js')) {
    throw new Error('EngineClient does not reference the expected IPC entry point.');
  }

  console.log(
    `ORBIT bundle OK: engine ${metadata.version}; IPC entry point, Windows helper, and ws ${wsMetadata.version} are present.`
  );
}

// The hosted workspace calls REPLIKDesktop, while the newer native bridge also
// exposes REPLIKNative. Verify that the compatibility API remains connected.
const preload = await readFile(path.join(repositoryRoot, 'preload.cjs'), 'utf8');
const overlayPreload = await readFile(path.join(repositoryRoot, 'overlay-preload.cjs'), 'utf8');
const main = await readFile(path.join(repositoryRoot, 'main.cjs'), 'utf8');
const packageJson = JSON.parse(await readFile(path.join(repositoryRoot, 'package.json'), 'utf8'));
const bridgeChannels = {
  getOrbitStatus: 'replik:orbit-status',
  startOrbit: 'replik:orbit-start',
  stopOrbit: 'replik:orbit-stop',
  sendChat: 'replik:orbit-chat',
  cancelChat: 'replik:orbit-chat-cancel',
  listMonitors: 'replik:orbit-monitors-list',
  selectMonitor: 'replik:orbit-monitor-select',
  startLive: 'replik:orbit-live-start',
  stopLive: 'replik:orbit-live-stop',
  setLiveMuted: 'replik:orbit-live-mute',
  silenceLiveOutput: 'replik:orbit-live-silence',
  grantScreen: 'replik:orbit-grant-screen',
  grantMouse: 'replik:orbit-grant-mouse',
  revokeScreen: 'replik:orbit-revoke-screen',
  revokeMouse: 'replik:orbit-revoke-mouse',
  revokeAllPermissions: 'replik:orbit-revoke-all',
  emergencyStop: 'replik:orbit-emergency-stop',
  captureScreen: 'replik:orbit-capture-screen'
};

const missingBridge = Object.entries(bridgeChannels).filter(([method, channel]) =>
  !preload.includes(`${method}:`) ||
  !preload.includes(channel) ||
  !main.includes(`ipcMain.handle('${channel}'`)
);

if (!preload.includes("exposeInMainWorld('REPLIKDesktop', api)") ||
    !preload.includes("exposeInMainWorld('REPLIKNative', api)")) {
  throw new Error('The preload script must expose both REPLIKDesktop and REPLIKNative.');
}

const overlayChecks = [
  [`createOrbitHudWindow()`, 'standalone native ORBIT HUD window'],
  [`path.join(__dirname, 'orbit-hud-preload.cjs')`, 'isolated HUD preload'],
  [`replik:orbit-hud-stop`, 'native HUD stop action'],
  [`setContentProtection(true)`, 'screen-capture protection'],
  [`setAlwaysOnTop(true, 'screen-saver')`, 'always-on-top desktop overlay'],
  [`setIgnoreMouseEvents(true, { forward: true })`, 'click-through overlay'],
  ['DESKTOP_POINTER', 'engine pointer-event routing'],
  ['replik:orbit-overlay-event', 'isolated overlay event bridge']
];
const missingOverlayChecks = overlayChecks.filter(([needle]) => !main.includes(needle) &&
  !preload.includes(needle)
);
if (missingOverlayChecks.length) {
  console.error('ORBIT native overlay wiring is incomplete:');
  for (const [, label] of missingOverlayChecks) console.error(` - ${label}`);
  process.exitCode = 1;
} else {
  console.log('Native overlay OK: always-on-top, click-through, capture-protected, and connected to engine pointer events.');
}

if (!overlayPreload.includes("exposeInMainWorld('REPLIKOverlay'") ||
    !overlayPreload.includes("'replik:orbit-overlay-event'") ||
    !main.includes("preload: path.join(__dirname, 'overlay-preload.cjs')")) {
  throw new Error('The native overlay must use its isolated event-only preload bridge.');
}

for (const file of [
  'overlay-preload.cjs', 'overlay.html', 'overlay.css', 'overlay.js',
  'orbit-hud-preload.cjs', 'orbit-hud.html', 'orbit-hud.css', 'orbit-hud.js'
]) {
  if (!packageJson.build?.files?.includes(file)) {
    throw new Error(`The packaged app is missing overlay asset: ${file}`);
  }
}

const hudScript = await readFile(path.join(repositoryRoot, 'orbit-hud.js'), 'utf8');
const hudPreload = await readFile(path.join(repositoryRoot, 'orbit-hud-preload.cjs'), 'utf8');
if (!hudScript.includes('skydiveStopBtn') ||
    !hudScript.includes('REPLIKOrbitHud') ||
    !hudPreload.includes("replik:orbit-hud-event") ||
    !hudPreload.includes("replik:orbit-hud-stop") ||
    !main.includes("ipcMain.handle('replik:orbit-hud-stop'") ||
    !main.includes('event.sender === orbitHudWindow.webContents') ||
    !main.includes("startsWith('file://')")) {
  throw new Error('The native Orbit HUD controls are not connected through a sender-scoped, isolated main-process bridge.');
}

if (!main.includes("sendOrbitHudEvent({ type: 'status', state: orbitOverlayStatus })")) {
  throw new Error('The native Orbit HUD must receive the latest engine status after its page loads.');
}

if (!main.includes("mainWindow.on('closed'") ||
    !main.includes('ORBIT shutdown after the main window closed')) {
  throw new Error('Closing the REPLIK workspace must stop the engine and dispose native desktop windows.');
}

if (!main.includes("insertCSS('#skydiveHud, #skydivePointer { display: none !important; }')")) {
  throw new Error('The desktop workspace must hide its duplicate embedded HUD while the native HUD is active.');
}

if (!main.includes('screen.screenToDipPoint')) {
  throw new Error('The overlay must map physical engine coordinates through Electron DPI conversion.');
}

if (missingBridge.length) {
  console.error('Hosted workspace bridge is incomplete:');
  for (const [method, channel] of missingBridge) console.error(` - ${method} -> ${channel}`);
  process.exitCode = 1;
} else {
  console.log(`Workspace bridge OK: ${Object.keys(bridgeChannels).length} native methods are mapped.`);
}

const startupChecks = [
  [main.includes('waitForOrbitBackendReady(client)'), 'startup waits for authenticated backend readiness'],
  [main.includes('latestStatus?.backend === true && latestStatus?.paired === true'), 'startup verifies both account-authenticated connection and accepted engine session'],
  [main.includes('ENGINE_READY_TIMEOUT_MS'), 'startup has a bounded connection timeout'],
  [main.includes('orbitStartupCancelled = true'), 'Stop can cancel an in-progress startup'],
  [main.includes("sessionStorage.getItem('replik_token')"), 'session-only REPLIK login is supported'],
  [main.includes("env.AGENT_SHARED_TOKEN = accountToken"), 'account token is passed only to the engine process'],
  [main.includes("env.REPLIC_AUTO_PAIR = 'true'"), 'legacy engine enrollment is automatic and hidden']
];
const missingStartupChecks = startupChecks.filter(([ok]) => !ok);
if (missingStartupChecks.length) {
  console.error('ORBIT startup wiring is incomplete:');
  for (const [, label] of missingStartupChecks) console.error(` - ${label}`);
  process.exitCode = 1;
} else {
  console.log('ORBIT startup OK: authenticated session, readiness verification, cancellation, and bounded timeout.');
}
