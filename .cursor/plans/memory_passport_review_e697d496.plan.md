---
name: Memory Passport Review
overview: Comprehensive code review of `feat/memory-passport` on backend/ and ditto-app/. Found 6 ship-blockers and ~20 majors across the new service, HTTP API, DB layer, and Settings UI. Runtime browser validation is queued for Phase 2 (requires agent mode).
todos:
  - id: fix-blockers
    content: "Backend: fix verification-key auth allowlist, schema-sync passport_imported_users, idempotent imports (VendorID → CreatePairV2), persist subjects/links in runCommit, durable JobStore"
    status: completed
  - id: fix-ui-commit
    content: "Frontend: rework includeSessions logic so partial imports actually work (or remove session toggle UI until backend supports excludeSessions / full session list)"
    status: completed
  - id: majors-backend
    content: "Backend: unique partial index for active passport key, surface 4xx for client parse errors, stream export instead of buffering, fix Claude/Gemini VendorID collisions, drop assistant-only ChatGPT turns"
    status: completed
  - id: majors-frontend
    content: "Frontend: split PassportTabContent into modules, migrate to useDittoQuery/createMutation, add commit confirmation dialog, surface poll errors, enforce enabledVendor gate, use parseDittoErrorResponse for upload/export"
    status: completed
  - id: split-scope
    content: "Split unrelated work out of this branch: TOS/age-acknowledgement revert, Agents settings tab removal, Hermes/OpenClaw connect rewrite, logout localStorage preservation"
    status: completed
  - id: tests
    content: "Add tests: concurrent key issue, runCommit idempotency, claude/gemini adapter happy paths, PassportTabContent session-toggle / poll-error / vendor-gate"
    status: completed
  - id: phase-2-runtime
    content: "Phase 2: switch to agent mode, boot stack with `just local` + `bun run dev`, reproduce blockers in browser, dogfood Settings → Passport on desktop + mobile viewport"
    status: completed
isProject: false
---

## Branches reviewed

- `backend@feat/memory-passport` vs `origin/main` (~6.4k LOC across `pkg/services/passport/*`, `pkg/api/v5/passport.go`, 2 migrations, schema, queries)
- `ditto-app@feat/memory-passport` vs `origin/main` (`src/api/passport.ts`, `src/components/modals/Settings/PassportTabContent.tsx` ~845 lines, `Settings.tsx` + `settingsNav.tsx` diffs)

Three top blockers were independently verified by re-reading the source after the subagent reviews completed.

---

## Architecture at a glance

```mermaid
flowchart LR
  UI["PassportTabContent.tsx (Settings)"] -->|multipart| Import["POST /api/v5/passport/import"]
  UI -->|poll| Job["GET /api/v5/passport/jobs/:id"]
  UI -->|commit| Commit["POST /api/v5/passport/jobs/:id/commit"]
  UI -->|stream zip| Export["POST /api/v5/passport/export"]
  Verifier["heyditto.ai/passport/verify"] -.->|public| Verify["GET /api/v5/passport/verification-key/:kid"]

  Import --> Svc["passport.Service.ParseAndPreview"]
  Svc --> Adapters["Registry: chatgpt | claude | gemini | ditto | paste"]
  Svc --> Jobs["JobStore (in-memory, 15m TTL)"]
  Commit --> Svc2["Service.runCommit"]
  Svc2 --> Memories["memorystore.CreatePairV2"]
  Export --> Keys["passport.Keys (Ed25519, KEK-wrapped)"]
  Export --> Bundle["bundle.go (memories + subjects + links)"]
```

---

## Ship-blockers (must fix before merge)

1. **Public verifier is gated by JWT.** `GET /api/v5/passport/verification-key/{kid}` is intentionally public per `docs/ops/memory-passport-phase-2.md:31`, but `main.go:96-120` does not include it in `WithAllowedPaths` / `WithAllowedPrefixes` / `WithOptionalAuthPrefixes`. Verifier at `heyditto.ai/passport/verify` will return 401. Fix: add `/api/v5/passport/verification-key/` to `WithAllowedPrefixes`. Cite: [`main.go:108-117`](backend/main.go), [`pkg/api/v5/passport.go:385-417`](backend/pkg/api/v5/passport.go).

2. **`passport_imported_users` table missing from `schema.sql`.** Migration `20260518100000_passport_imported_users.sql` creates the table; `query.sql:456-462` `UpsertPassportImportedUser` references it; `schema.sql` only contains `passport_keys` (lines 1189-1656). `just schema-sync` was not re-run after writing the migration. This breaks static `sqlc generate` / CI. Fix: run `just schema-sync`. Cite: [`pkg/database/postgres/schema.sql`](backend/pkg/database/postgres/schema.sql), [`pkg/database/postgres/query.sql`](backend/pkg/database/postgres/query.sql).

3. **Imports are not idempotent.** Per-record `VendorID` is set by every adapter but never threaded to `CreatePairV2` in `memoryToCreatePairRequest` (`service.go:341-368`). Re-importing the same export grows duplicate `memory_pairs` linearly. Docstring at `bundle.go:24-26` promises idempotency. Fix: extend `CreatePairRequestV2` with an upsert-on-`vendor_id` path, or look up existing `(user_id, source, vendor_id)` before insert. Cite: [`pkg/services/passport/service.go:313-368`](backend/pkg/services/passport/service.go), [`pkg/services/passport/bundle.go:24-26`](backend/pkg/services/passport/bundle.go).

4. **Ditto round-trip silently drops the knowledge graph.** `Service.runCommit` only writes `bundle.Memories`; `Subjects` and `SubjectLinks` returned by the Ditto adapter are ignored even though the export bundles them. Fix: in `runCommit`, after memories are written, persist subjects and links via the existing subject store APIs in a single transaction. Cite: [`pkg/services/passport/service.go:207-271`](backend/pkg/services/passport/service.go), [`pkg/services/passport/ditto.go:119-163`](backend/pkg/services/passport/ditto.go).

5. **In-memory `JobStore` breaks multi-instance deploys.** Upload on pod A + poll/commit on pod B → 404. Acceptable for dittobox single-pod today but blocks the k8s/production trajectory implied by the staging-deploy workflow. Fix: back jobs with Postgres (`passport_jobs` table) or Redis; keep the in-memory cache as L1. Cite: [`pkg/services/passport/jobs.go:65-74`](backend/pkg/services/passport/jobs.go).

6. **Commit always sends a 5-session whitelist.** UI builds `includeSessions` from `job.sample` (backend `buildSample` caps at 5). Backend `filterBundle` treats non-empty `includeSessions` as a strict allowlist. A ChatGPT export with hundreds of sessions commits only memories from those ≤5 preview sessions while the UI shows full `counts.memories`. Inversely, excluding every visible session yields `include = []`, so the body is omitted and **everything** commits. Fix: change UX to ask the user the inverse question ("Exclude any sessions?") and send `excludeSessions` (requires backend support), or list all sessions in the job and only send `includeSessions` when the set ≠ full set. Cite: [`src/components/modals/Settings/PassportTabContent.tsx:206-215`](ditto-app/src/components/modals/Settings/PassportTabContent.tsx), [`src/api/passport.ts:127-130`](ditto-app/src/api/passport.ts).

---

## Major issues (fix before "production-ready")

### Backend service

- **No unique partial index for one active key per user.** `idx_passport_keys_active` is non-unique. `GetOrIssueActive` reads-then-inserts without a transaction → two concurrent first-exports can persist two active keys; `GetActivePassportKey` then resolves nondeterministically by `created_at DESC`. Fix: `CREATE UNIQUE INDEX … ON passport_keys (user_id) WHERE status = 'active'` and wrap in `INSERT … ON CONFLICT DO NOTHING RETURNING …`. Cite: [`pkg/services/passport/keys.go:64-76`](backend/pkg/services/passport/keys.go), [`pkg/database/postgres/query.sql:431-443`](backend/pkg/database/postgres/query.sql).
- **Key rotation/revocation modeled but unimplemented.** `KeyStatusRotated` / `KeyStatusRevoked` constants exist; no endpoint, no revoke check in `LookupPublicKey`. A revoked key still returns `200` from the verification endpoint. Cite: [`pkg/services/passport/keys.go:38-90`](backend/pkg/services/passport/keys.go).
- **Cross-user Ditto import.** `manifest.Subject.UserID` is never compared to the importer. Any signed passport can be imported into any account. Product call — if intentional, document it; if not, reject mismatched subject IDs unless the importer also signs an attestation. Cite: [`pkg/services/passport/ditto.go:110-121`](backend/pkg/services/passport/ditto.go).
- **Assistant-only ChatGPT turns will fail commit.** `chatgpt.go:217-222` emits memories with empty `Prompt`/`Input`; `CreatePairV2` validates non-empty `Input` unless `source == "realtime"`. These increment `Errors`. Fix: pair orphan assistant turns with a preceding user-system marker or drop them at parse time with a counter. Cite: [`pkg/services/passport/chatgpt.go:217-222`](backend/pkg/services/passport/chatgpt.go).
- **`VendorID` collisions in Claude / Gemini adapters.** Both use `len(bundle.Memories)` (global counter) as part of the ID, not a per-conversation index — duplicates and unstable IDs on re-import. Cite: [`pkg/services/passport/claude.go:129-131`](backend/pkg/services/passport/claude.go), [`pkg/services/passport/gemini.go:114`](backend/pkg/services/passport/gemini.go).
- **Export materializes whole dataset in RAM.** All `memory_pairs`, subjects, links read into slices, serialized to JSON in memory, then zipped. OOM risk for large accounts even though the zip output streams to `w`. Fix: stream JSONL writes directly into the zip writer, paginate DB reads, drop already-serialized rows. Cite: [`pkg/services/passport/export.go:124-233`](backend/pkg/services/passport/export.go).
- **Export degrades structured content.** Reads only `prompt`/`response`; loses `input`/`output` arrays (multimodal, tool calls). Ditto→Ditto round-trip flattens to text. Cite: [`pkg/services/passport/export.go:253-274`](backend/pkg/services/passport/export.go), [`pkg/services/passport/ditto.go:154-163`](backend/pkg/services/passport/ditto.go).
- **Rate limit consumed before success.** `AllowImport` / `AllowExport` record the timestamp before parse/export runs (`ratelimit.go:45`). A 500 from the server still burns the user's 15m / 1h window. Fix: record only on successful parse/export, or use a two-phase reserve/commit. Cite: [`pkg/services/passport/ratelimit.go:33-47`](backend/pkg/services/passport/ratelimit.go), [`pkg/api/v5/passport.go:133-138,357-362`](backend/pkg/api/v5/passport.go).
- **Commit stuck in `committing` after crash.** `ClaimForCommit` is one-way; no timeout-based unstick. Cite: [`pkg/services/passport/jobs.go:139-151`](backend/pkg/services/passport/jobs.go).
- **`Service.SetDone` always called even on `Errors == total`.** No retry path; user must re-upload. Cite: [`pkg/services/passport/service.go:207-271`](backend/pkg/services/passport/service.go).
- **`SetDone` swallow:** `MarkUsed` errors swallowed (acceptable, but log at debug). Cite: [`pkg/services/passport/keys.go:96-100`](backend/pkg/services/passport/keys.go).
- **Doc/impl drift on bundle versioning.** `bundle.go:24-26` says adapters must refuse higher major versions; nothing enforces. Cite: [`pkg/services/passport/bundle.go:24-26`](backend/pkg/services/passport/bundle.go).

### Backend API / DB

- **Import parse errors return 500 instead of 400.** `errPassportImportFailed` blanket maps adapter failures (bad zip, missing `conversations.json`, malformed JSON) to 500. Cite: [`pkg/api/v5/passport.go:161-164`](backend/pkg/api/v5/passport.go).
- **Export sets headers before streaming.** If `WritePassport` errors after the first byte, the client gets a truncated zip with `200`. Fix: buffer the first chunk to validate, or write to a temp file, or surface a trailing error file in the zip. Cite: [`pkg/api/v5/passport.go:364-370`](backend/pkg/api/v5/passport.go).
- **Swagger `vendor` enum stale.** `apiv5_swagger.yaml:1228-1233` lists only `chatgpt`; runtime registers `chatgpt | ditto | claude | gemini | paste`. Cite: [`pkg/api/v5/docs/apiv5_swagger.yaml`](backend/pkg/api/v5/docs/apiv5_swagger.yaml), [`pkg/services/passport/adapter.go:14-24`](backend/pkg/services/passport/adapter.go).
- **Unrelated TOS / age-acknowledgement SQL removed on this branch.** `app_queries.sql` drops `AcceptLatestTermsOfServiceWithAgeAcknowledgement` and the `user_acknowledgements` migration is reverted. Split into a separate PR; this is product/legal-sensitive and should not ride on the passport branch. Cite: [`pkg/database/postgres/app_queries.sql`](backend/pkg/database/postgres/app_queries.sql), [`pkg/database/migrations/20260517120000_terms_of_service_2_0_age_18.sql`](backend/pkg/database/migrations/20260517120000_terms_of_service_2_0_age_18.sql) (deleted).
- **`CommitPassportImport` body has no size cap.** `includeSessions` array is unbounded. Cite: [`pkg/api/v5/passport.go:210-215`](backend/pkg/api/v5/passport.go).
- **`memory_pairs` export filter only on `user_id`.** May scan extra `kg_id` rows. Cite: [`pkg/database/postgres/query.sql`](backend/pkg/database/postgres/query.sql) list queries.

### Frontend (`ditto-app`)

- **Poll errors silently swallowed.** `if (result.err || !result.ok) return` in the poll effect — UI stays on "Parsing…" forever on intermittent 5xx, with no toast. Cite: [`src/components/modals/Settings/PassportTabContent.tsx:137-144`](ditto-app/src/components/modals/Settings/PassportTabContent.tsx).
- **No confirmation before commit.** Import writes irreversibly into the live memory graph. Other destructive actions in Settings (MCP revoke, account delete) use `showConfirmationDialog`; passport import does not. Cite: [`src/components/modals/Settings/PassportTabContent.tsx:666-687`](ditto-app/src/components/modals/Settings/PassportTabContent.tsx).
- **No success toast after commit.** Only upload toast fires; commit completion is silent. Cite: [`src/components/modals/Settings/PassportTabContent.tsx:195-222`](ditto-app/src/components/modals/Settings/PassportTabContent.tsx).
- **`enabledVendor` always returns true.** "Coming soon" copy on Claude/Gemini cards but uploads still accepted. Cite: [`src/components/modals/Settings/PassportTabContent.tsx:151,363-371`](ditto-app/src/components/modals/Settings/PassportTabContent.tsx).
- **Upload/export errors bypass shared parser.** `uploadPassportImport` / `exportPassportZip` raw-decode the response and miss `parseDittoErrorResponse`, so 429 / 413 / 503 surface as `HTTP 403: {…}` instead of a typed `DittoBackendError`. Cite: [`src/api/passport.ts:163-169,235-242`](ditto-app/src/api/passport.ts).
- **Large upload has no byte progress.** 500 MB cap on backend; the button shows only a spinner. Use `XMLHttpRequest` (or fetch + Streams) for progress events. Cite: [`src/components/modals/Settings/PassportTabContent.tsx:352-363`](ditto-app/src/components/modals/Settings/PassportTabContent.tsx).
- **`PassportTabContent.tsx` is 845 lines.** Split into `passport/PassportTabContent.tsx` (shell) + `ExportPassportCard.tsx` + `ImportPassportCard.tsx` + `FileDropzone.tsx` + `JobPanel.tsx` (with `PreviewSummary`, `CommittingSummary`, `DoneSummary`, `SessionList`) + `vendorDetails.ts` + `formatters.ts`. Cite: [`src/components/modals/Settings/PassportTabContent.tsx`](ditto-app/src/components/modals/Settings/PassportTabContent.tsx).
- **Should use `useDittoQuery` / `createMutation`.** Current code uses `createResource` + manual signals + `setInterval` polling. Per `ditto-app/CLAUDE.md`, `useDittoQuery` is the preferred pattern (auto-disabled until auth, userId in key, Zod, fallback). Cite: [`src/components/modals/Settings/PassportTabContent.tsx:108-149`](ditto-app/src/components/modals/Settings/PassportTabContent.tsx).
- **Scope creep in same PR:** Agents settings tab (`AgentIntegrationsTabContent`) and Hermes/OpenClaw connect screens are deleted; logout `localStorage` preservation logic changed. Unrelated to passport — split out. Cite: [`src/components/modals/Settings/settingsNav.tsx`](ditto-app/src/components/modals/Settings/settingsNav.tsx), [`src/components/modals/Settings/Settings.tsx`](ditto-app/src/components/modals/Settings/Settings.tsx) diffs.

### Frontend a11y / UX nits

- `FileDropzone` is a plain `div` with drag handlers — add `role="region"`, `aria-label`, and keyboard activation for the inner button (already partial). Cite: [`src/components/modals/Settings/PassportTabContent.tsx:553-616`](ditto-app/src/components/modals/Settings/PassportTabContent.tsx).
- Raw `<select>` / `<textarea>` instead of shadcn `Select` / `Textarea` used elsewhere in the app. Cite: [`src/components/modals/Settings/PassportTabContent.tsx:267-310`](ditto-app/src/components/modals/Settings/PassportTabContent.tsx).
- `handleReset` does not clear `pasteJSON` or `selectedVendor`. Cite: [`src/components/modals/Settings/PassportTabContent.tsx:224-229`](ditto-app/src/components/modals/Settings/PassportTabContent.tsx).
- Polling `setInterval` does not guard against overlapping in-flight requests. Cite: [`src/components/modals/Settings/PassportTabContent.tsx:141-144`](ditto-app/src/components/modals/Settings/PassportTabContent.tsx).

---

## Test coverage gaps (suggested additions)

- **Backend service**: `service_test.go` for `runCommit` (happy path, partial failure, `filterBundle`, embed batch failure, subject persistence once added, idempotency on re-import).
- **`keys_test.go`**: concurrent `GetOrIssueActive` (verify unique-active invariant after fix), decrypt failure with wrong KEK, revoked-key lookup behavior.
- **`jobs_test.go`**: TTL eviction mid-commit, concurrent claim, cross-user 404.
- **`export_test.go`**: round-trip self-import determinism, manifest hash stability, zip integrity, OOM regression with 10k memories.
- **Claude / Gemini / paste adapters**: minimal happy-path + 1 malformed case each (zero current coverage).
- **Frontend**: `PassportTabContent.test.tsx` covering session toggle → `includeSessions` payload, poll-error toast, commit confirmation, vendor `enabled` gate. The whole `Settings` test file was deleted on this branch; this tab needs at least smoke coverage.

---

## What's good (briefly)

- Crypto primitives in `aead.go` (AES-256-GCM, random nonce, prefix layout) and `signer.go` (Ed25519 over canonical manifest bytes, 80-bit KID) are implemented correctly.
- Ditto integrity model — manifest hash chain + per-file SHA-256 + Ed25519 — is the right design; tamper test exists.
- Adapter registry pattern is clean; upload size limits and multipart handling are correct.
- Job ownership scoping in `JobStore.Get` / `ClaimForCommit` prevents cross-user reads.
- Graceful degradation when KEK is missing (export disabled, app boots).
- Doc quality in the new package is unusually high.
- Frontend covers all authenticated v5 endpoints; Zod schemas match backend; analytics events fire; mobile horizontal tab strip lands passport navigation on small screens.
- Migration design for `passport_keys` (composite PK, FK cascade, partial index, global unique kid, timestamptz, CHECK on status) is solid — just missing the unique-active constraint.

---

## Recommended Phase 2 (runtime validation)

If you switch me to agent mode I will:

1. Boot `just local` (Postgres + migrations + backend on `:3400`), `bun run dev` in ditto-app on `:3000`.
2. Reproduce the 6 blockers in the browser:
   - Hit `/api/v5/passport/verification-key/test` without a token → expect 401, confirm fix needed.
   - Upload ChatGPT export, observe ≤5 session sample, commit, verify only sample-session memories appear (via SQL count and the conversations UI).
   - Re-import the same export, verify duplicate `memory_pairs`.
   - Round-trip Ditto export → Ditto import → query subjects/links, confirm graph is missing.
   - Kill backend mid-commit, observe stuck job.
   - Run `just schema-sync` to confirm the `passport_imported_users` drift surfaces.
3. Dogfood the full Settings → Passport tab on desktop and a mobile viewport: drag-drop, paste JSON, accessibility (keyboard + tab order), error toasts, export download, verifier link.
4. File a remediation PR (or staged commits) following the issue order above: blockers first, then majors grouped by layer.

---

## Suggested merge gate

Before approving merge:

- [ ] Fix Blockers 1, 2, 3, 6 (low-effort, high-impact).
- [ ] Decide on Blocker 4 scope (subjects/links) and either implement or remove subjects/links from the Ditto export to avoid misleading users.
- [ ] Decide on Blocker 5 (JobStore durability) and either implement a Postgres-backed store or document the single-instance constraint.
- [ ] Split unrelated changes (TOS revert, Agents tab removal, Hermes/OpenClaw, logout localStorage) into separate PRs.
- [ ] Add at least: `keys_test.go` concurrent issue test, `service_test.go` round-trip idempotency test, `PassportTabContent` session-toggle test.
- [ ] Re-run `just schema-sync`, `just generate`, `just test`, `bun run lint`, `bun run build`.
