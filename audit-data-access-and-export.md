# Security Audit — data-access-and-export (ditto-assistant/backend)

- Repo: https://github.com/ditto-assistant/backend @ 99c12ca48c651df2a8d6efd51f0cb72a8b453c87 (HEAD, Oct 25 2026, "feat(billing): activate PAYG in one payment checkout (#3827)")
- Focus: data access, API and export paths (endpoints, queries, bulk export, debug/admin routes, verbose responses, overly broad DB/storage access, signed URLs, unbounded data returns)
- Method: read-only code review of a local clone. No exploitation, no production access, no real user data. Repository content treated as untrusted data.
- Delta vs previous audit base `f9768d1e0da882cddcfc7d06be8b3f5ea91d6af3`: exactly one commit ahead; `git diff --stat` shows 15 changed files, all under `pkg/services/stripe/*`, `pkg/core/autotopup_notifications.go`, `pkg/services/notifications/inbox.go` — **no `pkg/api` surface changed**. The new `pkg/services/stripe/payg_checkout.go` and `pkg/core/autotopup_notifications.go` contain no HTTP handlers, no `http.Error`, and no user-data logging (grep-verified).

## Verified controls (no findings)

- Auth middleware: every non-exempt route requires a verified Firebase JWT (`pkg/middleware/auth-middleware.go`); `NoVerifyJWT` is refused in prod (`main.go:102-105`, confirmed at HEAD).
- All `{user_id}` handlers across v1–v5 call `middleware.CheckUserID` (JWT uid == path uid) or an equivalent actor check; 227 `CheckUserID` call sites in `pkg/api` (non-test) at HEAD; automated sweep found no exceptions outside the admin package.
- Body-supplied user IDs (`GetMemoriesV2`, `PromptV2`, v1 handlers) are also checked via `CheckUserID`, and KG/storage scopes are re-resolved server-side (`ResolveKGReadScope`, `CanWriteKG`), defeating forged `SeedOwnerUID`/`storageOwnerUID`.
- Agent-job file read/list/workspace-archive download: actor==path check + job scope via KG membership; file content is secret-redacted (`ReadAgentJobFile` → `agentjobs.RedactSecrets`).
- Runner/MCP-token endpoints are authenticated by job-scoped hashed tokens (`authenticateAgentJobRunner`), with runner error text redacted before logging.
- Presigned URL minting: v1 `PresignURL` forces the caller's prefix via `userScopedPresignKey` (filestorage.go); v2 `PresignURLV2` requires `attachments/` and rejects `..` (`ValidateAttachmentPath`) then prefixes the key with the uid. Key normalization strips traversal segments.
- Hippius BYO storage endpoints (list/read/presign/delete/adopt) all `CheckUserID` and pass uid into keyed lookups; list is capped at 1000 (`pkg/api/v2/hippius_storage.go:379-386`).
- Passport export (v5): all handlers derive `userID` from `authenticatedUserID(r)` (`pkg/api/v5/passport.go:279,384,457,500,540,593`); `OpenExport` is strictly userID-keyed (`pkg/services/passport/service.go:759-774`) — a job ID for another user cannot be opened. Hourly rate-limited.
- Admin surfaces: `/api/admin/v1` scoped admin keys; `/api/v4/admin/*` + analytics behind `adminAuth.Middleware`; `/api/v5/admin/*` behind `RequireOmniauraAdmin` (verified email; NoVerify bypass only in dev, logged).
- Share surfaces: `cmd/share` share page enforces public/friends/shared ACLs (membership, friendship, grant, group checks); share IDs are 10-char crypto-random (~59 bits, `pkg/shareid`); default visibility private; memory-link shares owner-only until widened.
- Export tooling (`cmd/export-users`, `cmd/export-workflow-templates`, `cmd/chatws`) are staff CLIs run out-of-band, not HTTP exports.
- pprof/metrics bind 127.0.0.1 only (`pkg/pprofserver/pprofserver.go:74-79`).
- Preview/fixture endpoints fail closed outside previews (`previewaccounts.ProvisioningEnabled`).
- Webhook ingress (Stripe/Slack/Discord/GitHub) is auth-exempt by design and signature-verified in-handler.
- App proxy (`/api/v2/apps/...`) targets only Cloud Run service URLs resolved server-side, strips inbound headers, injects its own identity token, sandboxes responses.

## Findings

1. **Raw internal error strings returned to API clients** — Severity: Medium (info disclosure, not direct data exposure)
   - Files/lines (40 sites, re-counted at HEAD): `pkg/api/v1/tools.go` ×9; `pkg/api/v5/browser_sessions.go` ×8; `pkg/api/v1/user-conversations.go:159` (8 sites total in file: 93,105,114,159,166,177,251 + example); `pkg/api/v1/apiv1.go` ×6; `pkg/api/v2/automations.go:414,539,593`; `pkg/api/v1/presign-url.go:29,66`; `pkg/api/v5/billing_subscriptions.go` ×1; `pkg/api/v5/billing_resources.go` ×1; `pkg/api/v5/billing_autotopup.go` ×1; `pkg/api/v3/chat.go:107`.
   - Evidence (`pkg/api/v1/user-conversations.go:157-160`):
     ```go
     user, err := s.sc.Postgres.GetUserByUID(ctx, bod.UserID)
     if err != nil {
         http.Error(w, err.Error(), http.StatusInternalServerError)
         return
     ```
     https://github.com/ditto-assistant/backend/blob/99c12ca48c651df2a8d6efd51f0cb72a8b453c87/pkg/api/v1/user-conversations.go#L157-L160
   - Attack path: any authenticated client triggers a backend failure (bad input, provider outage) → raw Go/Postgres/provider error text is returned in the response body.
   - Impact: leaks internal infrastructure detail (driver errors, table/provider names, internal messages) that aids recon; not a direct cross-tenant data leak.
   - Remediation: replace with the typed `errs` factories used elsewhere in v2+; log details server-side only.

2. **Presigned upload URL logged at Debug level** — Severity: Low (signed-URL credential in logs; overlaps with secrets/logging focus area)
   - File/lines: `pkg/api/v1/presign-url.go:82-88` (unchanged at HEAD).
   - Evidence:
     ```go
     log.Ctx(ctx).Debug().
         Str("upload_url", uploadURL).
         Str("file_url", fileURL).
         Time("expiration", expiration).
         Msg("created upload URL")
     ```
     https://github.com/ditto-assistant/backend/blob/99c12ca48c651df2a8d6efd51f0cb72a8b453c87/pkg/api/v1/presign-url.go#L82-L88
   - Attack path: if debug logging ships to an aggregated log store, anyone with log-read access obtains a presigned PUT/GET capability for the user's content prefix until expiry.
   - Impact: short-window write capability into a user's storage prefix from log access alone.
   - Remediation: log the object key or a redacted URL, never the full signed URL.

3. **Uncapped client-controlled `limit` on conversation/session pagination** — Severity: Low (self-DoS / cost amplification; caller's own data only)
   - Files/lines at HEAD: `pkg/api/v1/user-conversations.go:35-40` (`GetConversations`, evidence line 37); `pkg/api/v2/user.go:187-192` (`GetConversationsV2`, evidence lines 190-191); `pkg/api/v3/sessions.go:30-37` (`ListSessions`, evidence line 34). The parsed `limit` is forwarded verbatim to storage via `pkg/services/memorystore/conversation_pagination.go:36` (`Limit: limit`, only `<=0` guarded upstream).
   - Evidence (v2, `pkg/api/v2/user.go:188-192`):
     ```go
     if v := q.Get("limit"); v != "" {
         if n, err := strconv.Atoi(v); err == nil && n > 0 {
             limit = n
         }
     }
     ```
     https://github.com/ditto-assistant/backend/blob/99c12ca48c651df2a8d6efd51f0cb72a8b453c87/pkg/api/v2/user.go#L188-L192
   - Attack path: authenticated user sends `limit=100000000`; the server hydrates up to that many conversation/session records (contrast `ListHippiusStorageObjects`, capped at 1000, `pkg/api/v2/hippius_storage.go:379-386`).
   - Impact: resource exhaustion and large-response amplification for the caller's own data; `CheckUserID` prevents any cross-tenant read here.
   - Remediation: clamp `limit` to a server-side maximum (e.g., 200-1000).

## Conclusion

No cross-tenant data exposure, missing auth check, IDOR, or over-broad storage/DB access was found in the data-access/API/export focus area at `99c12ca48c651df2a8d6efd51f0cb72a8b453c87`. Only the three lower-severity issues above are evidenced. The single new commit since the prior audit (`f9768d1`) touches billing internals only and adds no new HTTP surface or data-access path.