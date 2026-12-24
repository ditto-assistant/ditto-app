# Ditto Desktop Custom Frontends and Forks (Design and Spike)

Status: Design + Spike (behind `desktop_custom_frontends` feature flag, OFF by default). No user-visible behavior is shipped in this PR.

## 1. Product Goal

Inspired by T3 Code 0.1.16's custom frontends workflow, Ditto Desktop can let developers and power users run their own frontend fork inside the official signed Ditto Desktop shell:

1. **GitHub-assisted fork setup:** If a Ditto account is connected to GitHub, a main agent tool sets up a fork of Ditto Desktop's frontend for that user.
2. **Zero code-signing or notarization for fork authors:** Ditto Desktop runs the custom frontend inside the official signed shell on macOS and Windows so developers do not need their own Apple Developer ID or Windows Authenticode certificates.
3. **Ecosystem and credential boundary:** Forks continue calling the HeyDitto API through the signed shell, and no provider keys, Firebase tokens, or OS keychain secrets are exposed to fork code.
4. **Community discovery:** A discovery surface in the official app lets users browse, preview, and try community forks with one-click fallback to the official UI.

## 2. Threat Model

Loading user-supplied frontend code into a signed desktop shell is a high-risk boundary. Ditto Desktop holds privileged local capabilities (`window.dittoDesktop`: local chat connectors, Computer Use, local browser, OS keychain vaults, wallets, and identity services). If a fork ran in the same origin or preload context as the official renderer, any malicious or compromised fork could exfiltrate credentials or invoke local OS actions.

### 2.1 Sandboxing

- **Process and renderer isolation:** Every fork runs inside a dedicated Electron `WebContentsView` with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webviewTag: false`, and `allowRunningInsecureContent: false`.
- **No privileged desktop preload:** Forks never load `desktop/preload.ts` and never receive `window.dittoDesktop`. They receive only a minimal, fork-specific preload (`window.dittoFork`) that exposes a narrow request-response API proxy and lifecycle status.
- **Navigation and popup lockdown:** Top-level navigation outside the fork's own origin is blocked or handed off to the system browser (using the same external-URL rules as `desktop/security.ts`). `window.open` cannot spawn privileged popups.

### 2.2 Origin Isolation

- **Separate custom scheme:** Official bundled UI runs on `ditto-desktop://app`. Bundled forks run on a distinct, per-fork origin `ditto-fork://<forkId>/` (or `http://127.0.0.1:<port>` / `http://localhost:<port>` in explicit dev-only Vite HMR mode).
- **Separate Chromium session partition:** Each fork gets an isolated Chromium partition (`custom-frontend:<forkId>`). It cannot read cookies, `localStorage`, `IndexedDB`, or caches belonging to `ditto-desktop://app` or other forks.
- **Filesystem containment:** Bundle asset resolution canonicalizes paths and rejects `..`, backslashes, NUL bytes, and symlinks escaping the fork's bundle directory. Service workers remain disabled on custom schemes.

### 2.3 Token and Secret Access

- **Zero raw token exposure:** Firebase ID tokens, refresh tokens, session cookies, provider API keys, and OS keychain secrets stay strictly inside the main process (or official shell). They are never passed into the fork renderer, preload globals, query strings, or local storage.
- **Main-process API proxy:** When a fork calls `window.dittoFork.apiRequest(path, init)`, the main process:
  1. Verifies the `desktop_custom_frontends` flag is enabled and the requesting fork is active and not revoked.
  2. Validates the target URL against the configured HeyDitto API origin and an explicit allowlist of safe API path prefixes (`/api/v4/`, `/api/v5/`), while denying sensitive account/auth/billing/deletion endpoints.
  3. Strips sensitive headers (`authorization`, `cookie`, `set-cookie`, `x-api-key`, `x-ditto-*`) from both fork-supplied request headers and upstream response headers.
  4. Attaches `Authorization: Bearer <token>` only inside the main process immediately before calling `fetch`, and never includes the token in error messages.
- **Encrypted transport:** All upstream HeyDitto API requests from the main-process proxy use HTTPS in production (loopback HTTP is permitted only in local development/test harnesses).

### 2.4 Update Channels

- **Shell updates stay decoupled:** Official Ditto Desktop shell updates continue to ship exclusively via signed `electron-updater` releases. Fork bundles never modify `app.asar`, native sidecars, or `dist-electron/`.
- **Pinned fork revisions:** Community forks are pinned by `(forkId, commitSha, contentHash)` rather than mutable floating branches. Updating a fork requires an explicit version step and re-verification of the bundle hash before activation.
- **Dev-only Vite HMR:** Local Vite hot reload (`http://127.0.0.1:<port>` / `http://localhost:<port>`) is strictly opt-in for local development and disabled for community forks.

### 2.5 Fork Revocation and Recovery

- **Local instant revoke:** The official shell chrome (outside the fork `WebContentsView`) always renders a non-spoofable banner/control to disable or revoke the active fork and return immediately to `ditto-desktop://app/`.
- **Remote kill switch:** The main process checks a signed/authenticated revocation list (by `forkId` or `commitSha`). When a fork is revoked:
  1. Its ID is recorded in the revocation set so it cannot be reloaded.
  2. Any active `WebContentsView` for that fork is immediately destroyed/unloaded.
  3. Its isolated Chromium session partition storage is cleared.
  4. All subsequent API proxy calls from that fork are rejected immediately.
  5. The main window falls back to the official bundled renderer (`ditto-desktop://app/`).

## 3. Signing Verification (macOS Gatekeeper and Windows SmartScreen)

Before relying on the claim that developers can run custom forks without their own code-signing setup, we verified the OS signing boundaries against Apple Gatekeeper/Notarization rules, Microsoft Authenticode/SmartScreen rules, and Ditto Desktop's release pipeline (`docs/desktop-release.md`, `electron-builder.yml`).

### Confirmed

- **macOS Gatekeeper and Notarization:** Gatekeeper validates Developer ID signatures and notarization tickets on Mach-O executables, `.app` bundles, frameworks, dynamic libraries, and quarantined `.dmg` images. Loading JavaScript, HTML, CSS, or WASM at runtime inside Electron's sandboxed Chromium renderer (from a local bundle directory or loopback Vite dev server) does not modify the signed `Ditto.app` bundle or `app.asar` and does not require the fork author to sign or notarize their fork, provided forks contain web assets only (no `.node`, `.dylib`, or Mach-O binaries). Ditto Desktop's `desktop/entitlements.mac.plist` already carries the V8 JIT entitlement required by Electron.
- **Windows Authenticode and SmartScreen:** Windows Authenticode signs PE binaries (`Ditto.exe` and the NSIS installer, `verifyUpdateCodeSignature: true` in `electron-builder.yml`), and SmartScreen evaluates downloaded executable/installer reputation. Loading JS/HTML/CSS assets at runtime inside Electron's renderer does not alter `Ditto.exe`, does not invalidate the Authenticode signature, and does not require fork authors to obtain an Authenticode certificate or SmartScreen reputation.

### Not Verified in This Spike

- **macOS App Store policy:** Ditto Desktop currently distributes via Developer ID DMG/ZIP outside the Mac App Store. If Ditto ever distributes through the Mac App Store, dynamic download of executable JS bundles would need separate App Review verification.
- **Runtime EDR / SmartScreen behavioral reputation:** We did not empirically test on Windows whether a malicious community fork running inside a signed Electron binary could trigger Windows Defender or SmartScreen behavioral telemetry that affects the host binary's reputation. Strict sandboxing, zero Node/shell access, and fast remote revocation mitigate this risk, but behavioral testing on a Windows VM remains unverified.

## 4. Architecture Comparison

| Criterion                            | (a) In-app sandboxed webview + local bundle / dev Vite             | (b) Hosted fork on a Ditto origin                                                      | (c) Dev-only Vite hot-reload path             |
| ------------------------------------ | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | --------------------------------------------- |
| Zero signing for fork authors        | Yes (runs inside signed Ditto shell)                               | Yes                                                                                    | Yes                                           |
| Community fork discovery and try     | Yes (download verified bundle, load in isolated `WebContentsView`) | Yes (open hosted URL)                                                                  | No (requires user to run local Vite server)   |
| Live Vite HMR for developers         | Yes (explicit loopback dev mode)                                   | No                                                                                     | Yes                                           |
| Preserves bundled-local-UI invariant | Yes (no remote executable UI in privileged window)                 | No (loads remote executable UI; risks subdomain cookie leakage unless separate eTLD+1) | Yes (dev-only)                                |
| Token and secret isolation           | Strong (isolated partition + main-process API proxy)               | Medium (requires separate domain + OAuth/proxy flow)                                   | Strong if proxied, weak if reusing dev origin |
| New cloud infra required for spike   | None                                                               | High (fork build pipeline, static hosting, CDN, wildcard TLS, abuse moderation)        | None                                          |

### Recommendation

**Adopt Option (a): In-app sandboxed `WebContentsView` with per-fork `ditto-fork://<forkId>/` origin, isolated Chromium session partition, and main-process API proxy, paired with an explicit dev-only loopback Vite HMR mode.**

Option (a) satisfies all four product goals without violating Ditto Desktop's bundled-local-UI security boundary and without requiring new fork-hosting infrastructure for the spike.

## 5. Spike Scope in This PR

- **Feature flag:** Added `FLAG_DESKTOP_CUSTOM_FRONTENDS` (`"desktop_custom_frontends"`) in `src/api/features.ts`, OFF by default (fails closed).
- **Main-process runtime spike:** Added `desktop/customFrontend.ts` implementing:
  - Feature-flag gate (refuses all loads and proxy calls when disabled).
  - Manifest validation and safe local bundle path resolution (blocks traversal, backslashes, NUL bytes, and symlink escapes).
  - Isolated origin (`ditto-fork://<forkId>/`), isolated session partition (`custom-frontend:<forkId>`), and hardened `webPreferences`.
  - Dev-only loopback Vite HMR URL validation (`http://127.0.0.1:<port>` / `http://localhost:<port>`).
  - Token-isolated HeyDitto API proxy (allowlisted paths, sensitive header stripping, main-process bearer injection, token-safe error handling).
  - Immediate fork revocation (marks revoked, destroys/unloads active view, clears partition storage, blocks proxy calls, falls back to `ditto-desktop://app/`).
- **Unit tests:** Added `desktop/customFrontend.test.ts` covering fork load, token isolation, and revocation.
- **Not wired into live UI yet:** `desktop/main.ts` and the renderer UI are intentionally untouched so no user-visible behavior ships before security review and product sign-off.

## 6. Infrastructure Changes

- **In this PR:** None. No cloud, DNS, CI, signing, or backend infrastructure changes are made.
- **Future production rollout (not in this PR):**
  - Backend feature flag registration for `desktop_custom_frontends` (default OFF).
  - GitHub fork-creation tool in the main agent backend (using existing user GitHub OAuth connection).
  - Signed fork manifest registry and revocation feed endpoint for community discovery.
