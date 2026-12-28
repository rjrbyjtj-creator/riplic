# REPLIK Desktop for Windows

A standalone Electron desktop client for REPLIK. It opens the existing REPLIK authentication page first and, after successful sign-in, the authentication page redirects into the existing Codex workspace.

## User flow

1. Launch **REPLIK**.
2. Sign in or create an account using the existing REPLIK authentication service.
3. The existing auth page stores the real server-issued token and redirects to the workspace:
   `https://rjrbyjtj-creator.github.io/Madar-F/ai/codex_workspace_settings%20(2).html`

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

The NSIS installer is written to `dist/REPLIK-Setup-0.1.0-x64.exe`.

## GitHub Releases

Every push to `main` builds the Windows x64 installer and publishes it as an asset in a versioned GitHub Release. The Actions workflow also stores a downloadable build artifact.

## Security and session behavior

- Electron runs the remote website with Node integration disabled, context isolation enabled, and Chromium sandboxing enabled.
- The app only permits top-level navigation within the REPLIK GitHub Pages site. External links are opened in the user's default browser.
- Authentication is performed by the existing REPLIK auth page and its backend. The desktop app does not collect, log, or proxy passwords or authentication tokens.
- A dedicated persistent Electron session keeps the site's own sign-in session between launches. Use the website's logout action to sign out.
- Microphone permission is limited to the REPLIK site and audio-only requests.

## Important

The app is a secure desktop wrapper around the existing hosted REPLIK workspace. It does not make unsupported backend features work by itself; those remain dependent on the existing website and its services.
