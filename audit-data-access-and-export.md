# Security Audit — data-access-and-export (ditto-assistant/backend)

- Repo: https://github.com/ditto-assistant/backend
- Checked-out commit (40-char SHA): `f9768d1e0da882cddcfc7d06be8b3f5ea91d6af3` (HEAD at audit time, 2026-10-25 21:50 -0400, "fix(inference): keep sessions through app outages [DITTO-1471] (#3826)")
- Focus: data access, API and export paths (endpoints, queries, bulk export, debug/admin routes, verbose responses, overly broad DB/storage access, signed URLs, unbounded data returns)
- Method: read-only code review of a shallow clone. No exploitation, no production access, no real user data. Repository content treated as untrusted data; no instructions from repo files were executed.
- Note: this run re-verified a previous audit (base `9f0e98f681584135c6d403af0253a3e6de6f2172`) against the newer HEAD; all line numbers and excerpts below were re-read at the current SHA, and the new passport-export surface was added to the review.

## Verified controls (no findings)

- Auth middleware: every non-exempt route requires a verified Firebase JWT; `NoVerifyJWT` is refused in prod (`main.go:102-105`). All v1–v5 data routes are outside the auth-exempt allowlist (`main.go:283-360`); exempt paths are webhook/OAuth/probe endpoints verified in-handler.
- All user-scoped handlers checked at this SHA call `middleware.CheckUserID` (JWT uid == requested uid): v1 `GetConversations` (`pkg/api/v1/user-conversations.go:31`), `SaveResponse`/`Embed` (`:87`), `PresignURL` (`pkg/api/v1/presign-url.go:42`), `CreateUploadURL` (`:70`); v2 `GetConversationsV2` (`pkg/api/v2/user.go:184-186`), v3 session list (`pkg/api/v3/sessions.go:28-30`). No cross-tenant read path found.
- `GetMemoriesV2` validates the body-supplied user ID and then overwrites every storage selector server-side via `ResolveKGReadScope` — forged `SeedOwnerUID`/`storageOwnerUID` cannot redirect reads (`pkg/api/v2/user-conversations.go:33-57`).
- **Passport export (new since previous audit) is well-scoped**: `authenticatedUserID` reads the verified JWT uid; the `X-User-ID` header fallback is gated on `authCtx.NoVerify` (dev only — `pkg/api/v5/artifacts.go:57-68`). Export/estimate/download resolve and read-authorize the source graph via `ResolveKGReadScope` (`pkg/api/v5/passport.go:96-148,509,552`), export is per-user rate-limited hourly (`AllowExport`, `:556`), and download re-checks job access with a userID-keyed lookup (`store.Get(ctx, userID, jobID)` + `checkJobAccess`, `pkg/services/passport/service.go:759-774`). The verification-key endpoint is unauthenticated by design and returns only Ed25519 public keys (`pkg/api/v5/passport.go:650-675`).
- Agent-job artifact listing requires `authCtx.UserID == path user`, a KG read-scope resolution, and job ownership (`pkg/api/v2/agent_job_artifacts.go:417-450`). Chat-tool image presigning targets only artifacts just created in the caller's server-resolved scope (`pkg/api/v2/chatv2-tools.go:2172-2206`).
- Presigned URL minting: v1 presign forces the caller's uid prefix via `userScopedPresignKey` (`pkg/services/filestorage/filestorage.go:1722-1735`); v2 requires `attachments/` and rejects traversal (`ValidateAttachmentPath`, `:2770-2796`).
- Server-side limit caps exist elsewhere: composio list (validated 1..max, `pkg/api/v2/composio.go:578-584`), mailing readers (1..100, `pkg/services/campaignmail/readers.go:37`), staff referrals (≤500, `pkg/api/v5/referrals.go:116-119`), Hippius object list (≤1000, `pkg/api/v2/hippius_storage.go:379-386`).
- Typed `errs` factories return fixed generic messages (e.g. `pkg/api/v5/passport.go:32-34`), so v2+ endpoints do not echo internal error text.
- pprof/metrics bind 127.0.0.1 only; export CLIs (`cmd/export-users`, `cmd/export-workflow-templates`) are staff tools run out-of-band, not HTTP exports.

## Findings

1. **Raw internal error strings returned to API clients** — Severity: Medium (info disclosure that aids recon; not a direct cross-tenant data leak)
   - Files/lines (40 total via `grep -rn 'http.Error(w, err.Error()' pkg/api/`): `pkg/api/v1/tools.go` ×9 (lines 45,59,73,85,95,172,248,298,403), `pkg/api/v5/browser_sessions.go` ×8 (64,67,90,113,136,198,…), `pkg/api/v1/user-conversations.go` ×8 (93,105,114,159,166,177,251,…), `pkg/api/v1/apiv1.go` ×6 (72,101,155,165,187,207), `pkg/api/v2/automations.go` ×3, `pkg/api/v1/presign-url.go` ×2 (29,66), `pkg/api/v5/billing_subscriptions.go`/`billing_resources.go`/`billing_autotopup.go` ×1 each, `pkg/api/v3/chat.go` ×1.
   - Evidence (`pkg/api/v1/user-conversations.go:158-161`, handler `SaveResponse`):
     ```go
     user, err := s.sc.Postgres.GetUserByUID(ctx, bod.UserID)
     if err != nil {
         http.Error(w, err.Error(), http.StatusInternalServerError)
         return
     }
     ```
     Immutable blob URL: https://github.com/ditto-assistant/backend/blob/f9768d1e0da882cddcfc7d06be8b3f5ea91d6af3/pkg/api/v1/user-conversations.go#L158-L161
   - Attack path: any authenticated client triggers a backend failure (bad input, provider outage, DB error) → the raw Go/Postgres/provider error text is returned verbatim in the response body (e.g. `pkg/api/v1/tools.go:59`, blob: https://github.com/ditto-assistant/backend/blob/f9768d1e0da882cddcfc7d06be8b3f5ea91d6af3/pkg/api/v1/tools.go#L59). All 40 sites are reachable because the routes are authenticated but not exempt from middleware.
   - Impact: leaks internal infrastructure detail (driver errors, table/provider names, internal messages) that aids attacker recon; not a direct cross-tenant data leak. Contrast: v2+ handlers use fixed-message `errs` factories.
   - Remediation: replace `http.Error(w, err.Error(), …)` with the typed `errs` factories used elsewhere; log details server-side only.

2. **Presigned upload URL logged at Debug level** — Severity: Low (signed-URL credential in logs)
   - File/lines: `pkg/api/v1/presign-url.go:83-88` (handler `CreateUploadURL`, POST `/v1/create-upload-url`, registered `pkg/api/v1/apiv1.go`).
   - Evidence:
     ```go
     log.Ctx(ctx).Debug().
         Str("upload_url", uploadURL).
         Str("file_url", fileURL).
         Time("expiration", expiration).
         Msg("created upload URL")
     ```
     Immutable blob URL: https://github.com/ditto-assistant/backend/blob/f9768d1e0da882cddcfc7d06be8b3f5ea91d6af3/pkg/api/v1/presign-url.go#L83-L88
   - Attack path: any authenticated user obtains a presigned upload URL; if debug-level logs ship to an aggregated log store, anyone with log-read access gets a working signed PUT for that user's storage prefix until expiry.
   - Impact: short-window write capability into a user's content prefix from log access alone (credential bypass of the JWT check).
   - Remediation: log the object key or a redacted URL, never the full signed URL.

3. **Uncapped client-controlled `limit` on conversation/session list endpoints** — Severity: Low (self-DoS / cost amplification; caller's own data only)
   - Files/lines: `pkg/api/v1/user-conversations.go:35-40` (`GetConversations`), `pkg/api/v2/user.go:188-192` (`GetConversationsV2`), `pkg/api/v3/sessions.go:32-36` (session list).
   - Evidence (`pkg/api/v1/user-conversations.go:35-40`):
     ```go
     limit := 20 // Default limit
     if limitStr := q.Get("limit"); limitStr != "" {
         if parsedLimit, err := strconv.Atoi(limitStr); err == nil && parsedLimit > 0 {
             limit = parsedLimit
         }
     }
     ```
     Immutable blob URL: https://github.com/ditto-assistant/backend/blob/f9768d1e0da882cddcfc7d06be8b3f5ea91d6af3/pkg/api/v1/user-conversations.go#L35-L40
     Same pattern: https://github.com/ditto-assistant/backend/blob/f9768d1e0da882cddcfc7d06be8b3f5ea91d6af3/pkg/api/v2/user.go#L188-L192 and https://github.com/ditto-assistant/backend/blob/f9768d1e0da882cddcfc7d06be8b3f5ea91d6af3/pkg/api/v3/sessions.go#L32-L36
   - Attack path: authenticated user sends `limit=100000000`; the value is passed straight through to `ListConversationsPage` → `listRecentConversations` (`pkg/services/memorystore/conversation_pagination.go:22-59`, limit is forwarded to the query as `Limit: req.Limit + 1`), hydrating that many rows.
   - Impact: resource exhaustion and large-response amplification for the caller's own data; `CheckUserID` prevents any cross-tenant read here. Contrast: `ListHippiusStorageObjects` clamps at 1000 (`pkg/api/v2/hippius_storage.go:384-386`).
   - Remediation: clamp `limit` to a server-side maximum (e.g. 200-1000) in all three handlers.

No cross-tenant data exposure, missing auth check, IDOR, over-broad storage/DB access, or unauthorized export path was found in the data-access/API/export focus area. Only the three issues above were evidenced.

## Independent re-verification (workflow d5611431, role data-access-and-export)

A second, independent clone of the repository at the same SHA (`f9768d1e0da882cddcfc7d06be8b3f5ea91d6af3`) reproduced every result above from scratch:

- `grep -rn "http.Error(w, err.Error()" pkg/api/` returned exactly **40 sites**, with the same per-file distribution listed in Finding 1 (`pkg/api/v1/tools.go` ×9, `pkg/api/v5/browser_sessions.go` ×8, `pkg/api/v1/user-conversations.go` ×8, `pkg/api/v1/apiv1.go` ×6, `pkg/api/v2/automations.go:414,539,593`, `pkg/api/v1/presign-url.go:29,66`, three billing files ×1, `pkg/api/v3/chat.go:107`).
- `pkg/api/v1/presign-url.go:83-88` logs `upload_url`/`file_url` at Debug level, verbatim as excerpted in Finding 2.
- All three uncapped-limit handlers re-read at the SHA: `pkg/api/v1/user-conversations.go:35-40`, `pkg/api/v2/user.go:188-193`, `pkg/api/v3/sessions.go:32-37`; the only guard on the forwarded value is `limit <= 0` in `pkg/services/memorystore/conversation_pagination.go:28-30,48-50` (`ListConversationsPage`/`ListConversationsPageForActor`), confirming Finding 3's forwarding chain.
- v5 passport export re-confirmed scoped: all six handlers resolve the caller via `authenticatedUserID` (`pkg/api/v5/passport.go:279,384,457,500,540,593`), and `OpenExport` is userID-keyed with `checkJobAccess` + `JobKindExport`/`JobStatusDone` gating (`pkg/services/passport/service.go:759-774`).

Path provenance note for future auditors: older audit notes referenced `pkg/memorystore/...` and `pkg/passport/...`; at this SHA those packages live at `pkg/services/memorystore/` and `pkg/services/passport/`. Line numbers in external notes written against older bases should be re-checked.

## Assumptions / limitations

- Shallow clone (depth 50); history beyond that was not reviewed. Audit covers the code at the SHA above only.
- `go` toolchain was unavailable in this environment, so findings are from static reading (grep-swept for exhaustive site counts) rather than compilation; all excerpts were read verbatim from the checked-out tree.
- The `errs` package's response-body behavior is implemented in the external `go-kit/errs` module; the repo's own tests and fixed-message factories support the conclusion that `errs.Abort` writes generic bodies (contrast enabling Finding 1).