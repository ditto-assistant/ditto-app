# Electron Desktop QA Checklist

Issue: https://github.com/ditto-assistant/ditto-app/issues/1482

Use this checklist for the first internal unsigned Electron build. Do not paste
passwords, tokens, session cookies, or customer data into the evidence fields.

## Build Under Test

| Field            | Value |
| ---------------- | ----- |
| Date             |       |
| Tester           |       |
| Git commit       |       |
| Desktop version  |       |
| Wrapped URL      |       |
| OS and version   |       |
| CPU architecture |       |
| Artifact type    |       |

## Artifact Evidence

| Field                    | Value |
| ------------------------ | ----- |
| GitHub Actions run URL   |       |
| macOS artifact name      |       |
| Windows artifact name    |       |
| Linux artifact name      |       |
| Local smoke output       |       |
| Hosted smoke output      |       |
| Simulator smoke output   |       |
| Metrics output           |       |
| Metrics job summary      |       |
| Artifact manifest text   |       |
| Artifact manifest JSON   |       |
| Manifest schema version  |       |
| Manifest git SHA         |       |
| Manifest dirty state     |       |
| Manifest release channel |       |
| Manifest wrapped URL     |       |
| Manifest package version |       |
| Manifest Node version    |       |
| Manifest Bun version     |       |
| Manifest Electron stack  |       |
| Actions job summary      |       |

## Preflight

- [ ] Run the shared web build: `bun run build`
- [ ] Run the Capacitor build/sync path: `bun run cap:build`
- [ ] Install the unsigned desktop artifact on a clean or disposable user
      profile.
- [ ] Run the local packaged smoke:
      `DITTO_DESKTOP_EXECUTABLE=<path-to-Ditto> node scripts/tests/desktop-smoke.mjs`
- [ ] Run the temporary install smoke for the current platform:
      `bun run test:desktop-install-smoke`
- [ ] Run the hosted smoke:
      `DITTO_DESKTOP_SMOKE_MODE=hosted DITTO_DESKTOP_EXECUTABLE=<path-to-Ditto> node scripts/tests/desktop-smoke.mjs`
- [ ] Run the simulator desktop smoke: `bun run test:desktop-simulator-smoke`;
      confirm it reports seeded data-path and sign-out-state checks as passing.
- [ ] Confirm no PWA service worker update prompt appears in the desktop app.
- [ ] Confirm the app starts with the Ditto icon and the app name is `Ditto`.
- [ ] Record any unsigned-build OS trust prompt. On macOS, prefer Finder's Open
      context-menu action; remove quarantine only from a copied disposable
      `Ditto.app` when needed for internal QA.

## Auth Providers

Record the provider, the observed flow, and whether the app returns to an
authenticated Ditto session.

| Provider  | Expected result               | Result | Notes |
| --------- | ----------------------------- | ------ | ----- |
| Google    | Signs in and returns to Ditto |        |       |
| GitHub    | Signs in and returns to Ditto |        |       |
| Apple     | Signs in and returns to Ditto |        |       |
| Twitter/X | Signs in and returns to Ditto |        |       |

## Core App Flow

- [ ] Send a plain text chat message.
- [ ] Receive streaming assistant output without freezing the window.
- [ ] Start a new chat with `Cmd/Ctrl+N`.
- [ ] Open Settings with `Cmd/Ctrl+,`.
- [ ] Open a file or file preview from the app.
- [ ] Upload a small file and confirm it is available in chat context.
- [ ] Generate or open an artifact preview.
- [ ] Open a normal external link and confirm it opens in the system browser.
- [ ] Open Stripe checkout or portal from Settings and confirm it opens in the
      system browser.
- [ ] Sign out and confirm the signed-out state survives app restart.

## Desktop Shell Checks

- [ ] Quit and relaunch; the authenticated session is preserved.
- [ ] Resize or move the window, quit, and relaunch; size and position are
      restored.
- [ ] Reload and DevTools menu items are absent in the packaged app.
- [ ] Copy, paste, select all, zoom, and fullscreen menu roles work.
- [ ] App logs are written under the platform app logs directory without
      secrets.

## Install And Removal

| Platform | Install result | Launch result | Removal result | Notes |
| -------- | -------------- | ------------- | -------------- | ----- |
| macOS    |                |               |                |       |
| Windows  |                |               |                |       |
| Linux    |                |               |                |       |

## Issues Found

| Severity | Area | Steps to reproduce | Expected | Actual | Link |
| -------- | ---- | ------------------ | -------- | ------ | ---- |
|          |      |                    |          |        |      |
