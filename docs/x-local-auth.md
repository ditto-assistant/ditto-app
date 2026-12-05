# X Local Auth (Device-Only OAuth 2.0 PKCE)

Status: **Flagged OFF by default** (`x_local_auth`).

## 1. Goal & Security Model

Let a user connect their own X account from the open-source Ditto desktop or mobile app so Ditto can act on their behalf (drafting, posting, replying, reposting, quoting, uploading media, and sending DMs — each behind an explicit approval card) while keeping **every X credential strictly on the user's device**.

This implements Ditto's device-only credential model:

1. **Zero cloud token custody**: No X OAuth access token, refresh token, authorization code, or PKCE `code_verifier` ever leaves the user's device or is sent to, logged by, or stored in Ditto cloud (`backend`, Postgres, Redis, or cloud logs).
2. **OS-backed secure storage only**:
   - **macOS / Windows / Linux (Ditto Desktop / Electron)**: Electron `safeStorage` (macOS Keychain, Windows DPAPI, Linux Secret Service / KWallet) via `desktop/xLocalVault.ts`. Fails closed when encryption is unavailable or Linux falls back to `basic_text` — never writes plaintext tokens to disk.
   - **iOS (Capacitor)**: Native Keychain Services (`SecItemAdd` / `SecItemCopyMatching` / `SecItemDelete`) with `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` (excluded from iCloud / device backups) via `ios/App/App/DittoXLocalAuthPlugin.swift`.
   - **Android (Capacitor)**: Android `KeyStore` AES-256-GCM key (`AndroidKeyStore`, device-bound, non-exportable) encrypting a private storage envelope via `android/app/src/main/java/ai/omniaura/ditto/DittoXLocalKeystore.java` and `DittoXLocalAuthPlugin.java`.
   - **Hosted Web Browser**: Intentionally unsupported for storing X user tokens. The UI directs web users to connect X from Ditto Desktop or Ditto Mobile rather than storing bearer tokens in `localStorage`/`IndexedDB` or proxying through Ditto cloud.
3. **Strict process / bridge isolation**:
   - On Desktop, raw tokens live exclusively inside the Electron main process. The preload bridge (`desktop/preloadXLocalAuth.ts`) exposes only sanitized status metadata (`connected`, `@username`, display name, granted scopes, human-readable capabilities, expiry timestamp, storage backend) and lifecycle actions (`connect`, `cancel`, `disconnect`). Raw tokens never cross IPC to the renderer.
   - On iOS and Android, token exchange, refresh, profile lookup, and revocation run inside the native Swift / Java Capacitor plugin directly against `https://api.x.com`. Raw tokens never cross the Capacitor WebView bridge to JavaScript.
4. **Immediate revocation & kill switch**:
   - One-tap **Disconnect X** immediately aborts all in-flight local X requests, cancels any pending OAuth flow, revokes both `refresh_token` and `access_token` directly with X (`POST https://api.x.com/2/oauth2/revoke`), and unconditionally deletes the local Keychain / Keystore / vault record (even if offline).
   - Quitting Ditto Desktop (`before-quit`) immediately aborts any in-flight X actions and closes any local loopback listener.
   - Signing out of Ditto or switching Ditto accounts (`desktop:clear-auth-session` / `onAccountSwitch`) disconnects and wipes the local X session immediately.
5. **Approval-gated writes**: Connecting X grants local API authorization, never autonomous posting. Every write action (post, reply, quote, repost, DM, media upload) is executed by sibling modules through an explicit user approval card showing the exact text, media, and target.

---

## 2. Existing X Capabilities in Ditto (Verified Baseline)

Before this change, Ditto has two separate X touchpoints — neither allows posting on a user's behalf:

| Surface                            | Existing Implementation                                                                                                                                                                                                        | What It Does                                                                                                             | Why It Cannot Post for the User                                                                                                         |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| **Sign in to Ditto with X**        | `src/lib/authProviders.ts` (`TwitterAuthProvider`), `desktop/browserSignInProviders.ts`, `src/screens/DesktopSignInHandoff.tsx`, `backend/pkg/services/githubidentity/githubidentity.go`                                       | Authenticates the user into Firebase Auth (`twitter.com` provider ID) so they can sign in to Ditto.                      | Produces a one-time Firebase sign-in credential only; does not request X API v2 OAuth 2.0 write scopes or persist a device X API token. |
| **Read-only X search & link read** | `backend/pkg/api/v2/chatv2-social-search-tools.go` (`search_x`), `backend/pkg/services/search/desearch/desearch-search.go`, `backend/pkg/services/linkreader/desearch/desearch.go`, `backend/pkg/services/linkindex/unfurl.go` | Public X search (`GET /twitter`), public status unfurl (`GET /twitter/post`), and oEmbed (`publish.twitter.com/oembed`). | Read-only public data through Desearch / public oEmbed; no user X token and no write capabilities.                                      |

---

## 3. Comparison: Typefully vs. Ditto Local-First Auth

| Dimension                                 | Typefully (Cloud Token Custody)                                                                    | Ditto (Device-Only Local Auth)                                                                                                                                                                                  |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **OAuth client type**                     | Confidential server-side web app (`client_id` + `client_secret` on Typefully servers).             | Public native client using OAuth 2.0 PKCE (`S256`) with **no embedded `client_secret`** (RFC 8252).                                                                                                             |
| **Redirect & token exchange**             | X redirects to Typefully's backend callback URL; Typefully's server exchanges the code for tokens. | X redirects locally to `http://127.0.0.1:<port>/callback` (Desktop) or `ai.omniaura.ditto://x/callback` (Mobile); the **device** exchanges the code directly with `https://api.x.com/2/oauth2/token`.           |
| **Token storage**                         | Stored in Typefully's cloud database (encrypted at rest by server-managed keys).                   | Stored **only** in the user's device Keychain / Android KeyStore / Electron `safeStorage`. Ditto cloud has zero rows and zero access.                                                                           |
| **Compromise blast radius**               | A cloud DB/key compromise exposes every connected customer's X posting token simultaneously.       | No central token database exists to breach. Each token is isolated to one physical device's OS keychain.                                                                                                        |
| **Revocation & kill switch**              | Requires trusting a cloud job/endpoint; queued cloud jobs can race with disconnect.                | Local disconnect immediately aborts in-flight device requests, calls `POST https://api.x.com/2/oauth2/revoke` from the device, and wipes the OS keychain entry. Quitting the app stops all actions immediately. |
| **Tradeoff (scheduled background posts)** | Server can publish while the user's laptop/phone is powered off.                                   | Actions run only while the user's own Ditto device is awake and explicitly approves the action (a deliberate security-over-cloud-custody tradeoff).                                                             |

---

## 4. OAuth 2.0 PKCE Architecture

### Endpoints (Strict Host Allowlist)

Every outbound network request from the X local auth module is checked by an explicit HTTPS host allowlist (`api.x.com` for OAuth/users; `upload.x.com` allowed for sibling media upload). Any URL targeting Ditto cloud (`*.heyditto.ai`) or any non-X host fails closed before a socket opens.

- **Authorization**: `https://x.com/i/oauth2/authorize`
- **Token exchange & refresh**: `https://api.x.com/2/oauth2/token`
- **Token revocation (RFC 7009)**: `https://api.x.com/2/oauth2/revoke`
- **Connected profile lookup**: `https://api.x.com/2/users/me?user.fields=profile_image_url,username,name`

### Desktop Flow (Electron Main Process)

```
Settings UI (Renderer)
  │  IPC: xLocalAuth.connect()  (no secrets in args or response)
  ▼
Electron Main Process (desktop/xLocalAuth.ts)
  ├─ 1. Verify safeStorage keychain is available (fail closed if unavailable / basic_text)
  ├─ 2. Generate 64-byte code_verifier, S256 code_challenge, 32-byte state
  ├─ 3. Bind single-use HTTP loopback listener on 127.0.0.1:<port>/callback
  ├─ 4. Open system browser -> https://x.com/i/oauth2/authorize?response_type=code&...
  │     (user signs in and consents directly on x.com)
  ├─ 5. Receive GET /callback?code=...&state=... locally
  │     • timingSafeEqual(state)
  │     • single-use claim, 5-minute timeout, Cache-Control: no-store
  ├─ 6. Direct POST https://api.x.com/2/oauth2/token (code + code_verifier + client_id)
  │     • code_verifier discarded immediately in finally block
  ├─ 7. Direct GET https://api.x.com/2/users/me (Bearer access_token)
  ├─ 8. Seal { accessToken, refreshToken, expiresAt, scopes, account } in XLocalVault (safeStorage)
  └─ 9. Return sanitized XLocalConnectionStatus (NO tokens) to Renderer
```

### Mobile Flow (Capacitor iOS & Android)

- **iOS (`DittoXLocalAuthPlugin.swift`)**:
  - Generates PKCE `code_verifier`, `S256` `code_challenge`, and `state` natively in Swift (`SecRandomCopyBytes` + `CryptoKit.SHA256`).
  - Launches `ASWebAuthenticationSession` with `callbackURLScheme: "ai.omniaura.ditto"` (`ai.omniaura.ditto://x/callback`).
  - Verifies `state`, exchanges `code` + `code_verifier` directly via `URLSession` against `https://api.x.com/2/oauth2/token`, fetches `/2/users/me`, and persists the JSON token envelope in iOS Keychain (`kSecClassGenericPassword`, `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`).
  - Returns only sanitized status JSON to the WebView.
- **Android (`DittoXLocalAuthPlugin.java` + `DittoXLocalKeystore.java`)**:
  - Registers `ai.omniaura.ditto://x/callback` intent filter in `AndroidManifest.xml`.
  - Generates PKCE `code_verifier`, `S256` `code_challenge`, and `state` natively using `SecureRandom` + `MessageDigest("SHA-256")`.
  - Launches system browser / Custom Tab to `https://x.com/i/oauth2/authorize`, intercepts the `ai.omniaura.ditto://x/callback` intent in `handleOnNewIntent`, verifies `state`, exchanges tokens directly against `https://api.x.com/2/oauth2/token`, and seals them with an `AndroidKeyStore` AES-256-GCM key (`DittoXLocalKeystore`).
  - Returns only sanitized status JSON to the WebView.

### Requested Scopes & User-Visible Capabilities

| X OAuth 2.0 Scope          | Capability Shown in Settings UI                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------ |
| `users.read`, `tweet.read` | Read your X profile, handle, and posts                                                     |
| `tweet.write`              | Publish posts, replies, quotes, and reposts — **always requires your approval card first** |
| `media.write`              | Upload images, GIFs, and video with your approved posts                                    |
| `dm.read`, `dm.write`      | Send approval-gated direct messages (DMs are never copied into Ditto cloud memory)         |
| `offline.access`           | Keep your local connection signed in by refreshing tokens directly from this device        |

---

## 5. Disconnect, Revocation & Kill-Switch Lifecycle

1. **User clicks "Disconnect X" (one tap)**:
   - Increments monotonic `sessionGeneration` and aborts the active `AbortController` immediately (stopping any in-flight local X HTTP call).
   - Cancels any pending OAuth browser handoff and closes any open loopback socket.
   - Reads the local vault, then sends RFC 7009 revocation requests directly to `https://api.x.com/2/oauth2/revoke` (`token_type_hint=refresh_token` first, then `token_type_hint=access_token`) using `client_id`.
   - Unconditionally deletes the local vault / Keychain / KeyStore entry in `finally`, even if X cannot be reached.
   - Surfaces whether remote revocation succeeded (`revokedRemotely: true`) or if only local deletion succeeded due to offline/network error (prompting the user they can also revoke in X's Connected Apps settings).
2. **App Quit (`before-quit`)**: Aborts all active X requests and closes any pending loopback listener immediately; no background daemon retains X access after the app exits.
3. **Ditto Sign-Out / Account Switch**: Triggers `clearForSignOut()` to abort active X actions, revoke best-effort, and wipe the local vault so another Ditto account on the same machine never inherits a prior user's X session.

---

## 6. Contract for Sibling Local X Features

Sibling threads implementing X write actions, X media uploads, and Tweet cards consume the local auth boundary **without ever reading raw tokens in the renderer or backend**:

- **Desktop main process**: Import `XLocalAuthManager.executeAuthorizedXRequest(...)` (or the instance exposed inside `desktop/main.ts`). It:
  1. Verifies the session is connected and not stopped/disconnected.
  2. Asserts the target URL is on `https://api.x.com` or `https://upload.x.com`.
  3. Refreshes the access token directly with X if within 60 seconds of expiry and re-seals the rotated tokens in `XLocalVault`.
  4. Executes the request with `Authorization: Bearer <token>` and a combined `AbortSignal` bound to the disconnect/quit kill switch.
  5. Returns status + response body without ever exposing the bearer token to callers or logs.
- **Mobile native plugins**: Future write/media actions add native plugin methods that read the Keychain / KeyStore token inside Swift / Java and call `https://api.x.com` / `https://upload.x.com` directly, keeping tokens out of the WebView JS heap.

---

## 7. Configuration & Feature Flag

- **Feature flag**: `x_local_auth` (`FLAG_X_LOCAL_AUTH` in `src/api/features.ts` and `FlagXLocalAuth` in `backend/pkg/services/featureflags/featureflags.go`), seeded **OFF** (`enabled = false, rollout_pct = 0`, zero overrides).
- **X Developer Portal App Settings (required before enabling)**:
  - App type: **Native App (Public Client)** with **OAuth 2.0 PKCE** enabled (no `client_secret`).
  - Callback URIs:
    - Desktop loopback: `http://127.0.0.1/callback` (or configured `DITTO_X_OAUTH_LOOPBACK_PORT` exact URI `http://127.0.0.1:<port>/callback` if X's portal requires a fixed port).
    - Mobile custom scheme: `ai.omniaura.ditto://x/callback`.
  - Public client ID injected via `VITE_X_OAUTH_CLIENT_ID` / `DITTO_X_OAUTH_CLIENT_ID` (public identifier, never a secret).
