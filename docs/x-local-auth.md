# X Local Auth (Device-Only Local `x.com` Browser Session)

Status: **Flagged OFF by default** (`x_local_auth`).

## 1. Goal & Security Model

Let a user connect their own X account directly from the open-source Ditto Desktop app — **without registering an X Developer Portal app, without any OAuth `client_id`, and without paying X API developer fees** — just like Ditto Desktop's local Discord and Google Messages connections.

In **Settings → Apps → X**, use **Add X account** for each additional login. Each login uses a fresh sign-in window and its own approval settings. Adding an account makes it the default. Choose a different default to manage its settings or disconnect it. On an approval card, **Send from** changes the sender for that action alone. An unavailable requested handle requires an explicit choice.

Every X session credential (`auth_token`, `ct0`, and minimal session cookies) stays strictly on the user's device:

1. **Zero cloud credential custody**: No X session cookie (`auth_token`, `ct0`, `twid`, `kdt`), CSRF token, or auth header ever leaves the user's device or is sent to, logged by, or stored in Ditto cloud (`backend`, Postgres, Redis, or cloud logs).
2. **OS-backed keychain sealing only (fail-closed)**:
   - Uses Electron `safeStorage` + `canSealSecrets` (`desktop/xLocalVault.ts` — same boundary as `localWallet.ts` and `googleMessagesVault.ts`).
   - Fails closed when OS keychain encryption is unavailable or Linux falls back to `basic_text` — never writes plaintext cookies to disk.
   - Refuses symlinks and writes atomically with `0o700` dir / `0o600` file permissions.
   - Hosted web browsers and mobile webviews cannot store X session cookies locally; Settings explicitly directs the user to Ditto Desktop.
3. **Strict process isolation**:
   - Raw cookies live exclusively inside the Electron main process.
   - The preload bridge (`desktop/preloadXLocalAuth.ts`) exposes only sanitized connection metadata (`connected`, `@username`, display name, storage backend, policy settings) and lifecycle actions (`connect`, `selectAccount`, `cancel`, `disconnect`, `updatePolicy`). Raw cookies never cross IPC to the renderer.
4. **Immediate revocation & kill switch**:
   - One-tap **Disconnect X** immediately increments `sessionGeneration`, aborts all in-flight local X requests (`AbortController`), cancels any open sign-in browser/window, posts directly to X's session logout endpoint (`POST https://x.com/i/api/1.1/account/logout.json`) to invalidate the session server-side on X, and removes the selected account locally even if offline. Other accounts remain connected.
   - Quitting Ditto Desktop (`before-quit`) immediately aborts all in-flight X actions and closes any sign-in window.
   - Signing out of Ditto or switching Ditto accounts (`desktop:clear-auth-session` / `onAccountSwitch`) disconnects, revokes best-effort, and wipes the local X vault.
5. **User-configurable safety controls (human-supervised AND autonomous agent modes)**:
   - **Write approval mode** (`writeApprovalMode`): defaults to **`always_ask`** (every post, reply, quote, repost, media upload, and DM opens an approval card showing exact text, media, and target). Users who explicitly want an agent to run an X account unattended can opt into **`allow_autonomous`** per local connection.
   - **Optional hardware-backed user presence** (`requireUserPresence`): defaults to **`false`** so bot/agent-run accounts can operate unattended when desired; users who want biometric confirmation before mutating X actions can toggle it **`true`** (uses macOS Touch ID via Electron `systemPreferences.promptTouchID` when available, failing closed if enabled on a device that cannot prompt).

---

## 2. Why Local `x.com` Browser Session (Instead of Typefully or Official OAuth 2.0 PKCE)

| Dimension                                                    | Typefully (Cloud Token Custody)                                | Official X OAuth 2.0 PKCE App                                                                                             | Ditto Desktop Local `x.com` Session (Chosen)                                                                                                                        |
| ------------------------------------------------------------ | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **X Developer App / API Cost**                               | Typefully owns a confidential X API app and pays X API fees.   | Requires a registered Public Client `client_id`; Ditto pays X API usage & risks `client_id` abuse from open-source forks. | **Zero X Developer App. Zero `client_id`. Zero X API fees.** Runs through the user's own `x.com` session (same model as Ditto's local Discord and Google Messages). |
| **Credential custody**                                       | Stored in Typefully's cloud DB (centralized breach target).    | Stored in device Keychain.                                                                                                | Stored **only** in the user's device Keychain (`safeStorage`). Zero rows in Ditto cloud.                                                                            |
| **Feature parity (X Premium long posts, PIN-encrypted DMs)** | Limited to official X API v2 endpoints (no PIN-encrypted DMs). | Limited to official X API v2 endpoints (no PIN-encrypted DMs).                                                            | **Full `x.com` parity**, including X Premium posts, media/SRT workflows, and X's PIN-protected encrypted DMs.                                                       |
| **Revocation & kill switch**                                 | Server-side disconnect; cloud jobs can race.                   | RFC 7009 revoke + local Keychain wipe.                                                                                    | Immediate `AbortController` kill + direct `POST https://x.com/i/api/1.1/account/logout.json` + removal of the selected session.                                     |

### Existing X Touchpoints in Ditto (Verified Baseline)

- **Sign in to Ditto with X**: Firebase Auth `TwitterAuthProvider` (`src/lib/authProviders.ts`, `desktop/browserSignInProviders.ts`) authenticates users into Ditto only; it does not capture an `x.com` web session or post on the user's behalf.
- **Read-only X search & link unfurl**: `search_x` (`backend/pkg/api/v2/chatv2-social-search-tools.go`), Desearch (`backend/pkg/services/search/desearch/`), and oEmbed (`backend/pkg/services/linkindex/unfurl.go`). Public read-only; zero user X credentials in backend.

---

## 3. Isolated Local Sign-In Architecture

```
Settings UI (Renderer)
  │  IPC: xLocalAuth.connect()  (no secrets in args or response)
  ▼
Electron Main Process (desktop/xLocalAuth.ts + desktop/xLocalSignIn.ts)
  ├─ 1. Verify safeStorage keychain is available (fail closed if unavailable / basic_text)
  ├─ 2. Primary: launch installed Chromium (Chrome/Edge/Brave/Vivaldi) in an isolated
  │     0700 temp `--user-data-dir` at `https://x.com/i/flow/login` (never touches daily profile)
  │     Fallback: isolated in-memory Electron BrowserWindow (allowXSignIn allowlist, zero permissions)
  ├─ 3. Watch cookies strictly for `auth_token` + `ct0` on `x.com` (`desktop/xLocalCookies.ts`)
  ├─ 4. Immediately close and wipe the temporary browser/partition
  ├─ 5. Resolve the connected `@handle` from x.com's GraphQL `viewerQuery`, then the REST 1.1
  │     account routes (all answer 404 as of 2026-12-10); if every lookup fails without X
  │     rejecting the session, connect under the numeric `twid` cookie id
  │     (strict X-only HTTPS host allowlist)
  ├─ 6. Seal `{ cookies }` + metadata + policy in `XLocalVault` (safeStorage)
  └─ 7. Return sanitized `XLocalConnectionStatus` (NO cookies) to Renderer
```

### Strict Egress Host Allowlist

Every outbound request from `XLocalAuthManager` passes `assertAllowedXWebUrl()`:

- Allowed HTTPS hosts ONLY: `x.com`, `api.x.com`, `upload.x.com`, `upload.twitter.com`.
- Any Ditto cloud host (`*.heyditto.ai`) or non-X host fails closed with `disallowed_host` before any socket opens.

---

## 4. Contract for Sibling Local X Features

Sibling threads implementing X write actions, X media uploads, and Tweet cards consume `XLocalAuthManager` strictly inside Electron main process (raw cookies never cross IPC or reach Ditto cloud):

- `executeAuthorizedXRequest(options)`:
  1. Verifies the session is connected and not stopped/disconnected.
  2. Validates the target URL against `ALLOWED_X_WEB_HOSTS`.
  3. If `options.mutating` is true and `policy.writeApprovalMode === "always_ask"`, requires `options.userApproved === true` (throws `approval_required` otherwise). When the user opts into `allow_autonomous`, mutating writes run unattended.
  4. If `options.mutating` is true and `policy.requireUserPresence` is enabled, runs OS user-presence verification (Touch ID) before sending. (Weakening either write-approval mode or user-presence protection via `updatePolicy` always requires out-of-renderer confirmation via Touch ID or a native OS dialog.)
  5. Attaches `Cookie: auth_token=...; ct0=...`, `x-csrf-token: <ct0>`, `x-twitter-auth-type: OAuth2Session`, `x-twitter-active-user: yes`, and the combined disconnect/quit `AbortSignal`.
- `getSessionPolicy()`: returns `{ requireUserPresence, writeApprovalMode }` so sibling approval gates know whether to present an approval card (`always_ask`, default) or permit unattended agent posting (`allow_autonomous`).

### Chat sees the connected account (`x_local_connected_accounts`)

Behind `FLAG_X_LOCAL_CONNECTED_ACCOUNTS` (OFF by default, requires `x_local_auth`):

- `src/desktop/XLocalChatAccountsController.tsx` (mounted in `FullApp` when the Desktop bridge exposes `xLocalAuth`) reads `xLocalAuthClient.status()` when the flag or signed-in account changes and when the window regains focus. `XLocalAuthPanel` also publishes every fresh status (connect, disconnect, policy change) through `noteXLocalStatusForChat`.
- `src/desktop/xLocalChatAccounts.ts` holds the result for that Ditto account only: `{app: "x", id, username, name}` per connected account (`xLocalConnectedAccountHints` in `src/lib/xLocalAuth.ts`). Profile image, policy and storage backend are not included, and no cookie ever reaches the renderer.
- The composer's @ Apps list shows one **X** entry (mention id `x-local`, never `x`/`twitter`, which are cloud toolkit slugs) naming every connected account.
- `promptLLMV2` sends `localConnectedAccounts` and the WebSocket/queued path sets the same key in message metadata (replacing any stale copy), so the backend's `list_connected_accounts` lists `device:x:<id>` accounts. See `backend/docs/x-local-auth.md`.
- Disconnecting in Settings → Connectors → X clears it at once; rename, disconnect and reconnect of a device account are refused in chat. Posting, replying and DMs stay approval-gated; Touch ID and the autonomous-action setting are unchanged.
- Desktop keeps one x.com session today (`status.account`). The hint list and the backend accept several accounts, and `xLocalConnectedAccountHints` reads a future `status.accounts` array.

---

## 5. Feature Flag

- **Flag key**: `x_local_auth` (`FLAG_X_LOCAL_AUTH` in `src/api/features.ts`, `FlagXLocalAuth` in `backend/pkg/services/featureflags/featureflags.go`), seeded **OFF** (`enabled = false, rollout_pct = 0`, zero overrides).
