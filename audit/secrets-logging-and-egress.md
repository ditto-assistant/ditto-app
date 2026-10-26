# Security Audit — secrets, logging and outbound network paths

Target: https://github.com/ditto-assistant/backend (private repo), commit `f9768d1e0da882cddcfc7d06be8b3f5ea91d6af3` (2026-10-25, "fix(inference): keep sessions through app outages [DITTO-1471] (#3826)"). All findings and line numbers verified against this SHA.
Method: strictly read-only, code-based review of a full clone. Repo file contents treated as untrusted data; nothing executed, no production systems touched, no user data accessed.
Workflow: 6ed4f01c-efdc-440b-973c-75dd88cb95a0 · subjob role: secrets-logging-and-egress
Supersedes the earlier report at commit 9f0e98f6… (#3824); the only intervening commit (#3826) touches inference/automation files outside this focus area.

## Findings

### 1. Production logging runs at Debug level, persisting user content into Cloud Logging

- **Severity:** Medium
- **File:** `pkg/logger/logger.go:105-110` (wired via `main.go:72`, `cmd/worker/main.go:150`)
- **Evidence:**
  ```go
  func defaultLevel(env envs.Env) zerolog.Level {
      if env == envs.EnvStaging || env == envs.EnvProd {
          return zerolog.DebugLevel
      }
      return zerolog.TraceLevel
  }
  ```
- **Attack path:** Not attacker-driven — systemic. Both services call `logger.Setup(os.Stderr)` with no level override, so every `log.Debug()` line ships in prod/staging. Examples of user content at Debug: `pkg/api/v2/user-conversations.go:72` logs the caller's private long-term-memory search query (`log.Ctx(ctx).Debug().Str("query", req.LongTerm.Query).Msg("Creating embedding for query")`); `pkg/database/sqlitedb/sqlitedb.go:87,110` and `cfg/envs/environment.go:165` log the `DB_URL_DITTO` endpoint at Debug (documented as `libsql://…` — host disclosure, not credentials).
- **Impact:** Users' private memory-search queries and other request-scoped data are durably written to Google Cloud Logging (retained and field-indexed), enlarging the blast radius of any log access/leak. Findings 2 and 3 below are directly amplified by this default.
- **Remediation:** Default prod/staging to `zerolog.InfoLevel`; audit Debug lines for user-content fields; log query length/hash instead of text.

### 2. User queries, prompts and emails written to production logs

- **Severity:** Medium
- **Files:**
  - `pkg/api/v3/agent-tools.go:186` — `logger.Info().Str("query", query).Msg("Starting research agent execution")` (user's research-agent query at Info)
  - `pkg/api/v3/agent-tools.go:532` — same pattern for the art agent
  - `pkg/services/search/search.go:409` and `:486` — `log.Ctx(ctx).Warn().Err(searchRes.err).Str("query", searchRes.query.Query).Msg("error searching web")` (user web-search query text on any search error)
  - `pkg/api/v1/tools.go:107` — verified user email attached to the request logger: `logger := log.Ctx(ctx).With().Str("userID", bod.UserID).Str("email", email).Logger()`
  - `pkg/api/v1/tools.go:124,127,130` — user's image-generation prompt embedded into error strings: `return fmt.Errorf("failed to generate image with GPT Image 2: %w; prompt: %s", err, bod.Prompt)`; the prompt-derived title is logged at Debug/Error (`:156`, `:166`), and `:172` returns the prompt-bearing error body via `http.Error(w, err.Error(), http.StatusInternalServerError)` (to the same user — low harm — but it also lands in logs)
  - `pkg/web/web.go:55` — verified email claim logged on web SSE requests: `log.Ctx(r.Context()).Debug().Interface("token", token.Claims["email"]).Msg("Verified auth token")` (field is misnamed "token" but holds the email claim)
  - `cmd/dbmgr/fireditto/crossuser-handler.go:305,308-311` — team emails from `team_emails.txt` logged individually (`f.logger.Warn("Failed to get user ID for email", "email", line, …)`, plus Debug conversion lines)
- **Attack path:** Any user request that errors (or simply runs, for the Info lines) writes private query/prompt/email text into production logs, searchable by field.
- **Impact:** Private user content (memory searches, agent queries, image prompts, emails) persisted and indexed in logs; accessible to operators and anyone who gains log access.
- **Remediation:** Log metadata only (length, hash, query/request ID); strip `query`/`prompt`/`email` fields from log events; redact before logging.

### 3. Presigned storage URLs (bearer credentials) written to logs — including at Info level

- **Severity:** Medium
- **Files:**
  - `pkg/api/v2/chatv2-system-prompt.go:652` — full presigned attachment URL logged at **Info** on every image attachment processed from short-term memory: `log.Ctx(ctx).Info().Str("image_part", part.Content).Msg("adding image part")`
  - `pkg/api/v2/chatv2-system-prompt.go:647,665,679,689,730` — `Str("url", part.Content)` on dropped attachments (Warn); `:1084` (Debug), `:1088`, `:1093` (Warn); `:1338,1350,1366,1377,1420` (`Str("url", att.Content)`, Warn)
  - `pkg/api/v1/presign-url.go:83-88` — minted upload URL logged at Debug: `log.Ctx(ctx).Debug().Str("upload_url", uploadURL).Str("file_url", fileURL).Time("expiration", expiration).Msg("created upload URL")`
- **Evidence that `Content` is a bearer-capable signed URL:** the code's own comment (`chatv2-system-prompt.go:1062-1065`) — "Conversation history persists the ORIGINAL presigned storage URL, whose signature expires (typically 24h)…" — and the repo's fixture URL shape (`pkg/services/filestorage/filestorage_test.go:882`): `…?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=hip_…&X-Amz-Expires=86400&X-Amz-Signature=c3f93d58…`; default TTL `presignTTL = 24 * time.Hour` (`filestorage.go:44`).
- **Attack path:** Every chat containing an image writes a complete 24h-valid signed GET URL (with `X-Amz-Credential` + `X-Amz-Signature`) to production logs at Info level — no error condition needed. Failed-attachment paths add more at Warn/Debug.
- **Impact:** Anyone with log read access can download the referenced user object for up to 24h without authentication; combined with Finding 1, Warn/Debug instances also ship in prod today. This is a stored-credential leak into an aggregated, indexed log store.
- **Remediation:** Never log full signed URLs — log the object key (or URL with signature params stripped/filtered); for the Info line log key/size instead of `part.Content`; consider a redaction hook for `X-Amz-Signature`/`X-Amz-Credential` in the logger.

### 4. Client-supplied `X-Email` header attached to every request-scoped log event (log forging + PII)

- **Severity:** Medium
- **Files:** `pkg/middleware/headers.go:21` (wired for all requests via `main.go:424`, after `hlog.NewHandler(log.Logger)` at `main.go:412`); value source `pkg/middleware/auth-middleware.go:84`
- **Evidence:**
  ```go
  // headers.go (HeaderLoggingHandler, in the chain for every request)
  return c.Dict("headers", zerolog.Dict().
      ...
      Str("X-Email", deviceInfo.Email).
      ...
  // auth-middleware.go:84
  Email: r.Header.Get("X-Email"),
  // auth-middleware.go:30-31 (the code's own comment)
  // Do NOT use DeviceInfo.Email for authorization — it is the unverified X-Email request header.
  ```
- **Attack path:** Any client sends `X-Email: <arbitrary string>`; `hlog.NewHandler` stores the request logger in context, so every subsequent log event on that request (handler errors, warns, debug — and prod runs at Debug, see Finding 1) carries the attacker-chosen value in the structured `headers.X-Email` field.
- **Impact:** Log forging: fabricated/PII content injected into production structured logs and misattribution of actions to arbitrary email addresses (audit-trail poisoning for incident response); legitimate users' emails also land in logs.
- **Remediation:** Log only the token-verified `AuthContext.Email` (or nothing); exclude client-controlled headers from log context.

### 5. Personal email addresses committed to the repository

- **Severity:** Low (repo is private today)
- **File:** `team_emails.txt:5-26` (21 unique addresses; `peyton@heyditto.ai` duplicated at :17-18)
- **Evidence:** File header: `# Team member emails to ignore from cross-user research`; followed by 21 personal Gmail/company addresses (consumed and re-logged by `cmd/dbmgr/fireditto/crossuser-handler.go:305-311`).
- **Attack path/impact:** Team-member PII in version control; any fork, mirror, or future open-sourcing exposes it. (`test-users.txt` contains only placeholder IDs — no issue.)
- **Remediation:** Move the list to ops-only storage (GCP Secret Manager or a gitignored path); add to `.gitignore`; scrub history before any public release.

### 6. Firebase dev web config and client-side email logging in the server-rendered template

- **Severity:** Low
- **File:** `pkg/web/templates/index_templ.go:106`
- **Evidence:** Embedded `firebaseConfig` with `apiKey: "AIzaSyAoYFV3Br2ryvGVXHJDRzEiixosd2VunU8"`, `projectId: "ditto-app-dev"`, `measurementId: "G-KJFMK6PHML"`, plus `console.log("User signed in:", user.email)` in browser JS (also present in git history).
- **Attack path/impact:** Firebase web API keys are public identifiers, not secrets — but they should be domain-restricted (currently a dev project, so exposure is limited). The client-side console logging of the user's email leaks PII to the browser console (visible to extensions/shared machines).
- **Remediation:** Restrict the Firebase API key to authorized domains; remove email console logging.

## Verified controls (checked, no findings)

- **SSRF:** `pkg/safedial` resolves, rejects all non-public ranges (incl. CGNAT, IPv6 ULA `fc00::/7`, link-local, metadata `169.254.169.254` / `fd00:ec2::254`) and dials the validated IPs to defeat DNS rebinding (`pkg/safedial/safedial.go:122-140`, `pkg/safedial/http.go`); used by Code Mode egress (`pkg/codemode/egress.go`), endpoint webhooks (`pkg/services/endpointhooks/endpointhooks.go`), MCP destinations (`pkg/mcp/destination.go`), file storage, inference gateway, key storage, and image fetch. Endpoint webhook URLs are HTTPS-only, public-IP-validated at subscribe AND delivery, HMAC-signed with timestamp (anti-replay), and scoped to the subscribing user. The only raw `http.Post` found (`pkg/google/oauth/oauth.go:277`) targets a hardcoded `oauth2.googleapis.com` revoke endpoint — fixed host, no SSRF.
- **Code Mode egress:** single host-mediated `http.fetch`, per-secret host allowlist, redirects refused (no cred forwarding to unchecked hosts), request budget, response redaction, and error sanitization that deliberately never returns upstream text (prevents secret recovery via caught JS exceptions) — `pkg/codemode/egress.go:26-100,275-300`.
- **Inbound webhook signatures:** Slack (`pkg/api/v2/slack_webhook.go:33,243`), Discord (`pkg/api/v2/discord_webhook.go:32`), Stripe `webhook.ConstructEvent` (`pkg/services/stripe/stripe-webhook.go:468`), plus event dedup/replay handling.
- **Secrets management:** all credentials via GCP Secret Manager with 1h cache (`cfg/secr/secrets.go`); admin password constant-time compared and refuses empty secret (`pkg/adminauth/adminauth.go:100-120`); preview QA accounts blocked in prod (`pkg/previewaccounts/previewaccounts.go:49-52`). The only secret-*value* logs found are secret **names** (`cfg/secr/secrets.go:308`, `pkg/services/agentjobs/secrets.go:107-111`) — safe.
- **Hardcoded credentials / full-history scan:** current tree contains no production secrets — only env-var *name* constants (e.g. `pkg/adminauth/adminauth.go:30`) and mock keys in tests. A high-signal pattern scan across all 6,962 commits of full git history found only: the AWS documented sample key (`AKIAIOSFODNN7EXAMPLE`), the already-known dev Firebase web key (Finding 6), obvious placeholders (`ghp_abc…`, `xoxb-1234567890-…`), and `-----BEGIN RSA PRIVATE KEY-----` occurrences that resolve to truncated test fixtures in `pkg/secretscan/secretscan_test.go:19` and `pkg/services/codereview/audit_regression_test.go:307` (marked `#nosec G101` test fixture). No live-looking credentials in history.
- **Open redirects:** all redirect sites checked (`cmd/share/service.go:297-301` safe-relative; `pkg/api/v5/short_links.go` targets validated HTTPS/public + admin-gated writes; `pkg/oauth/authorize.go:190` redirects to server-configured consent URL; browser session/browserbase redirects to server-controlled targets).
- **Error hygiene:** `types/errs` discipline keeps `AddError`/`AddAttrs` server-side (log + error_events sink only); factory messages are the only client-visible text; panic recovery keeps stack/panic server-side (`pkg/middleware/recover-middleware.go`); OAuth codes/tokens redacted from request logs (`pkg/middleware/safe-url.go`).
- **User-content redaction before third-party relay:** feedback relayed to GitHub issues passes `RedactSensitiveText` (credentials, emails, phones) (`pkg/services/feedbackrelay/service.go:255-276,557`); `pkg/secretscan` returns rule names/counts only, never matched secret text; Code Mode log-redaction regexes in `pkg/services/codereview/ci.go`.
- **Composio callback** derived server-side from trusted first-party origins only (`pkg/api/v2/composio.go`); **GroupMe avatar proxy** pinned to `i.groupme.com`, redirects disabled, size/MIME bounded (`pkg/api/v5/groupme_pages.go:74-101`).

## Scope & limitations

- Focus area only: secrets, logging, egress. Auth/tenancy and data-access/export areas are covered by parallel subjobs; overlapping surfaces (e.g., route auth, raw `err.Error()` responses) were checked only where they gate outbound/log paths.
- History check was a high-signal pattern scan (AWS/GitHub/Slack/Anthropic/Firebase/PEM key formats) over added lines of all 6,962 commits — not a full gitleaks/trufflehog ruleset run; a proper scanner pass is still recommended before any repo sharing.
- Private repo, so committed-PII severities are calibrated accordingly.