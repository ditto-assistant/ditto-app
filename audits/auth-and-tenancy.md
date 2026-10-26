# Auth & Tenancy Audit — ditto-assistant/backend

- **Commit audited (HEAD, read-only):** `481c5a4d66168f3cc9ca375770f9a66fbdc2df1c` (2026-10-26, "refactor(storage): remove the bucket-root ditto/ ownership proof (#3828)")
- **Scope:** authentication, authorization, tenancy boundaries — missing/bypassable auth checks, IDOR, missing per-user/tenant filters, trust of client-supplied user IDs, privilege escalation, cross-tenant read paths.
- **Method:** read-only source review of a shallow clone (50 commits; full history not reviewed). All citations below were independently re-verified at this exact SHA; the nine commits since the previous audit base (`99c12ca4…`) were each reviewed individually (details in the delta section). No exploitation, no commits/PRs to the audited repo, no production access, no real user data. Repository content was treated as untrusted data.

## Overall verdict

**No exploitable cross-tenant, IDOR, or privilege-escalation finding.** Three Low, defense-in-depth findings below (each re-verified at this SHA). Verified controls this pass:

- **Fresh IDOR sweep at this SHA:** all files using `r.PathValue("user_id")` under `pkg/` (non-test) were enumerated; the 15 lacking a literal `middleware.CheckUserID` call were re-resolved manually — every one either compares the path value against the verified JWT subject itself (`pkg/api/v2/agent_job_artifacts.go`, `agent_jobs.go`, `automations.go`, `chat_card_status.go`, `chat_workflow_suggestion.go`, `docx_tools.go`, `github.go`, `memory_facts.go`, `recipes.go`, `slack.go`, `pkg/api/v5/newsletter_offer.go`), is behind per-admin scoped keys (`pkg/api/admin/provisioning.go`, `user_keys.go` → `scope(ScopeUsersWrite/ScopeKeysWrite)` in `pkg/api/admin/admin.go`), or is by-design admin + org-grant gated (`pkg/api/admin/org_members.go`, `ScopeOrgsWrite` + `resolveGrantedCompany`), or pins a fixture identity and refuses no-verify (`pkg/api/v2/preview_consent_fixture.go`).
- **Middleware:** `middleware.CheckUserID` (`pkg/middleware/auth-middleware.go:650-663`) compares the verified JWT uid to the request uid and fails closed (`655-657` only skips when `noVerify` is on, which `main.go:102-106` refuses at startup in `DITTO_ENV=prod`).
- **Commit #3828 (storage ownership refactor) reviewed at this SHA — this is a hardening, not a regression:** the legacy fallback that let a server-created artifact row vouch for ownerless bucket-root `ditto/…` keys was removed; `checkSharedStorageObject/ownsSharedStorageObject` became `ownsObjectKey`, which now requires the key to sit in the caller's own namespace and treats empty `userID` or `key` as not-owned (fail-closed): `pkg/services/filestorage/filestorage.go` — `ownsObjectKey` and its use in `DeleteFileFromBackblaze` and `maybeRepairUserPrefixedDittoManagedKey`; the `ListOwnedLegacyStorageObjectURLs` query and backblaze `InConfiguredBucket` proof path were deleted (`pkg/database/postgres/app_queries.sql`, `pkg/services/filestorage/backblaze/provider.go`). `PresignTrustedObjectForUser` no longer falls back to the bucket-root key. No new cross-tenant path.
- **Commit #3833 (memory retrieval under bound org scope, DITTO-1477) reviewed:** `pkg/services/entitlements/memory_usage.go:46-80` now admits retrieval under an already-bound resource-billing payer namespace (org-funded Router endpoint) instead of failing; the member's identity stays the actor, the company dimension is preserved, and unbound retrieval still resolves the graph owner. This is an entitlement-admission fix; retrieval scope itself is unchanged and org members retrieving from their own org's graph is by design. No cross-tenant widening.
- **Commit #3832 (Router session ledger handover) reviewed:** `pkg/services/inference/ledger_handover.go` — listener is explicit `127.0.0.1` only (`:126`), off by default and only enabled in prod (`StartLedgerHandover`, `:110-114`), the bearer credential is HMAC-SHA256-derived (`hmac.New(sha256.New, …).Write("ditto/router-ledger-handover/v1")`, `:94-98`) rather than a copy of the storage encryption key, compared with `hmac.Equal` (`:190`), body capped at 16 KiB (`:206`), and adoption requires the key to carry the quoted owner prefix (`:206`, `:322`) plus per-expansion owner checks (`:339`). No egress or tenant path.
- **Commits #3834/#3837 (share artifact cookieless origin, DITTO-1397) reviewed:** the capability scheme on the cookieless host mints opaque CSPRNG tokens bound to share/viewer/hash (`cmd/share/artifact_origin.go:28-142`), re-validates `canReadShare` and content fingerprints on every read (`serveArtifactCapability`, `~267-360`), strips `Cookie`/`Authorization`/`Referer` on that host (`:211-220`), and refuses bearer paths on wrong hosts (`:221-227`). The #3837 fix re-admits authenticated `/admin/*` control paths only for loopback remote addresses with an exact method/path contract (`isLocalShareControlRequest`, `:235-267`). Attachment fetch uses `safedial` (blocks loopback/private/link-local/NAT64, `pkg/safedial/safedial.go:124-134`) on a server-derived storage URL, not a client-supplied one (`serveAttachmentCapability`, `:468-479`). No public exposure beyond the intended share.
- **Commit #3830 (chat app discovery) reviewed:** prompt-string and UI-flag changes only (`pkg/api/v2/chat_app_discovery.go`); no new HTTP surface or authorization change.
- **Other public surfaces spot-verified at this SHA:** sealed-object serving HMAC-verifies and fails closed (`pkg/services/sealedblob/urls.go`); the v1 presign endpoints still run `middleware.CheckUserID` before any user-controlled ID reaches storage (`pkg/api/v1/presign-url.go:42,70`, `pkg/api/v1/tools.go:51,90`).

## Findings

### 1. Sealed-URL owner check is fail-open when the caller's user ID is empty — currently unreachable; make it fail closed
- **Severity:** Low (defense in depth; no reachable exploit today)
- **Files:** `pkg/services/filestorage/sealed.go` lines 85–97 (`presignSealedURL`, guard at 90–92) and 101–110 (`headSealedURL`, guard at 106–108)
- **Blob:** https://github.com/ditto-assistant/backend/blob/481c5a4d66168f3cc9ca375770f9a66fbdc2df1c/pkg/services/filestorage/sealed.go#L85-L110
- **Evidence (lines 90–92):**
```go
	if uid := strings.TrimSpace(userID); uid != "" && claims.Owner != uid {
		return "", fmt.Errorf("sealed object URL belongs to another owner")
	}
```
(Identical guard at lines 106–108 in `headSealedURL`.) When `userID == ""` the owner comparison is skipped entirely and a sealed URL for ANY owner is re-presigned / head-checked from the token's claims alone.
- **Attack path:** An HTTP caller reaching `FileStorage.PresignURL`/`HeadURL` with an empty `userID` and a victim's sealed-object token would get a fresh signed GET URL for the victim's object. Today this is unreachable: the only HTTP callers are `pkg/api/v1/presign-url.go:42` and `pkg/api/v1/tools.go:51`, both of which run `middleware.CheckUserID(ctx, bod.UserID)` first — an authenticated caller can never pass an empty or mismatched ID, and an empty ID only passes when `AuthContext.NoVerify` is set, which `main.go:102-106` refuses in `DITTO_ENV=prod`. Server-internal callers (chatv2, memories) always pass a real user ID. Note: the sibling #3828 refactor at this SHA made the neighboring unsealed storage path fail-closed on empty user IDs (`ownsObjectKey` requires `userID != ""`), which highlights the inconsistency here.
- **Impact:** If a future call site ever forwards an empty/attacker-chosen empty user ID (or noVerify is ever enabled outside prod), any user's sealed object could be re-presigned and read — cross-tenant file exposure.
- **Remediation:** Fail closed: treat empty `userID` as a hard error in `presignSealedURL`/`headSealedURL` (return "sealed object URL belongs to another owner" instead of skipping the comparison).

### 2. Legacy v4 admin/analytics, v2 token-analytics, and share-service admin routes still authenticate with one shared static password
- **Severity:** Low (hardening; not a bypass)
- **Files:** `pkg/adminauth/adminauth.go` lines 30 and 80–129; route wiring `pkg/api/v4/apiv4.go` lines 170–185 (15 `adminAuth.Middleware` routes: analytics feedback/tokens, `/api/v4/admin/feedback-reports*`, feedback-triage, drain/traffic); `pkg/api/v2/apiv2.go` line 348 (`GET /api/v2/admin/token-analytics`); `cmd/share/main.go` line 105 (`servicestate.WithManagementPrefixes("/admin/")`) in the share service
- **Blob:** https://github.com/ditto-assistant/backend/blob/481c5a4d66168f3cc9ca375770f9a66fbdc2df1c/pkg/adminauth/adminauth.go#L80-L129
- **Evidence:** `adminauth.go:30` `const ADMIN_API_PASSWORD = "ADMIN_API_PASSWORD"`; the `Middleware` at 80–129 loads that single shared secret from the secret store (`adminauth.go:64`, `cl.secr.Fetch`) and compares the bearer token constant-time:
```go
		if subtle.ConstantTimeCompare([]byte(providedPassword), []byte(expectedPassword)) != 1 {
			logger.Warn().Str("ip", r.RemoteAddr).Msg("admin endpoint accessed with invalid password")
			http.Error(w, "unauthorized: invalid password", http.StatusUnauthorized)
			return
		}
```
- **Attack path:** Anyone holding the single `ADMIN_API_PASSWORD` (one operator, a leaked env var, a departed teammate) holds it forever — it grants cross-tenant read of all users' token/cost analytics, feedback reports (including report messages, which can contain user content), and operational control (drain/traffic, plus the new share-service runtime/traffic controls from #3834/#3837). No per-admin identity, no revocation, no scope narrowing, no per-actor audit trail.
- **Impact:** One static credential unlocks cross-user analytics and production traffic controls across both the API and share services; compromise is not attributable to an actor and rotation requires a coordinated secret-manager change.
- **Remediation:** Migrate these routes to the per-admin key system already used by `/api/admin/` (`pkg/adminauth.AdminKeyClient.RequireScopes`, hashed keys with scopes and admin identity — see `pkg/api/admin/admin.go`), then retire `ADMIN_API_PASSWORD`.

### 3. noVerify mode grants full Backroom staff/admin authority, and the startup guard blocks only prod
- **Severity:** Low (defense in depth)
- **Files:** `pkg/api/v5/staff.go` lines 63–75 (bypass at 68–74); `pkg/adminauth/email.go` lines 46–59 (bypass at 51–58); `main.go` lines 102–106
- **Blob:** https://github.com/ditto-assistant/backend/blob/481c5a4d66168f3cc9ca375770f9a66fbdc2df1c/pkg/api/v5/staff.go#L63-L75
- **Evidence (`staff.go:68-74`):**
```go
		if authCtx.NoVerify {
			log.Ctx(ctx).Warn().Str("path", r.URL.Path).
				Msg("requireStaffRole: bypassed because noVerify mode is on")
			ctx = context.WithValue(ctx, backroomRoleContextKey{}, adminauth.RoleAdmin)
			ctx = context.WithValue(ctx, backroomEmailRoleContextKey{}, adminauth.EmailOperator)
			next(w, r.WithContext(ctx))
			return
		}
```
Same pattern in `email.go:51-58` (`RequireOmniauraAdmin` bypasses with only a loud log). The only guard is `main.go:102-106`:
```go
	if envs.DITTO_ENV == envs.EnvProd && cfg.NoVerifyJWT {
		log.Error().Msg("no-verify-jwt flag is set, but DITTO_ENV is prod")
		exitCode = 1
		return
	}
```
- **Attack path:** Running the service with `-no-verify-jwt` in `DITTO_ENV=staging` (or any non-prod env holding user data) silently disables Firebase verification AND makes every Backroom/staff endpoint (`/api/v5/admin/**` via `requireStaffRole`/`requireEmailRole`) act as `RoleAdmin`+`EmailOperator`. Any caller — no token at all — gets full staff authority, including granting staff roles (`SetStaffRole`) and reading all user-facing backroom data in that environment.
- **Impact:** In a misconfigured staging/preview deployment, complete authentication bypass plus privilege escalation to staff admin over that environment's user data. Prod is guarded (startup exit), so this is a misconfiguration-propagation risk, not a prod exploit.
- **Remediation:** Broaden the guard to refuse noVerify outside explicitly-local dev (allow only when `DITTO_ENV` is dev/local), and/or make the NoVerify staff bypass env-gated inside `requireStaffRole`/`RequireOmniauraAdmin` themselves.

## Delta review (commits `99c12ca4…481c5a4`, nine commits)

| Commit | Change | Auth/tenancy assessment |
|---|---|---|
| `9d17aa1` #3830 | chat app discovery prompt/flag | Prompt strings only; no surface change. |
| `5b317eb` | retire duplicate memory indexes | Schema hygiene; no auth path. |
| `ab2333f` #3836 | concurrent cleanup waits for existing writers | DB index maintenance; no auth path. |
| `5d8a6bd` #3835 | omit private query/prompt/email content from logs | Logging privacy hardening (sibling area); reduces user-data exposure. |
| `2ecde30` #3833 | memory retrieval under bound org scope (DITTO-1477) | Entitlement admission fix; actor identity preserved; no scope widening. |
| `3b335d5` #3832 | Router session ledger handover (DITTO-1405) | Loopback-only, HMAC-derived token, owner-prefix checks; no exposure. |
| `6cd7942` #3834 | share artifacts isolated on cookieless origin (DITTO-1397) | Capability-bound, re-validated, CSP-sandboxed; no public over-exposure found. |
| `dc8d5c6` #3837 | preserve authenticated loopback share controls | Loopback-remote-addr gate only for exact `/admin/*` contract. |
| `481c5a4` #3828 | remove bucket-root ditto/ ownership proof | Net hardening: strict namespace-only ownership, fail-closed on empty IDs. |

## Assumptions & limitations
- Shallow clone (50 commits): no full-history review (previously committed secrets are covered by the secrets-logging sibling audit, not this one).
- `pkg/api/admin/org_members.go` uses the path `user_id` without a self-check by design: an admin-API route requiring `ScopeOrgsWrite` plus an explicit per-admin org grant (`resolveGrantedCompany`), re-verified at this SHA.
- This audit workspace repo is not linked to a git remote in this run; the audited repository itself was not modified in any way (read-only clone in a temp directory).
