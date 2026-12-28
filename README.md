# REPLIK Desktop for Windows

A standalone Electron desktop client for REPLIK. It displays the existing hosted REPLIK workspace inside a secure Windows application; the workspace UI is not copied, redesigned, or rebuilt in this repository.

## Exact workspace displayed by the Windows app

After successful sign-in, the existing authentication page redirects to this exact hosted page:

`https://rjrbyjtj-creator.github.io/Madar-F/ai/codex_workspace_settings%20(2).html`

The Windows client loads the same HTML, CSS, JavaScript, assets, and backend integrations served by the website. This repository does not modify or bundle that page. Website-side UI updates therefore appear in the desktop client when it loads the hosted page.

## User flow

1. Launch **REPLIK**.
2. Sign in or create an account using the existing REPLIK authentication service.
3. The existing authentication page stores the server-issued token and redirects to the exact workspace URL above.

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

The NSIS installer is written to `dist/REPLIK-Setup-0.1.1-x64.exe`.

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
