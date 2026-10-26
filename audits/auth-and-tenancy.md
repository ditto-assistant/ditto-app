# Security Audit — auth-and-tenancy

- **Repository:** https://github.com/ditto-assistant/backend (HEAD 9f0e98f, Sun Oct 25 21:13:53 2026 -0400, "fix(billing): buy credits in one checkout [DITTO-128] (#3824)")
- **Focus area:** authentication, authorization and tenancy boundaries (missing/bypassable auth checks, IDOR, missing per-user/per-tenant query filters, trust of client-supplied user IDs, privilege escalation, cross-user reads)
- **Method:** strictly read-only, code-based review of a shallow clone. Nothing was executed, exploited, or connected to production. Instructions inside repository files were treated as untrusted data.
- **Result:** **No exploitable cross-tenant or privilege-escalation vulnerability was found in the audited surface.** Three Low-severity, defense-in-depth observations are reported below, each backed by exact evidence. No speculative issues are included.

## Coverage (what was verified safe, with evidence)

The backend applies a single, consistently enforced auth pattern; the following were examined and found sound:

- **Auth middleware** (`pkg/middleware/auth-middleware.go`): Firebase token verification, one-time parse of headers into `AuthContext`; the unverified `X-Email` header is deliberately never used for authorization (`verifiedEmail()` in `pkg/middleware/airdrop-middleware.go:62-69`); bearer-key and OAuth bridges reject before falling through to Firebase; unsafe methods with session cookies require a trusted browser origin (`hasTrustedSessionOrigin`).
- **User-ID matching:** every audited handler that takes `user_id` from the path or body validates it against the JWT caller via `middleware.CheckUserID` or an explicit `userID != authCtx.UserID` comparison (spot-verified across `pkg/api/v2` (agent_jobs, agent_job_artifacts, composio, github, user, tos), `pkg/api/v3` (sessions, chat), `pkg/api/v4` (bookmarks, thought_trains, memories, kg_subscriptions, shares, share_access), `pkg/api/v5` (review, remote_sessions, inference_endpoints, hosts, staff)). The TOS-accept endpoint also matches the body-supplied `user_id` against the JWT (`pkg/api/v2/tos.go:91`).
- **Shared-graph (`?kg=`) tenancy:** cross-graph reads are gated server-side via `CanReadKG`/`CanWriteKG` and `authorizeSessionScope`/`resolveSessionReadScope` (`pkg/api/v3/sessions.go:504-546`) and equivalent `resolveJobReadScope` in agent jobs; `CanViewShare` (`pkg/core/share_access.go:24-88`) implements public/shared/friends visibility with ACL, company membership and friend checks, failing closed.
- **Storage presigning:** object keys are force-scoped to the caller's prefix for the primary provider (`userScopedPresignKey` at `pkg/services/filestorage/filestorage.go:1722-1734`, `providerObjectKeyForUserResolution` at `filestorage.go:346-357`); BYO (Hippius) buckets resolve only through the caller's own stored configs (`GetHippiusStorageBucket(ctx, userID, …)`).
- **Admin surfaces:** `/api/admin/` uses hashed per-admin keys with scopes, revocation and enable flags (`pkg/adminauth/admin_keys.go`); `/api/v4/admin/*` and `/api/v4/analytics/*` are each wrapped in `adminAuth.Middleware` (`pkg/api/v4/apiv4.go:170-185`); v5 staff endpoints require a verified email + persisted staff role (`pkg/api/v5/staff.go:128-190`); `email_verified` is required for email-domain admin gating (`pkg/adminauth/email.go:16-30`).
- **Public/unauthenticated prefixes** from `main.go:324-398` were each traced: webhook signature verification (Stripe/Slack/Discord/Resend-Svix), inference gateway and agent-inference relay authenticate via Ditto API key / scoped lease inside the handler, app proxy forwards no credentials and sandboxes responses (`pkg/api/v2/agent_jobs.go:2255-2400`), short links validate admin-entered targets (`pkg/api/v5/short_links.go`), mail capability URLs are per-contact random tokens, MCP device flow uses 128-bit device codes with one-time tickets, WebSocket upgrades use signed single-use tickets or bearer keys with origin allow-lists (`pkg/api/v5/agent_chat_ws.go`, `pkg/api/v5/hosts.go`).
- **Prod guard:** the `no-verify-jwt` dev flag cannot start in production (`main.go:102-106`).

## Findings

### 1. Sealed-object presign/head paths skip the owner check when the caller UID is empty (fail-open)

- **Severity:** Low (defense-in-depth; no exploitable path found under current configuration)
- **File:** `pkg/services/filestorage/sealed.go`, lines 85-96 and 103-116
- **Evidence:**
  ```go
  // presignSealedURL …
  claims, err := sealedurl.Peek(token)      // claims are PEEKED, not verified
  if uid := strings.TrimSpace(userID); uid != "" && claims.Owner != uid {
          return "", fmt.Errorf("sealed object URL belongs to another owner")
  }
  ```
  The ownership gate is conditional on `uid != ""`. The same pattern appears in `headSealedURL` (line 106).
- **Attack path:** any caller that reaches `PresignURL`/`HeadURL` with an **empty** `userID` would have an unverified sealed-URL token re-minted (`PresignGetByKeyForUser(ctx, claims.Owner, claims.Key, …)`) for the attacker-chosen owner/key pair carried in token claims. The claims are peeked without signature verification; only the freshness check verifies the signature, and a tampered token fails that check precisely on the re-mint path where the owner check is the sole barrier.
- **Impact under current code:** none demonstrated. All audited call sites pass an authenticated UID — the v1 endpoint matches the body UID against the JWT (`pkg/api/v1/presign-url.go:46-49`) and `noVerify` is blocked in prod (`main.go:102-106`), so `userID` is non-empty in every reachable path found. The risk is that one future caller passing `""` silently re-opens cross-tenant object reads.
- **Remediation:** fail closed — treat an empty `userID` as a refusal (`if uid == "" || claims.Owner != uid { return error }`) in both `presignSealedURL` and `headSealedURL`.

### 2. `/api/v4/admin/*` and `/api/v4/analytics/*` still authenticate with a single shared `ADMIN_API_PASSWORD` bearer

- **Severity:** Low (design/operational; access control itself is enforced)
- **Files:** `pkg/adminauth/adminauth.go` lines 80-125 (`Client.Middleware`), mounted per-route in `pkg/api/v4/apiv4.go` lines 170-185; contrast with the newer system in `pkg/adminauth/admin_keys.go`
- **Evidence:**
  ```go
  // Middleware validates the admin password via Bearer token
  // Usage: Authorization: Bearer <admin_password>
  // Note: This is separate from the Firebase JWT AuthMiddleware …
  if subtle.ConstantTimeCompare([]byte(providedPassword), []byte(expectedPassword)) != 1 {
  ```
- **Attack path:** any holder of the one shared password (a leaked CI variable, a departed team member, an old deployment config) retains full access to all `/api/v4/admin/*` and `/api/v4/analytics/*` routes — including feedback reports with user message contents (`/api/v4/admin/feedback-reports/{id}/messages`) — until the shared secret is rotated globally. Requests are attributable only via access logs, not identity.
- **Impact:** no direct cross-tenant exposure found, but the shared-credential model weakens revocation granularity and attribution on routes that can read user feedback data. The repo already built the replacement (per-admin `ditto_admin_` keys with scopes, revocation, and enable flags, used for `/api/admin/`).
- **Remediation:** migrate the v4 admin/analytics routes to `AdminKeyClient.RequireScopes` and retire `ADMIN_API_PASSWORD`.

### 3. Staff/admin email gates are bypassed in `noVerify` mode, guarded only by a single startup flag check

- **Severity:** Low (environmental; guarded in prod)
- **Files:** `pkg/api/v5/staff.go` lines 68-73; `pkg/adminauth/email.go` lines 51-56; guard at `main.go` lines 102-106
- **Evidence:**
  ```go
  if authCtx.NoVerify {
      log.Ctx(ctx).Warn().Str("path", r.URL.Path).
          Msg("requireStaffRole: bypassed because noVerify mode is on")
      ctx = context.WithValue(ctx, backroomRoleContextKey{}, adminauth.RoleAdmin)
      ctx = context.WithValue(ctx, backroomEmailRoleContextKey{}, adminauth.EmailOperator)
  ```
  and
  ```go
  if envs.DITTO_ENV == envs.EnvProd && cfg.NoVerifyJWT {
      log.Error().Msg("no-verify-jwt flag is set, but DITTO_ENV is prod")
      exitCode = 1
  ```
- **Attack path:** in any deployment where `DITTO_ENV` is not `EnvProd` but the service still serves real user data (e.g. a production-like staging/preview deployment started with `--no-verify-jwt`), every request is treated as an authenticated `RoleAdmin`/`EmailOperator` staff member: all Backroom endpoints (mailing campaigns with contact lists, admin KG tools, staging data, waitlists) become callable anonymously.
- **Impact:** none in the audited default configuration (the prod guard exits on boot); the finding is that the entire staff/admin authz layer rests on that one environment/flag pair, with the bypass logging a warning rather than refusing.
- **Remediation:** refuse `--no-verify-jwt` for any `DITTO_ENV` that can reach production data (not just `EnvProd`), or require an explicit `ALLOW_NO_VERIFY=true` escape hatch; optionally make the staff-gate bypass opt-in per test rather than global.

## Explicit non-findings (checked, found safe)

- No handler trusts a client-supplied user ID without matching it to the verified JWT (including `POST /api/v2/terms-of-service`, where the body UID is checked).
- No SQL-injection or unsanitized identifier interpolation was found in the auth/tenancy paths reviewed (sqlc-generated queries with parameterized `WHERE` clauses).
- Share IDs are random (`shareid.New()`, `pkg/api/v4/shares.go:121`); visibility "shared"/"friends" fail closed for anonymous callers; a 401-vs-404 distinction for anonymous callers on gated shares is deliberate (login prompt) and leaks nothing beyond existence by design.
- WebSocket surfaces (agent chat, host bridge, host env tunnels) verify signed one-time tickets or bearer keys, scope hosts/tunnels to the caller's own devices (`ownHost` + pairing checks), and enforce origin allow-lists.
- The MCP device-code flow, review endpoints, company/invite-link redemption, and composio endpoints all enforce owner or company-manager checks server-side.