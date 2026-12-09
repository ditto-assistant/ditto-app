# Ditto Desktop chat-app sessions, credential storage, and updates

This document covers where Ditto Desktop stores local chat-app sessions and
credentials, what happens during an Electron desktop update, how the
`desktop_preserve_sessions_on_update` rollout flag preserves sessions across
updates, and how invalid sessions are surfaced per app.

## Chat-app session storage map

Ditto Desktop supports a mix of device-local chat adapters and cloud-hosted
connectors:

| Chat app                            | Storage location                                                                                                                                                                                                                                                                       | Encryption / key boundary                                                                                                             | Notes                                                                                                                                                                                                               |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Google Messages** (desktop-local) | `<userData>/local-channels/googlemessages-vault.json` (vault), `<userData>/local-channels/googlemessages-cache.sqlite` (SQLite message cache), `<userData>/local-channels/gm-media-cache/` (media cache), `<userData>/sidecars/google-messages-bridge/<ver>/` (on-demand AGPL sidecar) | Electron `safeStorage` (OS Keychain on macOS, DPAPI on Windows, Secret Service on Linux; fails closed if unavailable or `basic_text`) | Special desktop-local implementation (`desktop/googleMessagesVault.ts`, `desktop/runtime/src/google-messages-channel.cjs`). Cloud Google Messages connectors live separately in backend Postgres `chat_connectors`. |
| **Discord** (desktop-local)         | `<userData>/local-channels/discord-sessions.enc` (AES-256-GCM, `vaultAAD: "ai.heyditto.discord:sessions:v1"`)                                                                                                                                                                          | OS Keychain via `go-keyring` (`service: "ai.heyditto.discord"`, account `vault-key-v1` with legacy `default` fallback)                | Restored automatically on `status()` via `connection.restore` in `desktop/runtime/src/channels.cjs`. Cloud Discord bot connections live in backend Postgres.                                                        |
| **Telegram** (desktop-local)        | OS Keychain only                                                                                                                                                                                                                                                                       | OS Keychain via `go-keyring` (`service: "ai.heyditto.telegram"`, account `default`)                                                   | Restored automatically on `status()` via `connection.restore` in `desktop/runtime/src/channels.cjs`. Cloud Telegram connections live in backend Postgres.                                                           |
| **Slack** (desktop-local)           | No Ditto-stored credentials                                                                                                                                                                                                                                                            | Read-only reader (`desktop/runtime/src/local-slack.cjs`) inspects Slack Desktop's own local cache                                     | Cloud Slack OAuth tokens live in backend Postgres.                                                                                                                                                                  |
| **iMessage** (macOS-local)          | No Ditto-stored credentials                                                                                                                                                                                                                                                            | Read-only access to `~/Library/Messages/chat.db` via macOS Full Disk Access                                                           | No session file or keychain secret stored by Ditto.                                                                                                                                                                 |
| **WhatsApp**                        | Cloud-only (backend Postgres `chat_connectors`)                                                                                                                                                                                                                                        | Backend KMS/database storage                                                                                                          | Desktop has no local WhatsApp session storage (only deep-link allowlist in `desktop/security.ts`).                                                                                                                  |
| **GroupMe**                         | Cloud-only (backend Postgres `chat_connectors`)                                                                                                                                                                                                                                        | Backend database storage                                                                                                              | Desktop has no local GroupMe session storage.                                                                                                                                                                       |

Other non-chat local vaults stored under `<userData>` (Plaid at
`<userData>/plaid-local/plaid-vault.json`, X at
`<userData>/x-local-auth/x-session-vault.json`, and Instagram at
`<userData>/instagram-local/instagram-state.json` plus its dedicated Chrome
profile) follow the same desktop account-switch lifecycle as Google Messages.

## What happens during a Ditto Desktop update

1. **Auto-updater (`desktop/update.ts`, `desktop/updateController.ts`)**:
   Squirrel.Mac (macOS) and NSIS (`deleteAppDataOnUninstall: false`, Windows)
   replace the app bundle/binaries and relaunch Ditto Desktop. Electron's
   `app.getPath("userData")` directory is stable across versions because
   `appId` (`ai.omniaura.ditto.desktop`) and `productName` (`Ditto`) do not
   change between releases.
2. **Code signing & OS Keychain stability**: Signed macOS releases use the same
   Developer ID team (`HS4W876DT9`) and bundle identifier
   (`ai.omniaura.ditto.desktop`), so `safeStorage` ("Ditto Safe Storage") and
   `go-keyring` entries remain readable across signed updates. Unsigned or
   ad-hoc local builds change their code hash on rebuild and can make
   `safeStorage.decryptString()` fail.
3. **Sidecar binary pruning**: `GoogleMessagesSidecarManager.pruneSupersededVersions`
   only removes old binaries under `<userData>/sidecars/google-messages-bridge/`
   and never touches `<userData>/local-channels/`.
4. **Startup account activation (`DesktopIdentity.setActiveAccount`)**:
   On every relaunch, `DesktopIdentity` starts with in-memory `active = null`,
   and the renderer calls `declareDesktopAccount(uid)` once Firebase restores
   the signed-in Ditto user.
   - **Legacy behavior (flag OFF)**: `null -> uid` always invoked
     `onAccountSwitch` in `desktop/main.ts`, which cleared
     `googlemessages-vault.json`, `plaid-vault.json`, `x-session-vault.json`,
     and `instagram-state.json` on every restart and update. Discord and
     Telegram were not cleared by `onAccountSwitch`, so only Google Messages
     (and Plaid/X/Instagram) lost their local session on every update.
   - **Session persistence behavior (flag ON)**: controlled by the
     `desktop_preserve_sessions_on_update` feature flag (ships OFF by default).

## Session preservation & idempotent vault migration

When `desktop_preserve_sessions_on_update` resolves `true` for the signed-in
Ditto account:

1. **Flag & hashed owner persistence (`desktop/desktopSessionPersistence.ts`)**:
   `DesktopSessionPersistenceController` waits for `useFeaturesCurrent()` so an
   offline startup or transient `/api/v5/features` error never overwrites a
   persisted `enabled: true` state back to `false`. The main process writes
   `<userData>/desktop-session-persistence.json` (`0o600`, atomic temp-file
   rename, symlinks refused) containing only:
   - `v: 1`
   - `enabled`: boolean
   - `lastActiveAccountHash`: one-way 32-char SHA-256 hash of
     `ditto-desktop-account:<uid>` (never the raw UID, token, or cookie)
   - `lastAppVersion` and `updatedAt`
2. **Cold-start preservation with strict cross-account isolation**:
   On relaunch after an update, `DesktopIdentity.setActiveAccount(uid)` checks
   `shouldPreserveOnInitialActivation(uid)`.
   - If `enabled === true` AND `lastActiveAccountHash` matches the incoming
     Ditto user's hash, `onAccountSwitch` is skipped and local sessions survive
     intact.
   - If a **different** Ditto account activates (either on cold start or
     in-session) or the user explicitly signs out (`account.sign-out` or
     `desktop:clear-auth-session`), `onAccountSwitch` still runs and clears
     local vaults, and `lastActiveAccountHash` is cleared on sign-out.
3. **Idempotent, non-destructive Google Messages vault migration
   (`desktop/googleMessagesVault.ts`)**:
   - Supports reading both `v: 1` and `v: 2` envelopes (`v: 2` records
     `ownerAccountHash`, `appVersion`, and `migratedAt`, with
     `ownerAccountHash` verified inside the `safeStorage`-sealed payload).
   - `GoogleMessagesVault.migrate(...)` upgrades `v: 1` (or an optional legacy
     file candidate when the canonical file is absent) to `v: 2` using atomic
     temp-file write + rename.
   - Calling `migrate(...)` repeatedly is idempotent: once the canonical vault
     is `v: 2` with a matching `ownerAccountHash`, subsequent calls return
     `already_current` without rewriting the file.
   - On any migration failure (keychain unavailable, decryption failure,
     corrupt JSON, symlink check failure, or filesystem write error), existing
     credentials on disk are never deleted or truncated.

## Per-app invalid-session detection and reconnect UX

If an update, keychain change, or remote unpairing invalidates a saved local
chat session while `desktop_preserve_sessions_on_update` is enabled:

- **Google Messages**: `GoogleMessagesVault.inspect()` distinguishes absent
  files (`ENOENT`) from invalid/unreadable vaults (`decryption_failed`,
  `keychain_unavailable`, `corrupt_envelope`, `owner_mismatch`) without
  deleting the vault file. During runtime sync, HTTP 401 or explicit unpaired /
  session-expired bridge errors mark only Google Messages as
  `reconnectRequired: true`, stop background sync, and emit a
  `connection.status` event for `googlemessages`.
- **Discord & Telegram**: `LocalChannels.readStatus()` checks each sidecar
  independently and annotates `reconnectRequired: true` only on the service
  whose restore or status reports an authentication or keychain/vault error.
- **Isolation & UI**: Only the invalidated app displays a reconnect callout
  (`local-session-reconnect-notice`) and reconnect button in the local chat
  sidebar and setup panel. Google Messages keeps its existing Google Account
  sign-in and QR code fallback flows intact, and other connected chat apps stay
  connected and unaffected.
