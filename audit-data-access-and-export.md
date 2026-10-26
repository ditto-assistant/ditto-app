# Security Audit — data-access-and-export (ditto-assistant/backend)

- Repo: https://github.com/ditto-assistant/backend @ 9f0e98f681584135c6d403af0253a3e6de6f2172 (HEAD, Oct 25 2026)
- Focus: data access, API and export paths (endpoints, queries, bulk export, debug/admin routes, verbose responses, overly broad DB/storage access, signed URLs, unbounded data returns)
- Method: read-only code review of a shallow clone. No exploitation, no production access, no real user data.
- Note: `tools.execute_agent_job` was not available in this run environment, so the audit was performed directly in this session; no external model was invoked.

## Verified controls (no findings)

- Auth middleware: every non-exempt route requires a verified Firebase JWT (`pkg/middleware/auth-middleware.go`); `NoVerifyJWT` is refused in prod (`main.go:102-105`).
- All ~90 `{user_id}` handlers across v2–v5 call `middleware.CheckUserID` (JWT uid == path uid) or an equivalent actor check; automated sweep found no exceptions outside the admin package.
- Body-supplied user IDs (`GetMemoriesV2`, `PromptV2`, v1 handlers) are also checked via `CheckUserID`, and KG/storage scopes are re-resolved server-side (`ResolveKGReadScope`, `CanWriteKG`), defeating forged `SeedOwnerUID`/`storageOwnerUID`.
- Agent-job file read/list/workspace-archive download: actor==path check + job scope via KG membership; file content is secret-redacted (`ReadAgentJobFile` → `agentjobs.RedactSecrets`).
- Runner/MCP-token endpoints are authenticated by job-scoped hashed tokens (`authenticateAgentJobRunner`), with runner error text redacted before logging.
- Presigned URL minting: v1 `PresignURL` forces the caller's prefix via `userScopedPresignKey` (filestorage.go:1722-1735); v2 `PresignURLV2` requires `attachments/` and rejects `..` (`ValidateAttachmentPath`, filestorage.go:2770-2796) then prefixes the key with the uid. Key normalization strips traversal segments.
- Hippius BYO storage endpoints (list/read/presign/delete/adopt) all `CheckUserID` and pass uid into keyed lookups; list is capped at 1000.
- Admin surfaces: `/api/admin/v1` scoped admin keys; `/api/v4/admin/*` + analytics behind `adminAuth.Middleware`; `/api/v5/admin/*` behind `RequireOmniauraAdmin` (verified email; NoVerify bypass only in dev, logged).
- Share surfaces: `cmd/share` share page enforces public/friends/shared ACLs (membership, friendship, grant, group checks); share IDs are 10-char crypto-random (~59 bits, `pkg/shareid`); default visibility private; memory-link shares owner-only until widened.
- Export tooling (`cmd/export-users`, `cmd/export-workflow-templates`, `cmd/chatws`) are staff CLIs run out-of-band, not HTTP exports.
- pprof/metrics bind 127.0.0.1 only (`pkg/pprofserver/pprofserver.go:74-79`).
- Preview/fixture endpoints fail closed outside previews (`previewaccounts.ProvisioningEnabled`).
- Webhook ingress (Stripe/Slack/Discord/GitHub) is auth-exempt by design and signature-verified in-handler.
- App proxy (`/api/v2/apps/...`) targets only Cloud Run service URLs resolved server-side, strips inbound headers, injects its own identity token, sandboxes responses.

## Findings

1. **Raw internal error strings returned to API clients** — Severity: Medium (info disclosure, not direct data exposure)
   - Files/lines: `pkg/api/v1/tools.go:59,73,95,172,248,298,403`; `pkg/api/v1/user-conversations.go:93,105,114,159,166,177,251`; `pkg/api/v1/apiv1.go:165,187`; `pkg/api/v1/presign-url.go:29,66`; `pkg/api/v5/browser_sessions.go` (8 sites); ~40 total via `http.Error(w, err.Error(), …)`.
   - Evidence: `user, err := s.sc.Postgres.GetUserByUID(ctx, bod.UserID); if err != nil { http.Error(w, err.Error(), http.StatusInternalServerError); return }` (`pkg/api/v1/user-conversations.go:157-160`).
   - Attack path: any authenticated client triggers a backend failure (bad input, provider outage) → raw Go/Postgres/provider error text is returned in the response body.
   - Impact: leaks internal infrastructure detail (driver errors, table/provider names, internal messages) that aids recon; not a direct cross-tenant data leak.
   - Remediation: replace with the typed `errs` factories used elsewhere in v2+; log details server-side only.

2. **Presigned upload URL logged at Debug level** — Severity: Low (signed-URL credential in logs; overlaps with secrets/logging focus area)
   - File/lines: `pkg/api/v1/presign-url.go:82-88`.
   - Evidence:
     ```go
     log.Ctx(ctx).Debug().
         Str("upload_url", uploadURL).
         Str("file_url", fileURL).
         Time("expiration", expiration).
         Msg("created upload URL")
     ```
   - Attack path: if debug logging ships to an aggregated log store, anyone with log-read access obtains a presigned PUT/GET capability for the user's content prefix until expiry.
   - Impact: short-window write capability into a user's storage prefix from log access alone.
   - Remediation: log the object key or a redacted URL, never the full signed URL.

3. **Uncapped client-controlled `limit` on conversation pagination** — Severity: Low (self-DoS / cost amplification; caller's own data only)
   - Files/lines: `pkg/api/v1/user-conversations.go:31-36` (`GetConversations`), `pkg/api/v2/user.go:184-191` (`GetConversationsV2`).
   - Evidence:
     ```go
     if parsedLimit, err := strconv.Atoi(limitStr); err == nil && parsedLimit > 0 {
         limit = parsedLimit
     }
     ```
   - Attack path: authenticated user sends `limit=100000000`; the server hydrates up to that many conversation pairs (contrast `ListHippiusStorageObjects`, capped at 1000, `pkg/api/v2/hippius_storage.go:379-386`).
   - Impact: resource exhaustion and large-response amplification for the caller's own data; `CheckUserID` prevents any cross-tenant read here.
   - Remediation: clamp `limit` to a server-side maximum (e.g., 200-1000).

No cross-tenant data exposure, missing auth check, IDOR, or over-broad storage/DB access was found in the data-access/API/export focus area. Only the three lower-severity issues above were evidenced.