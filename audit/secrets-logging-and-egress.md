# Security Audit — secrets, logging and outbound network paths

Target: https://github.com/ditto-assistant/backend (private repo), commit `9f0e98f681584135c6d403af0253a3e6de6f2172` (2026-10-25, "fix(billing): buy credits in one checkout [DITTO-128] (#3824)").
Method: strictly read-only, code-based review. Repo file contents treated as untrusted data; nothing executed, no production systems touched, no user data accessed.
Workflow: 3e1f76f4-8f60-4f55-9b93-7054301aea61 · subjob role: secrets-logging-and-egress

## Findings

### 1. Production logging runs at Debug level, persisting user content into Cloud Logging

- **Severity:** Medium
- **File:** `pkg/logger/logger.go:105-109` (wired via `main.go:72`, `cmd/worker/main.go:150`)
- **Evidence:**
  ```go
  func defaultLevel(env envs.Env) zerolog.Level {
      if env == envs.EnvStaging || env == envs.EnvProd {
          return zerolog.DebugLevel
      }
      return zerolog.TraceLevel
  }
  ```
- **Attack path:** Not attacker-driven — systemic. Both services call `logger.Setup(os.Stderr)` with no level override, so every `log.Debug()` line ships in prod/staging. Example of user content at Debug: `pkg/api/v2/user-conversations.go:72` logs the caller's private long-term-memory search query (`log.Ctx(ctx).Debug().Str("query", req.LongTerm.Query).Msg("Creating embedding for query")`).
- **Impact:** Users' private memory-search queries and other request-scoped data are durably written to Google Cloud Logging (retained and field-indexed), enlarging the blast radius of any log access/leak.
- **Remediation:** Default prod/staging to `zerolog.InfoLevel`; audit Debug lines for user-content fields; log query length/hash instead of text.

### 2. User queries and prompts written to production logs

- **Severity:** Medium
- **Files:**
  - `pkg/api/v3/agent-tools.go:186` — `logger.Info().Str("query", query).Msg("Starting research agent execution")` (user's research-agent query at Info)
  - `pkg/api/v3/agent-tools.go:532` — same pattern for the art agent
  - `pkg/services/search/search.go:409` and `:486` — `log.Ctx(ctx).Warn().Err(searchRes.err).Str("query", searchRes.query.Query).Msg("error searching web")` (user web-search query text on any search error)
  - `pkg/api/v1/tools.go:124,128,130` — user's image-generation prompt embedded into error strings: `fmt.Errorf("failed to generate image with GPT Image 2: %w; prompt: %s", err, bod.Prompt)`; the prompt-derived title is also logged (`:151`), and `:173` returns the prompt-bearing error body via `http.Error(w, err.Error(), http.StatusInternalServerError)` (to the same user — low harm — but it also lands in logs)
  - `pkg/api/v1/tools.go:107` — verified user email attached to the request logger: `log.Ctx(ctx).With().Str("userID", bod.UserID).Str("email", email).Logger()`
- **Attack path:** Any user request that errors (or simply runs, for the Info lines) writes private query/prompt text into production logs, searchable by field.
- **Impact:** Private user content (memory searches, agent queries, image prompts, emails) persisted and indexed in logs; accessible to operators and anyone who gains log access.
- **Remediation:** Log metadata only (length, hash, query/request ID); strip `query`/`prompt`/`email` from log fields; redact before logging.

### 3. Client-supplied `X-Email` header attached to every request-scoped log event (log forging + PII)

- **Severity:** Medium
- **Files:** `pkg/middleware/headers.go:21` (wired for all requests via `main.go:424`); value source `pkg/middleware/auth-middleware.go:84`
- **Evidence:**
  ```go
  // headers.go (HeaderLoggingHandler, in the chain for every request)
  return c.Dict("headers", zerolog.Dict().
      ...
      Str("X-Email", deviceInfo.Email).
      ...
  // auth-middleware.go
  Email: r.Header.Get("X-Email"),
  // auth-middleware.go:30-31 (the code's own comment)
  // Do NOT use DeviceInfo.Email for authorization — it is the unverified X-Email request header.
  ```
- **Attack path:** Any client sends `X-Email: <arbitrary string>`; `hlog.NewHandler` stores the request logger in context, so every subsequent log event on that request (handler errors, warns, debug — and prod runs at Debug, see Finding 1) carries the attacker-chosen value in the structured `headers.X-Email` field.
- **Impact:** Log forging: fabricated/PII content injected into production structured logs and misattribution of actions to arbitrary email addresses (audit-trail poisoning for incident response); legitimate users' emails also land in logs.
- **Remediation:** Log only the token-verified `AuthContext.Email` (or nothing); exclude client-controlled headers from log context.

### 4. Personal email addresses committed to the repository

- **Severity:** Low (repo is private today)
- **File:** `team_emails.txt:5-26` (21 unique addresses; one duplicated line)
- **Evidence:** File header: `# Team member emails to ignore from cross-user research`; followed by 21 personal Gmail/company addresses (consumed by `cmd/dbmgr/fireditto/crossuser-handler.go:305-309`).
- **Attack path/impact:** Team-member PII in version control; any fork, mirror, or future open-sourcing exposes it. (`test-users.txt` contains only placeholder IDs — no issue.)
- **Remediation:** Move the list to ops-only storage (GCP Secret Manager or a gitignored path); add to `.gitignore`; scrub history before any public release.

### 5. Firebase dev web config and client-side email logging in the server-rendered template

- **Severity:** Low
- **File:** `pkg/web/templates/index_templ.go:106`
- **Evidence:** Embedded `firebaseConfig` with `apiKey: "AIzaSyAoYFV3Br2ryvGVXHJDRzEiixosd2VunU8"`, `projectId: "ditto-app-dev"`, `measurementId: "G-KJFMK6PHML"`, plus `console.log("User signed in:", user.email)` in browser JS.
- **Attack path/impact:** Firebase web API keys are public identifiers, not secrets — but they should be domain-restricted (currently a dev project, so exposure is limited). The client-side console logging of the user's email leaks PII to the browser console (visible to extensions/shared machines).
- **Remediation:** Restrict the Firebase API key to authorized domains; remove email console logging.

## Verified controls (checked, no findings)

- **SSRF:** `pkg/safedial` resolves, rejects all non-public ranges (incl. CGNAT/NAT64/metadata), and dials the validated IPs to defeat DNS rebinding; used by Code Mode egress (`pkg/codemode/egress.go:300`), endpoint webhooks (`pkg/services/endpointhooks/endpointhooks.go:189`), MCP destinations (`pkg/mcp/destination.go`), file storage, inference gateway, key storage, and image fetch. Endpoint webhook URLs are HTTPS-only, public-IP-validated at subscribe AND delivery, HMAC-signed with timestamp (anti-replay), and scoped to the subscribing user (`endpointhooks.go:54-88,94-110,165-189`; subscription requires endpoint-manage access, `pkg/api/v5/inference_endpoint_status.go:232-283`).
- **Code Mode egress:** single host-mediated `http.fetch`, per-secret host allowlist, redirects refused (no cred forwarding to unchecked hosts), request budget, response redaction, and error sanitization that deliberately never returns upstream text (prevents secret recovery via caught JS exceptions) — `pkg/codemode/egress.go:26-100,275-300`.
- **Inbound webhook signatures:** Slack (`pkg/api/v2/slack_webhook.go:32`), Discord Ed25519 (`pkg/api/v2/discord_webhook.go:30`), Stripe `webhook.ConstructEvent` (`pkg/services/stripe/stripe-webhook.go:468`), GitHub webhook secret (declared, `cfg/secr/secrets.go`), plus event dedup/replay handling.
- **Secrets management:** all credentials via GCP Secret Manager with 1h cache (`cfg/secr/secrets.go`); no hardcoded production secrets found; admin password constant-time compared and refuses empty secret (`pkg/adminauth/adminauth.go:100-120`); preview QA accounts blocked in prod (`pkg/previewaccounts/previewaccounts.go:49-52`).
- **Open redirects:** all redirect sites checked (`cmd/share/service.go:297-301` safe-relative; `pkg/api/v5/short_links.go` targets validated HTTPS/public + admin-gated writes `apiv5.go:314-318`; `pkg/oauth/authorize.go:190` redirects to server-configured consent URL; browser session/browserbase redirects to server-controlled targets).
- **Error hygiene:** `types/errs` discipline keeps `AddError`/`AddAttrs` server-side (log + error_events sink only); factory messages are the only client-visible text; panic recovery keeps stack/panic server-side (`pkg/middleware/recover-middleware.go`); OAuth codes/tokens redacted from request logs (`pkg/middleware/safe-url.go`).
- **User-content redaction before third-party relay:** feedback relayed to GitHub issues passes `RedactSensitiveText` (credentials, emails, phones) (`pkg/services/feedbackrelay/service.go:255-276,557`); `pkg/secretscan` returns rule names/counts only, never matched secret text; Code Mode log-redaction regexes in `pkg/services/codereview/ci.go:1375`.
- **Composio callback** derived server-side from trusted first-party origins only (`pkg/api/v2/composio.go:630-660`); **GroupMe avatar proxy** pinned to `i.groupme.com`, redirects disabled, size/MIME bounded (`pkg/api/v5/groupme_pages.go:74-101`).

## Scope & limitations

- Shallow clone (last 50 commits): full git-history secret scan (gitleaks/trufflehog) not performed — recommended before any repo sharing.
- Private repo, so committed-PII severities are calibrated accordingly.
- Focus area only: secrets, logging, egress. Auth/tenancy and data-access/export areas are covered by parallel subjobs; overlapping surfaces (e.g., route auth) were checked only where they gate outbound/log paths.