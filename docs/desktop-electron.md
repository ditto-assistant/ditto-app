# Electron Desktop App

Issue: https://github.com/ditto-assistant/ditto-app/issues/1482

## MVP Shape

The first Electron MVP wraps the hosted Ditto web app instead of packaging a
separate renderer bundle. Production packages load:

```text
https://assistant.heyditto.ai
```

Local development still points Electron at the Vite dev server so renderer
changes can be tested before they ship to the hosted app.

## Commands

```bash
bun install
bun run build
bun run cap:build
bun run desktop:dev
bun run desktop:install-electron
bun run desktop:build
bun run desktop:typecheck
bun run test:desktop-dev-smoke
bun run test:desktop-install-smoke
bun run test:desktop-security
bun run test:desktop-release
bun run test:desktop-smoke
bun run test:desktop-simulator-smoke
bun run desktop:pack
bun run desktop:dist
bun run desktop:metrics
bun run desktop:metrics-summary
bun run desktop:artifact-manifest
```

Desktop packaging uses dedicated assets in `public/icons/desktop/`. Regenerate
them from the existing square Ditto icon with:

```bash
bun run generate:desktop-icons
```

`desktop:dev` uses `http://localhost:3000` by default. It starts Vite if that
URL is not already serving. Override the wrapped URL with:

```bash
DITTO_DESKTOP_URL=https://assistant.heyditto.ai bun run desktop:dev
```

For noninteractive dev-launch checks, pass electron-vite options through
`DITTO_DESKTOP_DEV_ARGS`. The dev smoke test uses this to enable remote
debugging and verify that `desktop:dev` opens the configured local page:

```bash
bun run test:desktop-dev-smoke
```

The same `DITTO_DESKTOP_URL` value is embedded into `dist-electron/main/main.js`
when `desktop:build`, `desktop:pack`, or `desktop:dist` runs. A runtime
`DITTO_DESKTOP_URL` still takes precedence, which lets smoke tests point a
packaged app at a local test page without rebuilding it.
Desktop URL overrides are accepted only for trusted Ditto HTTPS hosts or
loopback HTTP origins used by local development and smoke tests.
If no explicit URL is provided for a packaged build, set
`DITTO_DESKTOP_RELEASE_CHANNEL` (or the shorter `DITTO_DESKTOP_CHANNEL`) to
`production`, `staging`, or `dev`; these map to `assistant.heyditto.ai`,
`staging-app.heyditto.ai`, and `ditto-app-dev.web.app` respectively.

`test:desktop-smoke` launches the built Electron shell against a local test page
and verifies the preload bridge, renderer Node isolation, allowlisted external
handoff, blocked external navigation, persisted window bounds, deterministic
OAuth popup creation/navigation for Google, GitHub, Apple, and Twitter/X, and
audio-only media permission handling for live mode with fake devices, trusted
clipboard writes, and redacted desktop log output in an isolated temporary app
data directory. The
smoke harness sets
`DITTO_DESKTOP_EXTERNAL_OPEN_LOG_PATH` so successful allowlisted opens are
recorded instead of launching a real browser during CI; normal app launches
still use Electron's `shell.openExternal`. The dev, local, hosted, simulator,
and packaged smoke harnesses also have a process watchdog so hung Electron,
Playwright, or simulator runs fail with a clear timeout; set
`DITTO_DESKTOP_SMOKE_TIMEOUT_MS` to override the default 180000 ms bound. To
smoke a generated macOS app directly:

```bash
DITTO_DESKTOP_EXECUTABLE=release/desktop/mac-arm64/Ditto.app/Contents/MacOS/Ditto node scripts/tests/desktop-smoke.mjs
```

To run the same launch and isolation checks against the real hosted app without
credentials:

```bash
DITTO_DESKTOP_SMOKE_MODE=hosted \
  DITTO_DESKTOP_EXECUTABLE=release/desktop/mac-arm64/Ditto.app/Contents/MacOS/Ditto \
  node scripts/tests/desktop-smoke.mjs
```

The hosted smoke proves the packaged shell can load `https://assistant.heyditto.ai`
and keeps the renderer isolated. It does not replace authenticated QA for login,
chat, file upload, artifact preview, or sign-out.
Use `DITTO_DESKTOP_SMOKE_URL` to point the same check at staging or another
wrapped app URL.

The desktop shell installs a native context menu for selected text and editable
fields so copy, cut, paste, delete, and select-all use Electron's standard edit
roles instead of relying on browser-default context menus.

`test:desktop-simulator-smoke` starts the simulator, launches Electron against
that mocked authenticated app, and verifies the desktop bridge and body class
inside the real Ditto renderer. It also calls an in-renderer simulator probe
that reads seeded conversation and artifact data through the mocked
`fetchDittoAPI` layer, including the Google Drive Access Rollout Memo artifact.
The same probe signs out through the simulator auth provider after the
authenticated checks and reports the resulting signed-out state to the smoke
harness.
This does not replace hosted Firebase provider QA or the manual chat/artifact
checks, but it gives CI a deterministic real-app desktop load and mocked
authenticated data-path check instead of only the tiny local smoke page.

`test:desktop-security` is the repo-local Electron security audit. It checks
the source and built main/preload output for the agreed locked-down settings,
navigation guards, permission denial, narrow preload bridge, generated bundle
syntax, and correct Electron externalization. The packaged shell also injects a scoped
`Content-Security-Policy` for wrapped Ditto app documents when the hosted app
does not already send one; Firebase auth widget routes and OAuth provider pages
are left untouched so Firebase popup auth can complete. The CSP keeps scripts
scoped to Ditto, Plausible, and the Google loader hosts Firebase Auth uses for
popup sign-in. On app sign-out, the desktop shell also clears cached OAuth
provider session data for the provider origins only, so the next Google, GitHub,
Apple, or X sign-in can choose the intended account without wiping Ditto app
storage.

`test:desktop-release` is a static release-readiness audit for the desktop
artifact workflow and manual QA checklist. It guards the unsigned
macOS/Windows/Linux artifact matrix, packaged and hosted smoke steps, artifact
upload retention, required authenticated QA coverage, and the web/mobile build
checks that protect the shared renderer and Capacitor packaging paths.

`desktop:metrics` runs the packaged desktop app for the current platform through
the smoke harness and writes `release/desktop/metrics.json`. Run it after
`desktop:pack` or `desktop:dist`. The desktop artifact workflow also appends a
compact metrics table to the GitHub Actions job summary so reviewers can inspect
app size, cold start, process count, and RSS without downloading artifacts.
Run `bun run desktop:metrics-summary` to print the same table locally.

`desktop:artifact-manifest` writes both
`release/desktop/artifact-manifest.json` and
`release/desktop/artifact-manifest.txt`. The JSON file records runner metadata,
manifest schema version, the wrapped URL, git SHA, dirty-worktree state,
build-tool versions, top-level distributable artifact and evidence file paths,
sizes, and SHA-256 checksums; the text file is the compact review/checklist
version of the same evidence.
Local runs fall back to the current git SHA, local OS, current Node/Bun
versions, package metadata, and hosted wrapper URL when GitHub Actions metadata
is unavailable. Unpacked app internals are intentionally omitted from the
manifest summary so the GitHub Actions job summary stays reviewable.
`DITTO_DESKTOP_URL` is treated as a build/runtime launch override and is
intentionally not used for manifest metadata; set `DITTO_DESKTOP_WRAPPED_URL` if
you need the manifest to record an explicit hosted app URL.

`test:desktop-install-smoke` is the platform install check. On macOS it mounts
the current-architecture DMG, copies `Ditto.app` into a temporary install
directory, launches that copied app through the packaged smoke harness, verifies
the ZIP artifact expands to a `Ditto.app`, and then removes the temporary
install without touching `/Applications`. On Windows it runs the NSIS installer
inside an isolated temporary user profile, smokes the installed `Ditto.exe`, and
runs the uninstaller. On Linux it verifies the AppImage artifact, extracts the
deb package to a temporary install root, smokes the extracted executable, and
removes the temporary install root.

## Artifact Names And Smoke Paths

`electron-builder.yml` uses the artifact naming template
artifactName: `${productName}-${version}-${os}-${arch}.${ext}`.

The desktop smoke scripts use the unpacked executable for the current platform:

| Platform    | Smoke executable path                                      |
| ----------- | ---------------------------------------------------------- |
| macOS arm64 | `release/desktop/mac-arm64/Ditto.app/Contents/MacOS/Ditto` |
| macOS x64   | `release/desktop/mac/Ditto.app/Contents/MacOS/Ditto`       |
| Windows x64 | `release/desktop/win-unpacked/Ditto.exe`                   |
| Linux       | `release/desktop/linux-unpacked/Ditto`                     |

Use `docs/desktop-electron-qa.md` for the authenticated manual QA pass required
before calling the internal desktop MVP ready.

## Release Evidence Gates

Before an internal desktop build is called ready, attach or link the current
evidence in `docs/desktop-electron-qa.md`:

- the `Desktop Artifacts` GitHub Actions run URL for the exact commit under
  test
- macOS, Windows, and Linux artifact names from that run
- local packaged smoke output and hosted packaged smoke output
- simulator desktop smoke output for the mocked authenticated renderer load,
  seeded conversation/artifact data-path check, and simulator sign-out state
- `release/desktop/metrics.json` output for bundle size, cold start, process
  count, and RSS baseline
- the Desktop Artifacts job summary metrics table for the exact runner job
- `release/desktop/artifact-manifest.json` and
  `release/desktop/artifact-manifest.txt` output listing top-level generated
  desktop artifacts and evidence files, file sizes, SHA-256 checksums, runner
  metadata, manifest schema version, release channel, wrapped URL, git SHA,
  dirty-worktree state, and Node/Bun/Electron build-tool versions for the exact
  runner job
- the Desktop Artifacts job summary section containing the same text manifest
  for the exact runner job
- authenticated provider results for Google, GitHub, Apple, and Twitter/X
- core hosted-app results for chat, streaming output, file upload, artifact
  preview, billing handoff, and sign-out
- clean-profile install, launch, and removal results for each target platform

The local smoke and hosted smoke are necessary but not sufficient. They prove
the shell can launch, load the wrapped app, keep Node APIs isolated, and enforce
navigation policy. They do not prove Firebase provider auth, authenticated chat
behavior, file handling, artifact preview, or install/removal on clean machines.

## Issue #1482 Acceptance Evidence

| Requirement                            | Current Evidence                                                                                  | Remaining Gate                                       |
| -------------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Web build still works                  | `bun run build` is part of the local and Desktop Artifacts validation set.                        | Desktop Artifacts run for the exact commit.          |
| Capacitor path still works             | `bun run cap:build` is part of the validation set; native billing tests preserve browser handoff. | Desktop Artifacts macOS preflight for exact commit.  |
| Desktop dev command launches           | `bun run test:desktop-dev-smoke` launches Electron against managed Vite.                          | None beyond CI rerun.                                |
| Desktop dist creates artifacts         | `bun run desktop:dist` builds unsigned internal artifacts with electron-builder.                  | macOS, Windows, and Linux CI artifact matrix.        |
| Packaged app loads Ditto               | local, hosted, install, and simulator smokes launch the packaged shell.                           | Real hosted authenticated QA.                        |
| Auth, chat, streaming, files, sign-out | simulator smoke covers mocked authenticated data paths and sign-out state.                        | Google/GitHub/Apple/Twitter-X and core hosted QA.    |
| PWA update UI stays out of desktop     | desktop update bootstrap tests and release audit cover the desktop skip path.                     | Hosted-app deployment containing this renderer code. |
| Renderer has no direct Node access     | desktop security audit scans source and emitted main/preload bundles.                             | Desktop Artifacts security audit on exact commit.    |
| External navigation is allowlisted     | desktop URL policy tests and smoke harness verify allowed and blocked opens.                      | Manual Stripe/provider external-link QA.             |
| #956 comparison is included            | this doc includes the Electron versus Electrobun comparison below.                                | PR links this issue and doc.                         |
| Internal unsigned release decisions    | signing/notarization and native desktop feature deferrals are documented below.                   | Follow-up signing/updater/native-feature issues.     |

Current local macOS arm64 baseline from the unsigned internal build, sampled on
2026-06-02 UTC:

| Metric                 |     Value |
| ---------------------- | --------: |
| App bundle size        | 688.9 MiB |
| DMG size               | 205.8 MiB |
| ZIP size               | 196.4 MiB |
| Local smoke cold start |    491 ms |
| Local smoke RSS        | 429.3 MiB |

For the first internal release, signing and notarization are intentionally not
configured. `electron-builder.yml` sets `mac.identity: null`; signing,
notarization, publishing, and updater metadata should be added after the
certificate owner and release channel are finalized.

Because these artifacts are unsigned internal builds, testers should expect OS
trust prompts. On macOS, use Finder's Open context-menu action for the copied
`Ditto.app`; if quarantine blocks a disposable internal test install, remove
the quarantine attribute from that copied app only:

```bash
xattr -dr com.apple.quarantine /path/to/Ditto.app
```

On Windows, SmartScreen may warn on the unsigned NSIS installer. On Linux,
ensure the downloaded AppImage is executable before launch. These workarounds
are only for internal unsigned QA and should be removed from the release path
once signing and notarization are configured.

Desktop native notifications, tray behavior, global shortcuts, protocol
handlers, and updater UX are intentionally outside the MVP. The first internal
release focuses on a secure installable hosted-app shell with menus, window
persistence, external links, billing handoff, and smoke-tested artifacts.

Unsigned internal artifacts are built by the `Desktop Artifacts` GitHub Actions
workflow. It runs on desktop-impacting pull requests and on manual dispatch,
builds macOS, Windows, and Linux on their native runners, cancels superseded
runs for the same ref, bounds each matrix job to 90 minutes, and uploads
artifacts for 14 days. The workflow also smoke-tests the generated unpacked app
on each platform; Linux runs that smoke under `xvfb-run` because the hosted
runner is headless. Manual dispatch can select a `production`, `staging`, or
`dev` release channel, or pass an explicit wrapped URL override; it additionally
runs the hosted smoke against the resolved wrapped URL. Each matrix job runs
`desktop:metrics` and uploads
`release/desktop/metrics.json` with the generated artifacts so reviewers can
compare Electron size/startup/RSS against #956, and appends the same metrics as
a compact table in the GitHub Actions job summary. Each job also writes
`release/desktop/artifact-manifest.json` and
`release/desktop/artifact-manifest.txt` with the runner, manifest schema
version, release channel, wrapped URL, timestamp, git SHA, dirty-worktree state,
Node/Bun/Electron build-tool versions, top-level generated artifacts and
evidence files, file sizes, and SHA-256 checksums, then appends the text
manifest to the GitHub Actions job summary.

## Security Baseline

The desktop shell starts with:

- `contextIsolation: true`
- `sandbox: true`
- `nodeIntegration: false`
- `webSecurity: true`
- no direct `ipcRenderer`, filesystem, shell, or process exposure
- allowlisted external navigation through `window.dittoDesktop.openExternal()`
- denied web permissions by default
- webview attachment blocked
- scoped `Content-Security-Policy` on packaged wrapped Ditto app documents

OAuth popup URLs are allowed in locked-down child windows so Firebase web auth
can complete inside Electron. Initial popup creation is limited to explicit
OAuth start and Firebase callback routes on checked Ditto auth domains; after a
child window is marked as an auth popup, provider login redirects on Google,
GitHub, Apple, Twitter, and X auth hosts are allowed in that child window only.
The main window still opens those normal external navigations in the system
browser. Stripe checkout and portal URLs are opened in the system browser. The
sign-out bridge can clear only cached provider sessions and is guarded to the
main Ditto renderer. The pure URL policy and secure web preference defaults are
covered by `desktop/security.test.ts`, which runs with the normal Vitest suite.

## Hosted Web App Responsibilities

Because the packaged app wraps hosted content, the deployed web app must include
the desktop platform detection from this branch before packaged desktop builds
can show the full Electron behavior:

- `window.dittoDesktop.platform === "electron"` marks desktop mode.
- `body.platform-desktop-app` is applied at runtime.
- `X-Platform: desktop` is sent with API requests.
- PWA service worker registration/update prompts are skipped in desktop mode.
- Billing checkout and portal links use the Electron external-link bridge.

## Comparison To #956

#956 explored Electrobun as an alternative runtime. This Electron path keeps the
existing hosted Solid/Vite app unchanged at distribution time and adds a thin,
locked-down desktop shell around it. Electron is heavier than Electrobun, but it
has mature cross-platform packaging through electron-builder and gives the team
a lower-risk internal build while signing, notarization, updater infrastructure,
and native desktop features are decided.
