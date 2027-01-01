# REPLIK Desktop for Windows

A standalone Electron desktop client for REPLIK. It displays the existing hosted REPLIK workspace inside a secure Windows application; the workspace UI is not copied, redesigned, or rebuilt in this repository.

## Exact workspace displayed by the Windows app

After successful sign-in, the existing authentication page redirects to this exact hosted page:

`https://rjrbyjtj-creator.github.io/Madar-F/ai/codex_workspace_settings%20(2).html`

The Windows client loads the same HTML, CSS, JavaScript, assets, and backend integrations served by the website. This repository does not modify or bundle that page. Website-side UI updates therefore appear in the desktop client when it loads the hosted page.

## User flow

1. Launch **REPLIK**.
2. Sign in or create an account using the existing REPLIK authentication service.
3. The existing authentication page stores the server-issued token and redirects to the exact workspace URL above. ORBIT reuses that signed-in account session; no separate six-digit device-pairing step is shown.

The website and workspace are loaded from their existing hosted URLs. This repository does not copy, fork, or modify those pages.

## Run locally

Requires Node.js 22+.

```powershell
npm install
npm start
```

## Build the Windows installer

```powershell
npm install
npm run dist:win
```

The NSIS installer is written to `dist/REPLIK-Setup-0.2.6-x64.exe`.

## ORBIT desktop engine

The Windows build also packages the headless engine from `rjrbyjtj-creator/API/desktop-engine`. The top-bar Orbit control starts and stops that engine as a child process over its private stdio IPC bridge. Gemini chat and Live sessions use the existing Render API; screen capture and desktop input stay local to Windows.

When ORBIT starts, REPLIK opens the already-prepared Orbit HUD as its own native, always-on-top Windows window, independent of the main REPLIK workspace. The duplicate in-page HUD is hidden inside the desktop shell, so the floating control is shown once and remains visible over other applications. A separate full-display transparent and click-through layer shows the live desktop pointer target and drag path. Both native layers are excluded from Gemini screenshots. Pointer events contain coordinates and action names only; they do not include typed text or window contents.

The current Render `/agent` connection still requires `AGENT_SHARED_TOKEN` in the Windows user's environment. The app does not bundle, store, or send this shared secret to the website renderer. This compatibility mode is for private development only and is **not safe for public distribution**. Production per-device enrollment and revocable device credentials are still required before a public release. If the variable is absent, Orbit reports a configuration error instead of pretending the engine is running.

Screen viewing and mouse movement/scrolling are separate, time-limited permissions (maximum 30 minutes). Clicks, typing, key presses, and opening URLs continue to require local confirmation in the Windows engine. The renderer cannot approve its own actions. Closing REPLIK stops the child engine and revokes its grants.

## GitHub Releases

Every push to `main` builds the Windows x64 installer and publishes it as an asset in a versioned GitHub Release. The release tag and installer filename use the version from `package.json`. The Actions workflow also stores a downloadable build artifact.

## Security and session behavior

- Electron runs the remote website with Node integration disabled, context isolation enabled, and Chromium sandboxing enabled.
- The app only permits top-level navigation within the REPLIK GitHub Pages site. External links are opened in the user's default browser.
- Authentication is performed by the existing REPLIK auth page and its backend. The desktop app does not collect, log, or proxy passwords or authentication tokens.
- A dedicated persistent Electron session keeps the site's own sign-in session between launches. Use the website's logout action to sign out.
- Microphone permission is limited to the REPLIK site and audio-only requests.

## Important

The app is a secure desktop wrapper around the existing hosted REPLIK workspace. It does not make unsupported backend features work by itself; those remain dependent on the existing website and its services.

## ORBIT startup in v0.2.6

ORBIT now waits for the signed-in REPLIK account session to be accepted by the backend before reporting startup as complete. The desktop HUD shows connection progress during startup, and Stop cancels an in-progress connection attempt. The six-digit enrollment exchange remains an internal compatibility mechanism and is not shown to the user.


## ORBIT Windows helper diagnostics in v0.2.6

The Windows installer build smoke-tests the staged PowerShell helper before packaging. If the helper exits on a local machine, the engine reports its exit code and recent PowerShell diagnostic output instead of the generic exit message.
