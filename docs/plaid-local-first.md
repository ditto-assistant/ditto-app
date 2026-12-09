# Plaid Local-First Financial Data in Ditto — Design Doc (Approval Gate)

- **Status**: Draft — **Awaiting Peyton's approval for the minimal stateless server pass-through path before any backend endpoints or migrations are built.**
- **Feature Flag**: `plaid_local_first` (**OFF by default**, `rollout_pct = 0`, fails closed).
- **Scope**: **Read-only** bank accounts, balances, and recent transactions (`products: ["transactions"]` only). **No payments, no transfers, no ACH routing/account-number extraction (`auth` excluded), no money movement.**
- **Explicit Exclusion**: Do **not** use Composio (`composio:plaid`). Composio stores bank OAuth/Plaid access tokens on third-party cloud infrastructure, which violates Ditto's device-only security model.

---

## 1. Verified Plaid API Constraints

Verified directly from Plaid's official OpenAPI specification (`plaid/plaid-openapi@master/2020-09-14.yml`, version `2020-09-14_1.822.2`):

- **Base URLs**: `https://production.plaid.com`, `https://sandbox.plaid.com`.
- **Authentication scheme**: Every Plaid REST endpoint requires application credentials (`PLAID-CLIENT-ID` + `PLAID-SECRET` headers/body, or OAuth2 `client_credentials` at `https://api.plaid.com/oauth2/apiv2/token` which also requires `client_secret`). **Plaid does NOT support a public-client PKCE flow without `PLAID-SECRET`.**
- **Exact endpoints used (read-only + lifecycle)**:
  1. `POST /link/token/create` — creates a short-lived `link_token` (default 4h TTL) scoped strictly to `products: ["transactions"]` (read-only) with an opaque non-PII `client_user_id` and `hosted_link` config for Desktop/Mobile browser Link.
  2. `POST /link/token/get` — retrieves Hosted Link session completion (`public_token`) if not returned via redirect callback.
  3. `POST /item/public_token/exchange` — exchanges a single-use `public_token` for `{ access_token, item_id }`. Requires `client_id` + `secret`.
  4. `POST /transactions/sync` — incremental cursor-based transaction sync (`added`, `modified`, `removed`, `next_cursor`, `has_more`, `accounts`). Requires `client_id` + `secret` + `access_token`.
  5. `POST /accounts/get` — free cached account metadata and balances (`account_id`, `name`, `official_name`, `mask`, `type`, `subtype`, `balances`; **no** full account numbers or routing numbers). Requires `client_id` + `secret` + `access_token`. _(Optional paid real-time endpoint: `POST /accounts/balance/get`, not enabled in v1.)_
  6. `POST /item/remove` — revokes the Plaid Item, invalidates `access_token`, and ends subscription billing. Requires `client_id` + `secret` + `access_token`.

### Critical Architectural Consequence (Why Approval Is Required)

Because `ditto-app` is open-source client software running on user devices, Ditto's production `PLAID-SECRET` **cannot** be embedded in the desktop or mobile binary. Therefore there are two transport modes:

1. **Mode A — Minimal Stateless Zero-Persistence Backend Pass-Through (Standard Users — Awaiting Approval)**:
   - Ditto backend holds **only** `PLAID-CLIENT-ID` and `PLAID-SECRET` in GCP Secret Manager (`cfg/secr`).
   - Backend exposes 4 minimal, authenticated, flag-gated (`plaid_local_first`), **zero-persistence, zero-log** endpoints under `/api/v5/plaid/*`:
     - `POST /api/v5/plaid/link-token` → calls `/link/token/create`, returns `{ link_token, expiration }`.
     - `POST /api/v5/plaid/exchange` → accepts `{ public_token }`, injects `client_id` + `secret` in RAM, calls `/item/public_token/exchange`, returns `{ access_token, item_id }` with `Cache-Control: no-store`, immediately drops from RAM.
     - `POST /api/v5/plaid/sync` → accepts `{ access_token, cursor?, count? }`, injects `client_id` + `secret` in RAM, calls `/transactions/sync` (and `/accounts/get`), streams response back with `Cache-Control: no-store`, immediately drops from RAM.
     - `POST /api/v5/plaid/item/remove` → accepts `{ access_token }`, injects `client_id` + `secret` in RAM, calls `/item/remove`, returns `{ removed: true }`, immediately drops from RAM.
   - **Honest security trade-off**: Ditto cloud stores **zero** Plaid tokens, `item_id`s, bank names, account numbers, balances, or transactions at rest (zero Postgres tables, zero Redis cache, zero River jobs, zero logs/traces). However, because Plaid mandates `PLAID-SECRET` on every call, `access_token` and transaction payloads **traverse Ditto backend RAM for the duration of a single HTTPS request**.
2. **Mode B — Direct Device-to-Plaid (BYO Plaid Sandbox/Dev Credentials — Zero Cloud Transit, Already Supported Locally)**:
   - A user with their own Plaid `client_id` + `secret` (e.g., Sandbox testing or personal Limited Production credentials) stores them in their OS Keychain alongside `access_token`.
   - The device calls `https://sandbox.plaid.com` or `https://production.plaid.com` directly for all 5 endpoints. **Zero bytes ever touch Ditto cloud, even in RAM.**

---

## 2. Data Flow Diagram

```mermaid
flowchart TD
    subgraph Device["User Device (Ditto Desktop / Mobile — Local-First Boundary)"]
        UI["Settings → Connectors → Plaid (Local)\nHidden when plaid_local_first is OFF\nShows: 'Data stays on this device'"]
        Link["Plaid Link (System Browser / Hosted Link\nor Native Mobile Link SDK)"]
        Svc["On-Device Plaid Service\n(desktop/plaidLocalService.ts)\nStrict HTTPS allowlist"]
        Vault["OS Keychain Wrapper\n(macOS Keychain / Windows DPAPI / Linux Secret Service /\niOS Keychain ThisDeviceOnly / AndroidKeyStore)\nSeals: access_token, item_id, 32-byte DEK, optional BYO creds"]
        DB["Encrypted Local SQLite\n(userData/plaid-local/plaid.sqlite)\nAES-256-GCM per row via Keychain DEK\nStores: accounts, transactions, sync cursor,\noptional local-only embeddings"]
        Tool["Read-Only On-Device Agent Tool\nplaid_local_accounts_and_transactions\nReturns redacted summary (no tokens, no full acct #)"]
    end

    subgraph Cloud["Ditto Backend (Mode A ONLY — Awaiting Approval; Zero Persistence)"]
        Relay["Stateless RAM-Only Pass-Through\n/api/v5/plaid/{link-token,exchange,sync,item/remove}\nInjects PLAID-CLIENT-ID + PLAID-SECRET from GCP Secret Manager\nCache-Control: no-store · No DB · No Redis · No Body/Error Logs"]
    end

    subgraph Plaid["Plaid API (HTTPS)"]
        PlaidAPI["sandbox.plaid.com / production.plaid.com\n/link/token/create · /item/public_token/exchange\n/transactions/sync · /accounts/get · /item/remove"]
    end

    subgraph LLM["ZDR Model Provider (Optional Synthesis)"]
        ZDR["ZDR-Protected Provider Only\n(zero_data_retention=true)\nMinimum redacted text · Response NOT stored in cloud"]
    end

    UI -->|"1. Connect Bank (no secrets over IPC)"| Svc
    Svc -->|"2a. Mode A: link-token (opaque user id)"| Relay
    Svc -->|"2b. Mode B: direct /link/token/create"| PlaidAPI
    Relay -->|"Inject client_id + secret (RAM only)"| PlaidAPI
    Svc -->|"3. Launch Plaid Link with link_token"| Link
    Link -->|"4. User signs in directly at bank → public_token"| Svc
    Svc -->|"5a. Mode A: exchange public_token (RAM only)"| Relay
    Svc -->|"5b. Mode B: direct /item/public_token/exchange"| PlaidAPI
    Svc -->|"6. Seal access_token + item_id + DEK"| Vault
    Svc -->|"7. Sync /transactions/sync + /accounts/get"| Relay
    Svc -->|"8. Atomic AES-256-GCM commit"| DB
    Tool -->|"9. Decrypt & filter locally"| DB
    Tool -.->|"10. Optional minimal redacted context (zdrRequired=true)"| ZDR
    UI -->|"11. One-tap Disconnect"| Svc
    Svc -->|"12. /item/remove + wipe DB + clear Vault"| Vault
    Svc -->|"12b. Unlink sqlite + wal + shm"| DB
```

---

## 3. Which Step Runs Where

| Step                                                  | Execution Location                                                                                                                                                              | Network Calls                                            | Persistence                                                                            |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Feature flag evaluation (`plaid_local_first`)         | Backend flag table + Client `useFeature`                                                                                                                                        | `GET /api/v5/features` (boolean only)                    | Flag row only (OFF by default, 0 overrides)                                            |
| Mint `link_token`                                     | Mode A: Backend RAM / Mode B: Device                                                                                                                                            | `POST /link/token/create` (`products: ["transactions"]`) | **None**                                                                               |
| Bank login & consent (Plaid Link)                     | User's device (Hosted Link in browser / native SDK)                                                                                                                             | Directly to Plaid + user's bank                          | **None** (short-lived `public_token` in RAM)                                           |
| Exchange `public_token` → `access_token`              | Mode A: Backend RAM pass-through / Mode B: Device                                                                                                                               | `POST /item/public_token/exchange`                       | **Device OS Keychain only** (zero cloud storage)                                       |
| Sync transactions & accounts                          | Initiated & paginated by Device (Mode A relays through RAM; Mode B direct)                                                                                                      | `POST /transactions/sync`, `POST /accounts/get`          | **Device AES-256-GCM SQLite only** (atomic per sync; prior cache preserved on failure) |
| Local embeddings (optional future phase)              | User's device                                                                                                                                                                   | None (local model)                                       | **Device encrypted SQLite only**                                                       |
| Agent query (`plaid_local_accounts_and_transactions`) | User's device                                                                                                                                                                   | None (reads local encrypted SQLite)                      | **None**                                                                               |
| LLM answer synthesis (when user asks about finances)  | ZDR-protected LLM provider only (`zero_data_retention: true`, see `pkg/api/v5/openrouter_models.go:41,512`, `pkg/api/v5/provider_models.go:502`, `pkg/api/v5/gm_models.go:257`) | Minimum redacted financial text over TLS                 | **Not stored in cloud memories or cloud DB**                                           |
| One-tap Disconnect & Revoke                           | Device (Mode A relays `/item/remove` in RAM; Mode B direct)                                                                                                                     | `POST /item/remove`                                      | **Deletes OS Keychain vault + unlinks SQLite/WAL/SHM files**                           |

---

## 4. Secret Placement Matrix

| Secret / Sensitive Value                                  | Where It Lives                                    | Protection at Rest                                                                                                                                                                    | Ever Sent to Ditto Cloud?                                                                 |
| --------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Ditto `PLAID-CLIENT-ID` & `PLAID-SECRET` (Mode A)         | GCP Secret Manager + Backend RAM                  | GCP IAM / Secret Manager (`cfg/secr`)                                                                                                                                                 | N/A (app-level credential, never in client binary)                                        |
| User `access_token` & `item_id`                           | Device OS Keychain (`desktop/plaidLocalVault.ts`) | Electron `safeStorage` (macOS Keychain / Windows DPAPI / Linux Secret Service; fail-closed on `basic_text`) / iOS Keychain `AfterFirstUnlockThisDeviceOnly` / AndroidKeyStore AES-GCM | **Mode B: Never.** **Mode A: Transient TLS request RAM only, never persisted or logged.** |
| Local SQLite Data Encryption Key (DEK, 256-bit)           | Device OS Keychain (`desktop/plaidLocalVault.ts`) | Sealed inside OS Keychain envelope                                                                                                                                                    | **Never**                                                                                 |
| User's optional BYO Plaid `client_id` & `secret` (Mode B) | Device OS Keychain (`desktop/plaidLocalVault.ts`) | Sealed inside OS Keychain envelope                                                                                                                                                    | **Never**                                                                                 |
| Accounts, masks, balances, transactions, sync cursor      | Device `<userData>/plaid-local/plaid.sqlite`      | AES-256-GCM per row with random 96-bit IV + table/id AAD; `0o700` dir / `0o600` file; symlink refused                                                                                 | **Never** (raw cache stays on device)                                                     |
| Full bank account numbers / routing numbers               | **Nowhere**                                       | Never requested (`auth` product is excluded) and stripped if ever present                                                                                                             | **Never**                                                                                 |
| Plaid `public_token` / `link_token`                       | Ephemeral RAM only during Link handshake          | Discarded immediately after exchange or cancel                                                                                                                                        | Mode A: single RAM exchange only; never stored                                            |

---

## 5. What Is Stored Locally vs. What Is Never Stored

- **Stored locally (encrypted at rest)**:
  - `accounts`: `account_id`, `name`, `official_name`, `mask` (last 2–4 digits only), `type`, `subtype`, `balances` (`current`, `available`, `limit`, `iso_currency_code`).
  - `transactions`: `transaction_id`, `account_id`, `date`, `amount`, `iso_currency_code`, `name`, `merchant_name`, `category`, `pending`.
  - `sync_state`: `cursor`, `last_synced_at`, `last_sync_attempt_at`, `last_sync_error_code` (non-sensitive enum only).
- **Never stored locally or in cloud**:
  - Bank login credentials (handled exclusively inside Plaid Link).
  - Full bank account numbers or ACH routing numbers.
  - Plaintext `access_token`, `item_id`, institution names, balances, or transaction text on disk or in logs.
- **Never stored in Ditto cloud**:
  - Zero Postgres tables/columns for Plaid user tokens, items, accounts, balances, or transactions.
  - Zero Redis/cache entries, zero River job payloads, zero Datadog/JSON log fields, zero Sentry breadcrumbs, zero cloud memory ingestion of financial rows.

---

## 6. Revocation & Sign-Out Path

1. **User clicks "Disconnect bank" (one-tap)**:
   - Immediately increments revocation generation and aborts all in-flight Link or sync `AbortController`s.
   - Calls `POST /item/remove` with the connection's `access_token` so Plaid invalidates the token and stops subscription billing.
   - **Unconditionally** destroys the local encrypted SQLite database (`plaid.sqlite`, `plaid.sqlite-wal`, `plaid.sqlite-shm`) and clears the OS Keychain vault (`plaid-vault.json`), even if `/item/remove` fails due to offline/network errors.
   - Zeroes in-memory buffers and surfaces a clear status notice: either confirming remote Plaid revocation or instructing the user that local data is wiped and they can also revoke at `https://my.plaid.com/`.
2. **Ditto account switch / sign-out (`desktop:clear-auth-session` / `onAccountSwitch`)**:
   - Aborts in-flight work, makes a bounded best-effort `POST /item/remove` call (3s timeout) so Plaid Items are not orphaned and billed, and unconditionally wipes the local vault + encrypted SQLite database so a second user signing into the same computer never sees the prior user's financial cache.
3. **App quit (`before-quit`)**:
   - Aborts in-flight requests cleanly and closes the SQLite handle without leaking secrets.

---

## 7. Threat Model & Mitigations

| Threat                                                         | Mitigation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Ditto cloud database / backup / log breach**                 | Zero financial tables, zero Plaid tokens at rest, zero financial fields logged. An attacker with full Postgres + log access obtains zero user bank tokens or transactions.                                                                                                                                                                                                                                                                                                                                                                                |
| **Compromised renderer / XSS in Electron WebView**             | `access_token`, `item_id`, `DEK`, and BYO Plaid credentials stay strictly inside the Electron main process (`desktop/plaidLocalService.ts`) and never cross IPC; `trustedSender` verifies every IPC call. **Residual risk:** `desktop:plaid-local:query` returns decrypted account names, `officialName`, merchant names, amounts, and up to 500 transactions to the trusted renderer origin so the UI can display them; an XSS running in the trusted renderer origin can read the decrypted local cache (though never extract Plaid tokens or the DEK). |
| **Disk forensics / local malware reading `userData`**          | Vault secrets (`access_token`, `item_id`, `DEK`, bank labels) are sealed with OS Keychain (`safeStorage`); SQLite rows are individually AES-256-GCM encrypted with the Keychain-sealed DEK; `0o700`/`0o600` permissions; symlink refusal; fails closed on Linux `basic_text` or missing keyring.                                                                                                                                                                                                                                                          |
| **Accidental secret leakage to logs, PRs, or non-Plaid hosts** | Strict HTTPS host allowlist (`sandbox.plaid.com`, `production.plaid.com`, or approved `/api/v5/plaid/*` path only). Error sanitizer strips tokens/identifiers and maps failures to fixed non-sensitive error codes. Unit tests assert zero token/account leakage across fetch, IPC, logs, and disk bytes.                                                                                                                                                                                                                                                 |
| **Web browser deployment (no OS Keychain)**                    | Web client fails closed (`unsupported_web`), refuses connection, and never writes tokens or transactions to `localStorage`, `sessionStorage`, or IndexedDB.                                                                                                                                                                                                                                                                                                                                                                                               |
| **Compromised Ditto backend RAM (Mode A residual risk)**       | **Explicit trade-off**: Because Plaid requires `PLAID-SECRET` on every API call, Mode A necessarily passes `access_token` and sync JSON through backend RAM for one request. Mitigations: dedicated minimal handler with zero request/response body logging, `Cache-Control: no-store`, strict response-size bounds, and zero middleware buffering/tracing on `/api/v5/plaid/*`. Users requiring zero cloud transit even in RAM can use Mode B (BYO Plaid credentials).                                                                                   |
| **Partial/failed sync corrupting local cache**                 | `/transactions/sync` pages are buffered until `has_more === false` and committed inside a single SQLite `BEGIN IMMEDIATE ... COMMIT` transaction. Any error rolls back, keeps the prior cache intact, and reports `cachePreserved: true`.                                                                                                                                                                                                                                                                                                                 |
| **Unintended money movement**                                  | Only `products: ["transactions"]` is ever requested. No `auth`, `transfer`, `payment_initiation`, or write endpoints exist in the client or server design.                                                                                                                                                                                                                                                                                                                                                                                                |

---

## 8. Approval Gate Before Server-Touching Implementation

**Ready now (local-only PR in `ditto-app`, behind `plaid_local_first` OFF by default)**:

- `desktop/plaidLocalVault.ts` (OS Keychain wrapper + DEK management)
- `desktop/plaidLocalStore.ts` (AES-256-GCM encrypted local SQLite store)
- `desktop/plaidLocalService.ts` (device-side Plaid Link, sync engine, read-only local agent tool, disconnect/revoke)
- `desktop/preloadPlaidLocal.ts`, `src/lib/plaidLocal.ts`, `src/components/modals/Settings/PlaidLocalPanel.tsx` (UI scaffolding behind `FLAG_PLAID_LOCAL_FIRST`)
- Unit & security-invariant tests

**Waiting on Peyton's approval before building in `backend`**:

1. Approve **Mode A** (minimal stateless RAM-only pass-through endpoints `/api/v5/plaid/{link-token,exchange,sync,item/remove}` using GCP Secret Manager `PLAID_CLIENT_ID` / `PLAID_SECRET`, zero DB tables, zero logs, `Cache-Control: no-store`) — or tell us if you want **Mode B only** (BYO credentials, zero server endpoints).
2. Confirm Plaid environment credentials (`PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_ENV=sandbox|production`) and Hosted Link redirect URI configuration in Plaid Dashboard before enabling `plaid_local_first` for testing.
3. Confirm whether mobile (iOS Keychain / AndroidKeyStore + native Plaid Link SDK) should follow in Phase 2 after Desktop Mode A/B approval.
