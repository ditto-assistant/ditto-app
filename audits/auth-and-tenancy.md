# Auth & Tenancy Audit — ditto-assistant/backend

- **Commit audited (HEAD, read-only):** `f9768d1e0da882cddcfc7d06be8b3f5ea91d6af3` (2026-10-25, "fix(inference): keep sessions through app outages [DITTO-1471] (#3826)")
- **Scope:** authentication, authorization, tenancy boundaries — missing/bypassable auth checks, IDOR, missing per-user/tenant filters, client-supplied user IDs, privilege escalation.
- **Method:** read-only source review of a shallow clone (50 commits; full history not reviewed). All citations re-verified at this exact SHA. No exploitation, no commits/PRs to the audited repo, no production access.

## Overall verdict

**No exploitable cross-tenant, IDOR, or privilege-escalation finding.** Three Low, defense-in-depth findings below. Verified controls this pass: Firebase JWT middleware with bearer-key/OAuth bridges fail closed; every `r.PathValue("user_id")` handler (repo-wide sweep) either `CheckUserID`s the path value against the verified JWT or is admin-key/scope-gated (only exception found: `pkg/api/admin/org_members.go:207`, which is behind `scope(ScopeOrgsWrite)` + `resolveGrantedCompany` org grant — by design); agent-job/workflow/session/artifact handlers enforce `callerID == authCtx.UserID` plus KG read/write scopes; MCP device flow approves only behind Firebase auth and consumes keys atomically; sealed-object serving verifies HMAC tokens (`sealedurl.Verify`) before read; WS upgrades authenticate via minted 1-minute tickets; webhook-only public paths all verify signatures; unverified `X-Email` header is never used for authorization.

## Findings

### 1. Sealed-URL owner check is fail-open when the caller's user ID is empty — currently unreachable; make it fail closed
- **Severity:** Low (defense in depth; no reachable exploit today)
- **Files:** `pkg/services/filestorage/sealed.go` lines 85–97 (`presignSealedURL`) and 101–113 (`headSealedURL`)
- **Blob:** https://github.com/ditto-assistant/backend/blob/f9768d1e0da882cddcfc7d06be8b3f5ea91d6af3/pkg/services/filestorage/sealed.go#L85-L113
- **Evidence (lines 90–92):**
```go
	if uid := strings.TrimSpace(userID); uid != "" && claims.Owner != uid {
		return "", fmt.Errorf("sealed object URL belongs to another owner")
	}
```
(Identical guard at line 106 in `headSealedURL`.) When `userID == ""` the owner comparison is skipped entirely and a sealed URL for ANY owner is re-presigned / head-checked from the token's claims alone.
- **Attack path:** An HTTP caller reaching `FileStorage.PresignURL`/`HeadURL` with an empty `userID` and a victim's sealed-object token gets a fresh signed GET URL for the victim's object. Today this requires noVerify mode: the only HTTP callers are `pkg/api/v1/presign-url.go:36-48` and `pkg/api/v1/tools.go:50/295`, both of which `middleware.CheckUserID(ctx, bod.UserID)` first — so an authenticated (non-noVerify) caller can never pass an empty or mismatched ID; an empty ID only passes when `AuthContext.NoVerify` is set, and `main.go:102-106` exits if `-no-verify-jwt` is used with `DITTO_ENV=prod`. Server-internal callers (chatv2, memories) always pass a real user ID.
- **Impact:** If a future call site ever forwards an empty/attacker-chosen empty-ish user ID (or noVerify is ever enabled outside prod), any user's sealed object could be re-presigned and read — cross-tenant file exposure.
- **Remediation:** Fail closed: treat empty `userID` as a hard error in `presignSealedURL`/`headSealedURL` (return "sealed object URL belongs to another owner" instead of skipping the comparison).

### 2. Legacy v4 admin/analytics and v2 token-analytics still authenticate with one shared static password
- **Severity:** Low (hardening; not a bypass)
- **Files:** `pkg/adminauth/adminauth.go` lines 80–125; `pkg/api/v4/apiv4.go` lines 170–185; `pkg/api/v2/apiv2.go` line 348
- **Blob:** https://github.com/ditto-assistant/backend/blob/f9768d1e0da882cddcfc7d06be8b3f5ea91d6af3/pkg/adminauth/adminauth.go#L80-L125
- **Evidence:** `adminauth.go:30` `const ADMIN_API_PASSWORD = "ADMIN_API_PASSWORD"`; the `Middleware` at 80–125 compares the bearer token against that single shared secret (constant-time). Route wiring: `apiv4.go:170-185` (`GET /api/v4/analytics/feedback`, `GET /api/v4/analytics/tokens`, `/api/v4/admin/feedback-reports*`, `/api/v4/admin/drain/start`, `/api/v4/admin/traffic/*` …) and `apiv2.go:348` (`GET /api/v2/admin/token-analytics`) all use `s.adminAuth.Middleware(...)`.
- **Attack path:** Anyone holding the single `ADMIN_API_PASSWORD` (one operator, a leaked env var, a departed teammate) holds it forever — it grants cross-tenant read of all users' token/cost analytics (`GetTokenAnalytics`, `pkg/api/v4/analytics.go:182`) and operational control (drain/traffic). No per-admin identity, no revocation, no scope narrowing, no audit trail of which admin acted.
- **Impact:** One static credential unlocks cross-user analytics and production traffic controls; rotation requires a coordinated secret-manager change, and compromise is undetectable per-actor.
- **Remediation:** Migrate these routes to the per-admin key system already used by `/api/admin/` (`pkg/adminauth.AdminKeyClient.RequireScopes`, hashed keys with scopes and admin identity, e.g. `pkg/api/admin/admin.go:101-118`), then retire `ADMIN_API_PASSWORD`.

### 3. noVerify mode grants full Backroom staff/admin authority, and the startup guard blocks only prod
- **Severity:** Low (defense in depth)
- **Files:** `pkg/api/v5/staff.go` lines 67–76; `pkg/adminauth/email.go` lines 46–60; `main.go` lines 102–106
- **Blob:** https://github.com/ditto-assistant/backend/blob/f9768d1e0da882cddcfc7d06be8b3f5ea91d6af3/pkg/api/v5/staff.go#L67-L76
- **Evidence (`staff.go:68-73`):**
```go
		if authCtx.NoVerify {
			log.Ctx(ctx).Warn().Str("path", r.URL.Path).
				Msg("requireStaffRole: bypassed because noVerify mode is on")
			ctx = context.WithValue(ctx, backroomRoleContextKey{}, adminauth.RoleAdmin)
			ctx = context.WithValue(ctx, backroomEmailRoleContextKey{}, adminauth.EmailOperator)
```
Same pattern in `email.go:51` (`RequireOmniauraAdmin` bypasses with only a loud log). The only guard is `main.go:102-106`:
```go
	if envs.DITTO_ENV == envs.EnvProd && cfg.NoVerifyJWT {
		log.Error().Msg("no-verify-jwt flag is set, but DITTO_ENV is prod")
		exitCode = 1
		return
	}
```
- **Attack path:** Running the service with `-no-verify-jwt` in `DITTO_ENV=staging` (or any non-prod env that holds user data) silently disables Firebase verification AND makes every Backroom/staff endpoint (`/api/v5/admin/**` via `requireStaffRole`/`requireEmailRole`, e.g. `apiv5.go:314-368`) act as `RoleAdmin`+`EmailOperator`. Any caller — no token at all, `AuthContext{NoVerify:true}` at `auth-middleware.go:224-229` — gets full staff authority, including granting staff roles (`SetStaffRole`) and reading all user-facing backroom data.
- **Impact:** In a misconfigured staging/preview deployment, complete authentication bypass plus privilege escalation to staff admin over that environment's user data. Prod is guarded (exit at startup), so this is a misconfiguration-propagation risk, not a prod exploit.
- **Remediation:** Broaden the guard to refuse noVerify outside explicitly-local dev (e.g. allow only when `DITTO_ENV` is dev/local), and/or make the NoVerify staff bypass env-gated in `requireStaffRole`/`RequireOmniauraAdmin` themselves.

## Assumptions & limitations
- Shallow clone (50 commits): no full-history review (e.g. for previously committed secrets — covered by the secrets-logging sibling audit).
- `pkg/api/admin/org_members.go:207` uses the path `user_id` without a self-check by design: it is an admin-API route requiring `ScopeOrgsWrite` plus an explicit per-admin org grant (`resolveGrantedCompany`), verified at `pkg/api/admin/admin.go:118` and `org_members.go:204-210`.
- Prior-run findings in this focus area (recipesAuthed, autoTopupPayer, appGrantUserID, token-analytics gating, automationexec fail-closed) were independently re-verified at this SHA; all resolved as previously reported.