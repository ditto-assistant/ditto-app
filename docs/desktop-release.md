# Desktop release (macOS & Windows)

The desktop app ships from this repository. The web app, PWA and Capacitor
builds are unaffected: desktop code only runs inside Electron, behind the
`window.dittoDesktop` bridge, and desktop-only UI is loaded lazily behind that
gate.

## Bundled local UI architecture

Packaged Desktop builds bundle the locally compiled Vite web renderer (`build/`
-> `dist-renderer/` inside the code-signed `app.asar`) and serve it from the
local privileged scheme `ditto-desktop://app` (`desktop/bundledRenderer.ts`).
Packaged builds **never** load executable UI code from `https://assistant.heyditto.ai`
or any other remote origin:

- `protocol.registerSchemesAsPrivileged` registers `ditto-desktop` as a
  `standard`, `secure`, `corsEnabled`, `supportFetchAPI`, `stream` scheme with
  `allowServiceWorkers: false`, preserving SPA history routing (`@solidjs/router`),
  WebCrypto (`crypto.subtle`), IndexedDB / `localStorage`, AudioWorklet, and
  ONNX WASM while preventing service workers from shadowing signed bundle assets.
- `desktop/security.ts` refuses all remote main-window URLs in packaged builds
  and locks `isTrustedAppURL` / `trustedSender` strictly to the active local
  desktop origin (`ditto-desktop://app`). Navigating the main window to a remote
  web URL (including `https://assistant.heyditto.ai`) hands off to the system
  browser instead of loading remote code into the privileged Electron window.
- UI updates ship exclusively through code-signed Electron releases
  (`electron-updater`), version-locked to the desktop main/preload bridge.
- Unpackaged development (`bun run desktop:dev`) continues to hot-reload against
  the local Vite dev server (`http://localhost:3000`), and packaged smoke/QA
  harnesses can opt into a loopback fixture only when
  `DITTO_DESKTOP_ENABLE_SMOKE_HOOKS=true`.
- Third-party OAuth connectors (Google Workspace, Slack, Discord, GitHub, chat
  history connectors, Composio connectors, MCP servers, and native connected
  apps) default to the existing hardened, preload-free Electron popup
  (`desktop/oauthConnect.ts`, `desktop:oauth-authorize` or `openSignInPopup`).
  When the `desktop_system_browser_oauth` feature flag is enabled, Ditto Desktop
  opens OAuth sign-in in the user's default system browser so OS passkeys and
  existing browser sessions work, returning through the registered
  `ditto://oauth/callback` URL scheme with constant-time OAuth `state`
  verification and automatic popup fallback if launching the system browser
  fails. See [docs/desktop-oauth-signin.md](./desktop-oauth-signin.md) for the
  full entry-point map, security invariants, and Google Messages isolation.
- WebAuthn passkeys bound to `rpId: heyditto.ai` cannot be created or asserted
  from the local `ditto-desktop://app` origin, so Settings → Security keys and
  passkey-gated purchase approvals direct Desktop users to `heyditto.ai` in
  their browser (while hardware security key passthrough for cloud browser
  sessions stays active via the native `ditto-security-key` helper).
- **Origin cutover & upgrade behavior (explicit one-time sign-out)**: Moving
  packaged builds from `https://assistant.heyditto.ai` to `ditto-desktop://app`
  intentionally isolates browser origin storage without loading remote code
  from `https://assistant.heyditto.ai`. Users auto-updating from a pre-bundled
  remote-wrapped release are signed out once and do not carry over old-origin
  browser drafts or web preferences; they sign back in once via **Sign in with
  Ditto**. Device-level state stored under Electron `userData` (window bounds,
  local coding workspace, device keys/identity, local channel/Plaid vaults, and
  Computer Use policy) is preserved across the cutover, and all subsequent
  bundled-to-bundled updates (`ditto-desktop://app` → `ditto-desktop://app`)
  preserve browser storage intact.
- **Local chat-app sessions across desktop updates**: Local chat and app vaults
  live under Electron `userData` (`local-channels/googlemessages-vault.json`,
  `local-channels/discord-sessions.enc`, OS Keychain entries for Discord and
  Telegram, plus Plaid/X/Instagram local vaults). Under the
  `desktop_preserve_sessions_on_update` feature flag (ships OFF by default),
  relaunching or updating Ditto Desktop as the same Ditto account skips the
  startup `onAccountSwitch` wipe, runs idempotent `v1 -> v2` Google Messages
  vault migration without deleting credentials on failure, and surfaces a
  per-app reconnect state if an update or keychain change invalidates one app's
  session without disconnecting sibling apps. Explicit sign-out and switching
  to a different Ditto account still clear local vaults, unless the
  `desktop_machine_chat_connectors` flag (also OFF by default) makes Discord,
  Google Messages and Telegram machine-level: then their sessions belong to the
  computer, survive switches, sign-outs and updates, and each Ditto account
  uses them only through a revocable grant stored in
  `<userData>/machine-connector-grants.json`. See
  [docs/desktop-chat-sessions.md](./desktop-chat-sessions.md) for the full
  storage map, update lifecycle, migration contract and grant model.
- **Firebase API key & build mode**: Production Firebase Auth REST calls from
  `ditto-desktop://app` rely on the production key having no browser HTTP
  referrer allowlist (`allowMissingBrowserRestrictions: true` in
  `scripts/firebase-api-key-referrers.json`). `desktop:build:renderer` builds in
  Vite production mode by default (matching signed production releases in
  `desktop-release.yml`); non-production builds must supply matching Vite mode
  and `VITE_FIREBASE_*` settings explicitly.

## Build locally

```sh
bun run desktop:pack   # unpacked Ditto.app for smokes (release/desktop/mac-arm64)
bun run desktop:dist   # Apple silicon DMG + ZIP (release/desktop)
```

`desktop:build` builds the Vite web renderer (`bun run desktop:build:renderer`),
the Electron main/preload bundles, and the native desktop helpers (Go 1.25 or
newer, because the channel helpers pin `GOTOOLCHAIN=local`). The Go helpers
compile alongside the rest (`scripts/desktop/build-lanes.mjs`). Both commands
package from an immutable snapshot (`scripts/stage-desktop-package.mjs`),
staging `build/` into `dist-renderer/` (excluding web-only PWA service worker
scripts and iOS splash screens) without the web app's `node_modules`.

`desktop:dist` signs and notarizes only when credentials are in the
environment:

| Variable                                                | Purpose                                                                           |
| ------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `CSC_LINK`, `CSC_KEY_PASSWORD`                          | Developer ID Application certificate (.p12, base64)                               |
| `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | App Store Connect API key for notarization (`APPLE_API_KEY` is a path to the .p8) |
| `DITTO_DESKTOP_REQUIRE_SIGNING=true`                    | Fail instead of producing an unsigned build                                       |
| `CASTLABS_EVS_ACCOUNT_NAME`, `CASTLABS_EVS_PASSWORD`    | Castlabs EVS credentials for production Widevine VMP signing (`sign-pkg`)         |
| `DITTO_DESKTOP_REQUIRE_VMP_SIGNING=true`                | Fail instead of skipping production VMP signing when EVS credentials are absent   |

Ditto Desktop ships Castlabs Electron for Content Security (`castlabs/electron-releases`, `electronDownload.mirror` in `electron-builder.yml`) so Ditto Browser supports Google Widevine CDM (`com.widevine.alpha`). Castlabs EVS VMP signing (`scripts/desktop/evs-vmp-sign.cjs`) respects platform signing order so existing auto-updates remain unbroken: on macOS it runs in `afterPack` before Apple Developer ID codesigning and notarization (`codesign` seals the generated `.sig` files inside `Ditto.app`, preserving Squirrel.Mac verification and designated requirements); on Windows it runs in `afterSign` after Authenticode signing and before NSIS packaging (preserving `NsisUpdater` signature verification).

Signed builds use the hardened runtime with `desktop/entitlements.mac.plist`
for the Electron app and helpers, and `desktop/entitlements.sidecar.plist` (an
empty hardened-runtime plist with library validation left enabled) for
`Ditto Computer Use.app`, `Ditto Browser.app`, and every bundled native sidecar
under `Contents/Resources/channel-sidecars/`. `scripts/desktop/sign-mac.cjs`
signs, notarizes, and staples `Ditto Computer Use.app` (bundle identifier
`ai.heyditto.computer-use`, team `HS4W876DT9`) and `Ditto Browser.app` (bundle
identifier `ai.heyditto.browser`, team `HS4W876DT9`, DITTO-3617) before sealing
`Ditto.app`, so each embedded app keeps its own stapled notarization ticket and
stable designated requirement when copied outside the app bundle (TCC
persistence for `Ditto Computer Use.app`, or user-triggered `/Applications`
install for `Ditto Browser.app`; DITTO-3255, DITTO-3617).

Only code gets its own signature: `sign-mac.cjs` skips fonts, images, models
and other data under `Resources`, which the enclosing bundle's signature already
seals by hash.

The DMG is signed, notarized and stapled as well as the app inside it
(`scripts/desktop/notarize-dmg.mjs`, started by `notarize-built-dmg.cjs` while
the update ZIP is still compressing). The DMG uses LZFSE compression (`ULFO`),
a badged macOS volume icon (`public/icons/desktop/icon.icns`, generated with
macOS HIG squircle geometry via `bun run generate:desktop-icons`), and a Retina
`660×400` (`1320×800` `@2x`) Tide Light brand-kit background generated from
`public/assets/brand-kit/` via `bun run generate:desktop-dmg-assets` into
`desktop/installer/`. The DMG is the file people download, and
Gatekeeper assesses that quarantined disk image before anyone reaches the app.
An unsigned DMG is refused with "Apple could not verify … is free of malware"
even when the app inside is notarized (DITTO-2435). Check a DMG with
`scripts/desktop/verify-dmg.sh <dmg> <version> HS4W876DT9` and inspect a built
app bundle (main app, helper, and every sidecar) with
`scripts/desktop/verify-signatures.sh <Ditto.app> HS4W876DT9`.

## Release

The Fast Gate runs `bun run test:desktop-release` when a PR changes the Desktop
release workflows, packaging, release tests, root package manifest, or lockfile.

For a dry run, set `verify_only=true`. This uses a separate queue and keeps
the verified artifacts in Actions. It skips draft creation, Windows attachment
and publisher dispatch. For an unsigned check, also set `signed=false` and
keep `prerelease=true`.

1. Run **Actions → Desktop Release** with the ref to ship. `signed` defaults to
   true. Stable and prerelease builds share a queue because they can target the
   same draft tag. GitHub can hold up to 100 pending dispatches per group and
   runs the builds one at a time. When a signed stable Mac run reaches the
   front and a newer stable version is already waiting, it skips its build
   (`scripts/desktop-release-superseded.mjs`), because the newer release
   contains it. If the newer build then fails, dispatch it again or let the next
   release carry the changes. Prereleases, dry runs and `platform=all` runs are
   never skipped.
2. The workflow builds, signs, notarizes, staples and verifies the app and the
   DMG that contains it. It then runs the packaged default-deny smoke and creates a **draft** release named
   `desktop-v<version>-<sha>` on the public
   [ditto-desktop-releases](https://github.com/ditto-assistant/ditto-desktop-releases)
   repository. The DMG, ZIP and `SHA256SUMS.txt` are attached. Signed stable
   builds also carry `latest-mac.yml`, generated from that exact ZIP. Unsigned
   builds must be prereleases and do not carry update metadata.
3. When `DESKTOP_RELEASE_AUTOMATION_ENABLED` is `true` and the run is a signed,
   stable build from `main`, the workflow dispatches **Publish verified desktop
   release** (`desktop-publish.yml`, gated by `DESKTOP_RELEASE_PUBLISH_ENABLED`;
   both were enabled by the owner on 2026-11-04). It rechecks the draft's source
   SHA, signatures, notarization, checksums and metadata against the attached ZIP,
   including the reviewed ZIP digest, the DMG's own notarization and recorded
   digest, the signing team and the latest stable version, then publishes the
   draft as the latest release. Do not edit assets or publish another release
   concurrently: the GitHub API does not provide an atomic compare-and-publish
   operation. All assets are uploaded while the release is a draft; publishing
   the complete release makes the feed visible in one step. Never replace assets
   or reuse a stable version after publication.

   `stapler validate` and `spctl --assess` look the notarization ticket up in
   Apple's CloudKit service, and that lookup intermittently drops on CI runners
   ("The network connection was lost", Error 68). Every such call goes through
   `scripts/desktop/apple-online-check.sh`, which retries only that network
   failure. Before it existed, five complete, notarized releases (3.56.0, 3.71.0,
   3.90.3, 3.94.0, 3.106.1) were left as unpublished drafts. If a publish run
   still fails, rerun its failed job; the next release supersedes a stranded
   draft in any case, because the publisher never publishes a version older than
   the latest stable one.

   A signing job that never started leaves the public feed on its preceding
   stable release. Check the failed job’s annotations for an Actions budget or
   runner error before investigating signer output. Once the runner can start,
   recover a missed release by dispatching **Desktop Release** from `main` with
   the reviewed source commit and its published semantic release version.

4. Nothing to edit on the website. The publisher dispatches
   `desktop-release-published` to landing-astro, whose check fails if the
   downloads page would refuse the release. The page resolves the latest stable
   release each time the site builds and again in the visitor's browser; the
   committed `src/site/data/desktop-release.json` there is only a fallback floor.

The signed download and update feed use the separate public release repository.
Existing installed apps resolve that repository directly, independently of the
visibility of the app source repository.

## Desktop updates

To exercise the signed updater without publishing anything, run **Actions →
Desktop Release** from `main` with `signed_update_qa=true` and a reviewed
`ref`. The workflow signs two isolated builds and uses a loopback feed to
verify update consent, archive and signing checks, installation on quit,
and reopening with the same test profile.

Signed Apple-silicon macOS builds (`Ditto-<version>-mac-arm64.zip` + `latest-mac.yml`)
and signed Windows x64 builds (`Ditto-<version>-win-x64.exe` + `latest.yml`, via
`NsisUpdater`) check the public repository's latest stable release and require a
strictly newer version and the exact platform asset and metadata. Ditto asks before
downloading. Once one update has been downloaded with its
`Ditto-<version>-mac-arm64.zip.blockmap`, later ones fetch only the changed parts
of the ZIP and rebuild the rest from the cached copy; anything unexpected falls
back to the full ZIP, and the SHA-512 and signature checks are the same either
way. A verified update is staged for the next normal quit and reopen,
without interrupting work. Staging, dev, Intel macOS, Linux, web and mobile builds
do not use this feed. A build that predates the updater cannot update itself and
needs one manual upgrade.

If a release is faulty, publish a corrected, signed release with a **higher**
version. Removing or replacing an asset is not a rollback for people who
already downloaded it, and the client will not install a downgrade. Keep the
last good DMG and its checksums available for a user-assisted recovery. Record
the deployed tag, metadata and artifact hashes, and separately verify a real
installed upgrade before treating distribution as active. Before each stable
publication, test a profile from the previously published version with the
candidate and verify real drafts, sessions and local runtime/mirror migrations;
record the result with the candidate tag and artifact hashes.

## Windows builds, CI, and signing

### Windows CI (`.github/workflows/desktop-windows.yml`)

PRs touching desktop, Electron packaging, or native sidecar files run the
`Desktop Windows CI` workflow on `windows-2025`. It compiles the Windows Go
sidecars (`ditto-discord-sidecar.exe`, `ditto-telegram-sidecar.exe`,
`ditto-security-key.exe`), builds the NSIS per-user installer
(`Ditto-<version>-win-x64.exe`) from the immutable staging snapshot, generates
`latest.yml` and `SHA256SUMS.txt`, runs `bun run test:desktop-windows-smoke`
(ASAR layout, sidecars, `NsisUpdater` bundle, and bundled `Ditto.exe` launch),
runs `bun run test:desktop-install-smoke` (silent NSIS install, launch, and
uninstall), and uploads the installer as a workflow artifact.

### Windows signing configuration

`scripts/stage-desktop-package.mjs --release` supports two Windows signing
modes (both stamp SHA-256 Authenticode signatures with RFC 3161 timestamps and
require `DITTO_DESKTOP_REQUIRE_SIGNING=true` to fail closed if missing):

| Mode                                    | Environment variables                                                                                                                            |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Azure Trusted Signing (recommended)** | `WIN_AZURE_SIGNING_ENDPOINT`, `WIN_AZURE_SIGNING_ACCOUNT`, `WIN_AZURE_SIGNING_CERT_PROFILE`, `WIN_PUBLISHER_NAME`, plus the three OIDC IDs below |
| **PFX / EV certificate**                | `WIN_CSC_LINK` (or `CSC_LINK`), `WIN_CSC_KEY_PASSWORD`, `WIN_PUBLISHER_NAME`, optional `WIN_CERTIFICATE_SUBJECT_NAME`, `WIN_TIMESTAMP_URL`       |

To build a Windows release artifact manually, dispatch **Actions → Desktop
Release** with `platform=windows` (or `platform=all`).

## One-time owner setup

Add these repository secrets to ditto-app:

- **macOS**:
  - `MAC_CSC_LINK`: `base64 -i DeveloperIDApplication.p12`
  - `MAC_CSC_KEY_PASSWORD`
  - `APPLE_API_KEY_P8`: the contents of the App Store Connect `.p8` key
  - `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`
- **Windows** (configure either Azure Trusted Signing or PFX; consider placing signing secrets in a protected GitHub `environment` restricted to `main` and release tags before adding production Windows certificates):
  - Before enabling Azure, restrict the GitHub environment `windows-signing` to the protected `main` branch. Trust only `repo:ditto-assistant/ditto-app:environment:windows-signing` with audience `api://AzureADTokenExchange`. Grant the signing role only at the validated certificate profile. The separate `windows-build` environment must have no Azure grants.
  - Dispatch on main with ref main or its exact dispatch SHA. Use verification-only mode before publishing. The pinned app-builder-lib patch lets TrustedSigning use the Azure CLI session from azure/login. Remove that hunk when upgrading to a builder that delegates authentication validation to TrustedSigning.
  - Azure Artifact Signing uses repository variables `WIN_AZURE_TENANT_ID`, `WIN_AZURE_CLIENT_ID`, `WIN_AZURE_SUBSCRIPTION_ID` and `WIN_AZURE_SIGNING_ENDPOINT`, `WIN_AZURE_SIGNING_ACCOUNT`, `WIN_AZURE_SIGNING_CERT_PROFILE`, `WIN_PUBLISHER_NAME` (variables)
  - PFX: `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` (secrets) and `WIN_PUBLISHER_NAME`, optional `WIN_TIMESTAMP_URL` (variables)
- **Shared**:
  - `DESKTOP_RELEASES_TOKEN`: a fine-grained token with Contents read/write on
    `ditto-assistant/ditto-desktop-releases` only. Give it a bounded expiry and
    rotate the repository secret before it expires.

### Optional device-bound Touch ID passkeys

The default release has no WebAuthn keychain group. For a signed Apple silicon
release, provision the production app ID with Keychain Sharing and export its
Developer ID distribution profile. Keep the profile outside the checkout.
Set both variables before building the Electron main bundle and staging the release.

- `DITTO_DESKTOP_WEBAUTHN_KEYCHAIN_GROUP=HS4W876DT9.ai.omniaura.ditto.desktop.webauthn`
- `DITTO_DESKTOP_WEBAUTHN_PROFILE` points to the local `.provisionprofile`.

Only the main app requests the dedicated group. Set the same group variable for
every independent verification step, including the publisher. Run
`bash scripts/desktop/verify-signatures.sh /path/to/Ditto.app` on the signed
artifact. Enable the build and verifier settings together only after testing a
signed build with a newly registered device-bound passkey. Existing iCloud
passkeys for third-party domains require separate browser support and Apple
authorization. This option does not enable that capability.

Remaining targets include Intel/universal macOS builds
(the native helpers are built for the host architecture), Windows ARM64, and Linux.
