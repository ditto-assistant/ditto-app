# Ditto App - Development Guide

## Temporary CI cost pause (DITTO-843)

Heavy automatic validation (unit tests, simulators, native mobile, knip,
faircopy) remains paused; retained full workflows have `.yml.disabled`
extensions. A minimal GitHub Actions fast gate (`.github/workflows/ci-fast.yml` runs
`oxfmt --check`, `oxlint`, and `tsgo` on one standard runner) runs automatically on
PRs to keep the core static baseline green. Run the affected unit/contract
tests on an Omni Aura Boat sandbox and record their scope/results in the PR.
Keep Ditto Review and user-visible manual QA. See
[the canonical cost audit and pause policy](https://github.com/ditto-assistant/backend/blob/main/docs/ci-cost-pause.md).
Keep preview, release, migration-numbering and cleanup workflows active.

### Verified green baseline on `main`

The core validation baseline on `main` is maintained **green** (zero skipped
or quarantined tests; do not re-prove a clean `origin/main` checkout side by
side before trusting failures on your branch):

- `bun run typecheck` (`tsgo -p . && tsgo -p apps/auth`)
- `bun run lint` (`oxlint -c .oxlintrc.json`)
- `bun run format:check` (`oxfmt --check`)
- `bun run test` (full Vitest unit suite; never run against a symlinked `node_modules`)
- `bun run test:lint-rules` and `bun run capabilities:check`
- `bun test ./scripts/ci ./scripts/tests/ui-stability-mutation-utils.test.ts ./scripts/tests/backroomPreviewOAuth.test.ts ./scripts/tests/sessionCookieScope.test.ts ./scripts/tests/shareBridgeDiagnosis.test.ts`

Separate static/coverage audits that were paused with CI
(`check:notification-surfaces`, `check:feed-scroll-writers`,
`check:simulator-coverage`) still carry pre-existing violations on `main` and
are tracked separately from the core baseline above.

## Graphs & Companies — GLOSSARY (read this first)

The graph/company model (mirrors the backend AGENTS.md). Quick orientation:

- **graph** = a backend `apps` row `kind='graph'` (an _app_ is `kind='app'`).
  "Dedicated graph", "company graph", "app graph" are all graphs with different
  owners. The FE type is `AppResponse` (`appID`, `name`, `kind`, `parentAppID`);
  a company's graphs use `CompanyGraph` (`appID`, `kgID`, `role`, `isMain`).
- **kg_id** = the backend graph id `app_<appID>_<ownerUid>` ("" / `main` = the
  user's main memory). The ACTIVE graph kg is `useActiveGraphKgID()`; pass it as
  the v5 `?graph=` param (NOT the alias).
- **company** owns graphs via the backend `resource_acl` (graph→company role).
  Members inherit the company's role; **Viewer** reads (+ can mint read-only
  keys), **Editor** reads & writes (+ read-write keys), **Admin/Owner** manage.
  `Company.role` is the caller's role; `kind` is 'company' vs 'personal'.
- **graph key** = a CI/agent MCP key scoped to one graph (mint/list/revoke/
  threads); a Viewer-minted key is read-only.
- **sharing UI** = General access (Private/Friends/Public) + a **Company access**
  row (share with a company at a role) — Google-Docs style.

### FE file INDEX (graph + company system)

- API: `src/api/companies.ts` (companies, invite links, join, `joinLinkFor`,
  company graphs), `src/api/appStore.ts` (graphs, graph keys + threads, graph
  shares, transfers, `createDedicatedGraph`/`listCompanyGraphs`/`shareGraph`),
  `src/api/accessibleKnowledgeGraphs.ts`, `src/api/knowledgeGraphs.ts` (sharing
  settings + friend shares).
- Hooks: `src/hooks/useCompanies.ts`, `src/hooks/useAppStore.ts`
  (`useCreateSpace`/`useProvisionCompanyGraph`/`useMintGraphKey`/
  `useGraphShares`/`useShareGraph`), `src/hooks/useAccessibleKnowledgeGraphs.ts`,
  `src/hooks/useActiveGraph.ts` (`useActiveGraphKgID`).
- UI: company/org administration (members, invite links, company graphs,
  transfers, org billing) and developer tooling (dedicated graphs, graph keys,
  apps, Ditto Router endpoints) live in the console repo
  (`ditto-assistant/console`, served at admin.heyditto.ai and
  developer.heyditto.ai). The app only links out to them from Settings →
  Admin & developer (`ConsolesTabContent.tsx`, URLs via `serviceURL`).
  In-app: `KnowledgeGraphsTabContent.tsx` (`GraphSharingPanel`),
  `GraphKeyThreadEditor.tsx`, `CompanyInviteAccept.tsx`
  (`/companies/join/:token`).

## Essential Commands

- Build: `bun run build`
- Dev server: assume the user is running their dev server already
- Lint: `bun run lint` (oxlint)
- Fix linting: `bun run lint:fix` (oxlint --fix)
- Format: `bun run format` (oxfmt)
- Format check: `bun run format:check` (oxfmt --check)
- Typecheck: `bun run typecheck` (tsgo). Covers `src/` **and** `scripts/`
  (including `scripts/tests/`), so a bun script with a missing import or wrong
  signature fails CI instead of throwing at runtime.
- Create release notes: Use the `/release-notes` slash command

## Versioning & Releases

Release-notes automation backfills every missing tagged release in the existing
archive, preserving merged notes. See [release notes and backfill](docs/release-notes.md)
for planning, manual reruns and publication checks.

- **semantic-release**: every merge to main runs the `release` job in
  `.github/workflows/firebase-hosting-merge.yml`, which calculates the next
  version from conventional-commit headers (feat → minor, fix/perf → patch,
  `!`/BREAKING CHANGE → major) and publishes the `vX.Y.Z` tag + GitHub
  Release. It never pushes to main (the org ruleset requires reviewed PRs).
  The deploy build gets the newest tag injected as `VITE_APP_VERSION`, read by
  `src/lib/appVersion.ts`.
- **The newest `v*` tag is the released version.** `package.json` follows it:
  the automated release-notes PR (`chore(release): vX.Y.Z release notes`)
  sets `package.json` to the tagged version alongside the What's New JSON.
  Dev/preview/simulator builds read `package.json` directly.
- **Deliberate version jumps** (e.g. a new major line): raise `package.json`
  in a reviewed PR. When `package.json` is ahead of the newest tag, the
  release job tags that commit as the new baseline instead of running
  semantic-release.
- **PR-title convention**: PR titles become the squash-merge commit headers,
  so `.github/workflows/pr-title.yml` checks
  `<type>(<scope>)?: <subject>` with an optional leading `[backend:...]`
  marker. The shared pattern lives in `scripts/release/commit-parser.mjs`.
  Non-conventional titles still merge but never cut a release.
- **Android versions are derived, never hand-edited.** `android/app/build.gradle`
  computes `versionName` (the semver string) and `versionCode`
  (`major×1000000 + minor×1000 + patch`) from `DITTO_APP_VERSION` when set (the
  release workflow passes the release tag on the merge commit it ships),
  otherwise from the higher of `package.json` and the newest `vX.Y.Z` tag
  reachable from `HEAD`. Do not reintroduce literal `versionCode` / `versionName` values.
  Read the resolved values with `cd android && ./gradlew -q :app:printVersion`.
  `.github/workflows/android-release.yml` ships each new release to the Play
  internal track; see `docs/android-release.md`.
- **iOS versions are derived the same way.** `ios/App/scripts/app-version.sh`
  ports the Gradle logic (same inputs, formula and bounds; overrides
  `DITTO_IOS_VERSION_NAME` / `DITTO_IOS_BUILD_NUMBER`) and a "Stamp app
  version" Run Script phase writes it into the built `Info.plist` of both the
  App and DittoLiveActivities targets, so the two stores ship the same version
  and build number. The pbxproj `MARKETING_VERSION` / `CURRENT_PROJECT_VERSION`
  are display-only. Print the resolved values with
  `ios/App/scripts/app-version.sh`. iOS uploads are still manual (DITTO-1590).

## PR Preview Backend Pinning

Firebase PR previews use the production API by default. Testers sign in with
their own accounts and exercise live production data through the usual API
permissions. The workflow provisions no backend and mints no QA accounts by
default. `[backend:prod]` explicitly selects the same behavior.

For backend changes or isolated test data, add `[backend:main]` or
`[backend:feature/my-branch]`. The workflow deploys that backend branch at
`https://pr-N-api.heyditto.ai` with a tester database, links it to the Firebase
preview, and publishes a Backroom link for staff test logins. If no fresh
allowlisted template is available, the backend starts from a clean database
with synthetic test accounts. Rerun the preview after a backend push. Retrying
the same backend commit preserves its healthy database. Closing the owning
frontend PR removes the backend and database.

Use `[backend:preview/pr-N]` to share an existing frontend PR backend.
The old `qa` and `staging` markers are retired. Pinned builds lock the Dev
settings tab's backend selector.

### Inference host

API-key inference traffic (Claude Code `ANTHROPIC_BASE_URL`, Codex
`model_providers.ditto.base_url`, OpenAI SDK `base_url`) targets
`https://router.heyditto.ai`, a DNS-only hostname that bypasses Cloudflare's
125s proxy read timeout; `https://inference.heyditto.ai` is served as a
compatibility alias. `api.heyditto.ai` keeps serving the app API and MCP;
inference there still works but is legacy-compatible only (older workflow revisions used it; the combined `release-notes.yml`
pipeline uses the direct Router host). The app never hardcodes the production host on a
loaded page: the base URL comes
from the `baseUrl` field of `GET /api/v5/inference/endpoints`, and `pr-N`
previews keep returning their proxied `pr-N-api.heyditto.ai` host. The only
client-side fallback is `INFERENCE_BASE_URL_FALLBACK` in
`src/api/inferenceEndpoints.ts`, used before that list has loaded.

### Preview database contents

Named `pr-N`, `be-N` and `br-N` previews always use a **trimmed** production
snapshot: only allowlisted tester accounts (every `@omniaura.ai` user, Backroom
staff, and any other address staff list in Backroom as an explained exception
that expires within 30 days) and their data. `[db:full]` / `[database:full]`
and `DATABASE_MODE=full` no longer select full clones. Stale database title
markers are ignored and noted in the summary and sticky account comment. For
full production data, use the backend's **Migration rehearsal** workflow
(`.github/workflows/migration-rehearsal.yml` / `previewctl rehearse`), which
uses the newest certified production-replica snapshot without a preview login.

**The QA lane (`staging-api`) may still hold a full production clone.**
DITTO-2772 trims it like every preview, but only once the backend coordinator
change is installed on preview-1 (infra `preview-controller.yml`) _and_ the
lane is then redeployed; until both have happened, treat its data as real user
data. Do not infer the lane's state from this paragraph: the workflow reads
the scope the lane's last deploy recorded (a read-only coordinator `status`),
and the job summary and sticky account comment report it as `trimmed`, `full`
or `unknown`; treat `unknown` like `full`. Merging app code alone is not
enforcement.

### Preview test accounts

Every preview on a non-production backend — the default QA lane, an explicit
staging lane, or a branch preview — mints deterministic QA logins so an agent
can sign in with email + password and test the PR itself. The roster is maintained in
Backroom (Preview accounts) and served by every preview-mode backend at
`GET /api/v2/preview-test-accounts/roster`; the workflow mints whatever that
returns. When the backend serves no roster (an older branch, or a lane outside
preview mode) it falls back to the checked-in `scripts/preview-test-accounts.json`
(free, spark, strong and hero accounts, some with a zero or large balance, some
pre-seeded with fake memories). The sticky comment names which source was used. The
workflow creates one Firebase user per entry as `pr<N>-<handle>@preview-test.heyditto.ai`
with uid `preview-pr<N>-<handle>`, then signs in as each user and calls the
backend's preview-only `POST /api/v2/users/{uid}/preview-test-account` to set
the tier, balance and memories. The account table (handles, emails, tiers,
lane and backend commit) is posted in a sticky PR comment starting with
`<!-- preview-test-accounts -->`; read it with `gh pr view <N> --comments` or
`gh api`. **This repository is public, so the password is never posted** — not
in the comment, the job summary, a log or an artifact. All accounts of a
preview share one password derived from the `PREVIEW_LOGIN_SECRET` GitHub Actions
secret (the scripts read it as `PREVIEW_TEST_ACCOUNT_SECRET`). It was renamed
when it was rotated for the public flip, so a stale branch's workflow finds no
secret and cannot post a password, and the PR-preview mint step runs the
default branch's script from `.preview-control`. Staff read it in Backroom → **Preview logins**
(`https://backroom.heyditto.ai/preview-logins?scope=pr<N>`, which the comment
links) and agents call the Backroom MCP tool `get_preview_login` with `pr<N>`,
`be-<N>` or `br-<N>`. Backroom derives it from the same value (its `PREVIEW_TEST_ACCOUNT_SECRET`
Worker secret), so rotating it means updating both places. Never paste it into a PR,
issue, commit or public log.

Override the roster for one PR with a body block such as
`<!-- preview-accounts {"accounts":[{"handle":"qa","planTier":"hero","memories":true}]} -->`
or disable minting with `<!-- preview-accounts none -->`, then edit the title to
retrigger the preview. `handle` is lowercase kebab-case; `planTier` is free,
spark, strong or hero; `balanceTokens` is an absolute balance; `memories` is
`true` or `{"seed": 101, "count": 24}` (max 200); `orgRole` is `owner`, `admin`
or `member` of a company the preview backend seeds (`orgSlug` names it, default The backend requires `orgSlug` to start with `<scope>-` and refuses companies created outside the preview, so rosters cannot reach another preview's or a real company.
`<scope>-org`, e.g. `pr2660-org`), so the admin and platform consoles can
exercise org management with a test account — the default roster makes `hero`
the owner and `friend` a member of that org, and the unified smoke asserts the
consoles list it in the workspace switcher. A requested role the backend does
not echo back fails the mint.

`features` is a list of feature flag keys (at most 20) the preview backend
turns on for that account, so a feature behind a flag can be tested on the PR's
preview without touching the flag's global setting:

    <!-- preview-accounts {"accounts":[{"handle":"qa","planTier":"hero","features":["workflow_from_chat","workflow_inline_suggestions"]},{"handle":"control","planTier":"hero"}]} -->

Each key becomes a per-user override on that preview's database only, and the
granted keys appear in the comment's **Flags** column. Keys are the ones listed
in Backroom → Feature access (`GET /api/v5/features` as a signed-in user shows
what an account resolves to). A flag that depends on another (inline
suggestions on `workflow_from_chat`, say) only takes effect when both are
listed. An unknown key fails that account with `Feature flags: unknown key(s)`
in the comment, and a backend branch that predates the field fails it with
`backend did not grant` — rebase the backend branch onto main. `features` works
in a PR-body block and in the checked-in roster files; the Backroom-served
roster has no such field, so use the PR-body block. Removing a key from the
block stops requesting it but does not turn the flag off for an account that
already has it; the override lasts until the preview database is reset.

Accounts are deleted from
Firebase when the PR closes: `destroy` removes every login Firebase holds for
the scope, not only the handles in today's roster, and the lane reapers
(`preview-cleanup.yml`'s nightly reconcile, `scheduled-preview-cleanup.yml`)
delete the scope's logins when they retire a closed lane. Anything that still
slips through is caught by the nightly `preview-account-sweep.yml`, which
deletes logins whose PR is CLOSED or MERGED (read live from GitHub; unknown is
spared) and `local-*` logins older than 30 days. It is a dry run unless the
repository variable `PREVIEW_ACCOUNT_SWEEP_APPLY` is `true` or a manual run
checks `apply`; locally, `bun scripts/preview-account-sweep.ts` prints the same
report and `--apply` deletes. The backend refuses this email domain on
production, and the endpoint is a 404 outside preview-mode runtimes, so a
backend branch without the endpoint still gets Firebase logins but reports
"backend lacks endpoint" in the comment.

On the shared QA lane the Firebase identities are per-PR but the database is
not: redeploying the lane restores a fresh snapshot, which drops the plan tier,
balance and seeded memories and leaves plain free users behind. Edit the PR
title to retrigger the preview and they are provisioned again — minting is
idempotent. The sticky comment names the lane and the backend commit it was
serving, so you can tell what you actually tested against.

An app PR whose title links Backroom (`[backroom:<branch>]`, branch previews
only) also gets `staff-admin` and `staff-viewer` from
`scripts/preview-test-accounts.backroom.json` (`backroomRole` admin / viewer)
on top of whichever roster won, e.g. `pr<N>-staff-admin@preview-test.heyditto.ai`,
so `https://pr-N-backroom.heyditto.ai` has accounts that pass the staff gate.
The mint step reads the link from `PREVIEW_SERVICES_FILE`, the manifest
`resolve-preview-services.ts` wrote earlier in the same job. A handle the
roster already defines is kept as is, an empty roster (`none`) stays empty, and
the 12-account cap still applies.

`PLAYWRIGHT_BASE_URL=<preview url> VITE_TEST_EMAIL=... VITE_TEST_PASSWORD=...
bun run test:login` drives a real browser login against a preview.

Google OAuth on a preview works without extra setup: the preview workflow
registers the PR's ephemeral `web.app` domain with Firebase Auth after deploy
(`scripts/sync-firebase-auth-domains.sh --add`) and removes it when the PR
closes, so `signInWithPopup` no longer fails with `auth/unauthorized-domain`.

For a local backend (`just local` in the backend repo, which enables the same
endpoint under `DITTO_ENV=local`), `bun run test-accounts:local` mints the
roster as `local-<user>-<handle>@preview-test.heyditto.ai` using your gcloud
login and the dev Firebase key from `.env.development.local`, and prints the
password; `bun scripts/manage-preview-test-accounts.ts destroy --local`
removes them.

### Backend-only previews

A backend PR with no frontend PR of its own gets a `be-<backend PR>` lane on
prod-2 — the same coordinator, snapshot-restored database and Terraform DNS as
a `pr-N` preview, minus the Firebase build. Hosts are
`https://be-N-api.heyditto.ai` and `https://be-N-share.heyditto.ai`; nothing is
linked, because there is no frontend to link.

QA drives it from the staging frontend. `staging-app.heyditto.ai` is a
Cloudflare-proxied CNAME to Firebase (`ditto-app-dev.web.app`, see infra
`terraform/envs/gcp-frontend`) serving an **unpinned** build, so
`src/lib/apiBase.ts` reads `?apiBase=` at boot and accepts `pr-N-api` and
`be-N-api` hosts as overrides. Open

    https://staging-app.heyditto.ai/login?apiBase=https://be-N-api.heyditto.ai

**with the query on the first load**: the app stores the choice in that
origin's localStorage and keeps talking to `be-N` until you open the staging
frontend with `?apiBase=prod` (or another backend). `app.heyditto.ai` is a
separate origin, so a preview override never leaks into it.

Provision from this repository (GitHub Actions, same `DITTOBOX_*` SSH
secrets as the PR preview flow):

    gh workflow run backend-preview.yml -R ditto-assistant/ditto-app \
      -f action=deploy -f backend_pr=<N> -f branch=<backend branch> [-f sha=<commit>]
    gh workflow run backend-preview.yml -R ditto-assistant/ditto-app \
      -f action=destroy -f backend_pr=<N>

or send `repository_dispatch` type `backend-preview` with
`client_payload: {action, backend_pr, branch, sha}`. The workflow runs
`scripts/manage-preview-backend.ts deploy --kind backend` (request
`{action, kind: "backend", pr, branch, sha}` to previewctl), then
`scripts/manage-preview-test-accounts.ts seed` with `PREVIEW_SCOPE=be<N>`:
accounts are `be<N>-<handle>@preview-test.heyditto.ai` with uid
`preview-be<N>-<handle>` and a password derived from
`PREVIEW_TEST_ACCOUNT_SECRET` + `be<N>`, so they never collide with frontend PR
`N`. The default roster is used (there is no frontend PR body to override it).

The sticky `<!-- preview-test-accounts -->` comment is posted on the **backend**
PR using `BACKEND_REPO_COMMENT_TOKEN` — a fine-grained PAT (or GitHub App
token) on `ditto-assistant/backend` with _Pull requests: write_. If that secret
is missing or cannot write the PR, the same markdown lands in the job summary
and in the `preview-test-accounts-be-N` artifact. Neither carries the
password; read it in Backroom (`get_preview_login` with `be-<N>`). `destroy` removes the lane and the Firebase users for scope `be<N>`.
Concurrency is per backend PR, and a redeploy at the same backend commit keeps
its database, as with `pr-N`.

### Backroom-only previews

A `ditto-assistant/backroom` PR gets a `br-<Backroom PR>` lane on prod-2 and
its own first-party hostname without any ditto-app PR: the coordinator builds
the backend (`main` unless the Backroom PR title pins `[backend:<branch>]`),
restores a trimmed snapshot, and `link` routes that PR's immutable Cloudflare
Worker version at `https://br-N-backroom.heyditto.ai` (API
`https://br-N-api.heyditto.ai`). No app is linked; `APP_BASE_URL` stays the
staging app, exactly as for `be-N`.

Backroom previews (`br-N`, and `pr-N` with `[backroom:<branch>]`) sign in with
Sign in with Ditto through the lane's own public PKCE client
`preview-backroom-<kind>-<N>` (DITTO-703): the lane backend mints it at boot
and publishes it at `<lane api>/.well-known/ditto-preview-backroom`, its only
redirect is `https://<kind>-<N>-backroom.heyditto.ai/auth/callback`, and
Backroom calls the lane's admin API with the person's bearer and no app key.
There is no email/password form on Backroom; the `br<N>-*` test accounts sign in
on the Ditto sign-in and consent screens the lane sends them to. The default
roster is `scripts/preview-test-accounts.backroom.json`: accounts
may carry `backroomRole: "viewer" | "admin"`, which the preview backend turns
into an active `@omniaura` company membership (read-only / write Backroom). A
requested role the backend does not echo back fails the mint — a Backroom
preview nobody can sign in to is worse than a red step. The `member` account
proves the denial path. `scripts/tests/backroom-preview-smoke.ts` then checks
discovery, the redirect allowlist and the three accounts through Continue with
Ditto and consent (shared helpers in `scripts/tests/backroomPreviewOAuth.ts`;
a missing prerequisite is reported as skipped).

The backroom repository's preview workflow dispatches
`.github/workflows/backroom-preview.yml` here (needs its own
`DITTO_APP_DISPATCH_PAT`); by hand:

    gh workflow run backroom-preview.yml -R ditto-assistant/ditto-app \
      -f action=deploy -f backroom_pr=<N> -f backroom_sha=<sha> -f backend_branch=main
    gh workflow run backroom-preview.yml -R ditto-assistant/ditto-app \
      -f action=destroy -f backroom_pr=<N>

`backroom_sha` must already have a successful `Workers Builds: backroom` check;
the workflow resolves that exact immutable version through the read-only
`PREVIEW_SOURCES_*` GitHub App (`PREVIEW_SERVICE_SELECTION={"backroom":"<sha>"}`
in `resolve-preview-services.ts`). The sticky account comment lands on the
**Backroom** PR via `BACKROOM_REPO_COMMENT_TOKEN` (fine-grained PAT, _Pull
requests: write_ on `ditto-assistant/backroom`); without it the markdown goes
to the job summary and the `preview-test-accounts-br-N`
artifact. `scripts/manage-preview-backend.ts --kind backroom` drives the
coordinator with `{action, kind: "backroom", pr, branch, sha}` and
`{action: "link", kind: "backroom", pr, services: {backroom: {url, sha}}}`.

## Hosted-preview QA for drafts and app updates

`scripts/tests/preview-draft-durability-smoke.ts` covers the two things nothing
else in this repo can:

- The simulator disables the PWA and jsdom has no `ServiceWorkerRegistration`.
  Only a hosted build shows that a real deploy installs a worker that WAITS
  and prompts rather than reloading the page out from under someone
  mid-sentence. For the Update button itself,
  `bun run test:simulator-pwa-update:ci` builds two simulator bundles that keep
  the real Workbox worker (`VITE_SIMULATOR_PWA=true`) and presses Update now across
  them in Chromium, including with a slow image in flight in this or another
  tab. Chromium activates a skip-waiting worker only once the outgoing worker
  has answered every request it is handling, so Update now tells that worker
  to abort its open fetches (`public/update-sw.js`); the page reloads and other
  windows retry their broken images on `controllerchange`. Keep any new fetch
  in the worker going through `self.fetch` so it can be dropped.
- A **real page reload** against a real backend is the case composer drafts
  exist for; a unit test's unmount/remount keeps the same JS context.

```
PREVIEW_URL=<preview> QA_EMAIL=prN-hero@preview-test.heyditto.ai \
  QA_PASSWORD=<from Backroom: get_preview_login pr<N>> bun scripts/tests/preview-draft-durability-smoke.ts
```

Add `--await-deploy`, then push a commit, to exercise the update path across a
real deploy boundary.

Two preconditions, both of which produced a confidently wrong diagnosis before
being understood:

- **A page must be service-worker CONTROLLED before a waiting worker can be
  observed.** A worker only enters `waiting` when an existing one controls
  clients, so on a first-ever load a new deploy's worker activates immediately
  and the update path is unobservable. The script reloads once to get there and
  reports `INCONCLUSIVE` rather than passing vacuously; read its
  `controlled=`/`active=` fields before concluding a build never landed. A
  first attempt reported "no new build" while a newer `sw.js` had been served
  for six minutes.
- **The triggering commit must change the BUILT BUNDLE** — `src/`, `public/`,
  `index.html`, `vite.config.ts`. Passing this workflow's `preview` path filter
  is not sufficient: it matches `scripts/**.ts`, but a rebuild whose precache
  manifest is unchanged makes workbox emit a **byte-identical** `sw.js`, so the
  browser finds no update and nothing installs or waits. Two successful builds
  of such a commit served the same `sw.js` etag.

So **the served `sw.js` etag, compared ACROSS builds, is the identity check** —
a green `build_and_preview` is not. A successful rebuild is not a new build.

It never sends a message on any surface. A preview's connected accounts can
reach real people.

## Project Structure

- **src/api/**: API client code and external service integrations
  - API endpoints with Zod validation (e.g., `services.ts`, `getBalance.ts`)
  - Result type pattern for error handling
- **src/components/**: Reusable UI components, organized by function
- **src/components/ui/**: Low-level, generic UI components (buttons, modals, etc.)
- **src/control/**: Core application logic, agent functionality, and flow controllers
- **src/control/templates/**: Templates used for different agent capabilities
- **src/hooks/**: Custom Solid hooks for shared functionality
  - Data fetching hooks with TanStack Solid Query
  - Pagination hooks (e.g., `useServices.tsx`)
- **src/screens/**: Top-level page components
- **src/styles/**: Global CSS, variables, and platform-specific styling
- **src/types/**: TypeScript type definitions
- **src/utils/**: Utility functions and helpers

## Key Files & Components

- **src/App.tsx**: Main application component with router configuration
- **src/components/ChatFeed.tsx**: Main conversation display component
- **src/components/ComposeModal.tsx**: Modal for composing longer messages
- **src/components/SendMessage.jsx**: Primary user input component
- **src/components/ui/modals/Modal.tsx**: Core resizable modal component with tab support, draggable and resizable windows
- **src/hooks/useModal.tsx**: Central hook for managing modal state throughout the app
- **src/control/agent.js**: Core agent logic and orchestration
- **src/hooks/useConversationHistory.tsx**: Manages conversation state and history
- **src/firebaseConfig.js**: Firebase configuration and initialization
- **src/styles/variables.css**: Global CSS variables for consistent theming

## Solid Patterns

- **Context Providers**: Used for global state (e.g., ComposeProvider, AuthProvider)
- **Custom Hooks**: Encapsulate complex logic and state management
- **Functional Components**: All components use functional style with hooks
- **Modal System**:
  - Centralized modal management via useModal hook
  - Modals are tracked by ID in a global state system
  - Modal windows automatically close when not needed, avoiding state persistence issues
- **Component Composition**: UI built through composition of smaller components

## Adding a Settings tab

A Settings tab is wired in **five** places — miss any one and you get subtle,
silent breakage (e.g. the nav highlights the tab and the title updates, but the
panel renders the wrong/`general` content):

1. `src/hooks/useHomeScreen.ts` — add the id to the `SettingsSurfaceTab` union
   **and** to the `normalizeSettingsSurfaceTab` switch (deep links break
   otherwise).
2. `src/components/modals/Settings/settingsNav.tsx` — add the nav item (`id`,
   `label`, optional `pageTitle`, `icon`).
3. `src/components/modals/Settings/Settings.tsx` — **two** edits in this file:
   - the `tabContent()` `switch` (returns the component), **and**
   - the render `<Switch>` with an explicit `<Match when={settingsSurfaceTab() === "<id>"}>`.
     This `<Match>` block is the easy one to forget: without it the tab falls
     through to `fallback={content.tabContent("general")}` and silently shows
     Account.
4. If the tab is gated (only some users see it), filter it out of the nav list
   passed to `<For>` (see the `partner` gate via `visibleNavItems`), and have
   the tab content also guard itself so a deep link can't bypass the nav.
5. `src/capabilities/prose.ts` — add an `AuthoredSettingsTab` entry with the
   same `tab` id (summary, category, example queries). CI
   (`capabilities:check`) fails if a Settings tab has no prose entry.
   Regenerate the manifest with `capabilities:build`, then copy it to the
   backend (`pkg/capabilities/manifest.json`) — see that package's SYNC
   PROCEDURE; there is no automated cross-repo sync.

## State Management Patterns

### Don't Merge Distinct Boolean States

When two boolean conditions seem similar but have different sources or semantics, keep them as separate signals. Merging them into one boolean can hide important state distinctions.

**Example**: Stream status tracking in `SendMessage.tsx`

```typescript
// ❌ Bad: One boolean hides important distinction
const [isWaitingForResponse, setIsWaitingForResponse] = createSignal(false)
// Problem: Can't tell if THIS device is streaming (has SSE) vs detected via polling

// ✅ Good: Separate states for different sources
const [isLocalStreamActive, setIsLocalStreamActive] = createSignal(false) // THIS device has SSE
const [isWaitingForResponse, setIsWaitingForResponse] = createSignal(false) // UI loading state

// Now query can stay enabled for polling when !isLocalStreamActive
// even while isWaitingForResponse is true (detected stream from other device)
enabled: !!authUser()?.uid && !isLocalStreamActive()
```

**When to split states**:

- Different sources (local action vs polling vs SSE)
- Different lifecycles (one resets on completion, other resets on navigation)
- Different consumers need different behaviors based on the distinction

## Solid Query

### Solid 2 contracts

Canonical guidance: [.agents/skills/solidjs-patterns/SKILL.md](.agents/skills/solidjs-patterns/SKILL.md),
especially [the Ditto conventions](.agents/skills/solidjs-patterns/rules/ditto.md).
The app uses Solid 2.0 RC and TanStack Solid Query v6 RC, not Solid 1 resources.

- **Optional data:** use `queryData(query)` from `@/lib/queryData` wherever
  missing data is normal. It returns undefined on initial pending/error and
  retains stale data on refetch errors. Show explicit error UI when needed.
  Fix hidden accessors in their defining hook, not at every consumer.
- **Required data:** raw `.data` reads belong under intentional local `Loading`
  and `Errored` boundaries. A cold enabled query suspends until it loads;
  optional chaining and `??` do not prevent that. A disabled query with an
  empty cache reads as `undefined` rather than suspending, because the
  solid-query patch stops its data node waiting on a promise that never
  settles (DITTO-1789); it still reports `isPending`. `isPending`,
  `isSuccess`, `status`, and `error` are safe status reads. `isFetching`,
  `isLoading`, `isRefetching`, and `isFetchingNextPage` are safe only because
  `patches/@tanstack%2Fsolid-query@6.0.0-rc.5.patch` stops them suspending on
  never-resolved queries; they are still not no-data guards. `untrack` is not an opt-out from Solid 2 async reads.
- **Boundary ownership:** keep route/panel boundaries in `ChatFeed` and
  `LazyShow`, with focused chrome, composer, and scroll containers outside
  unrelated loading regions. `FullApp.tsx` has an outer `Loading`, but it must
  not be the only boundary for independent surfaces. Synchronous wireframe
  skeletons should match the surface layout. `Loading` retains settled content
  on refetch; do not hide it behind manual background-loading branches.
- **Gate lifetime:** a `Show`/`Switch` can still remove a shell independently of
  `Loading`. Retain the last authoritative gate answer for the same uid/access
  scope during a reset; clear it on identity/access changes. Adopt authoritative
  empty results rather than retaining old data indefinitely.
- **Proxy identity & never storing live proxies in signals:** `.data`
  objects/arrays (and nested items from `queryData()`, `untrackedQueryData()`,
  or `createProjection`) are live store proxies that reconcile in place, even
  across key changes. Compare scope/key or `snapshot()` content, not references.
  **Never store a live query or projection proxy directly into a signal, state,
  selection, draft, or pagination cursor/anchor** — always detach it with
  `snapshot()` (non-tracking) or `deep()` / `deepData()` (tracking snapshot;
  note `deep()` only tracks/unwraps when handed the store proxy itself, not a
  plain wrapper `{ ...proxy }` or `[proxy]`). Feeding a live proxy back into
  the same query's reactive options (`queryKey`, `enabled`, `queryFn` args)
  creates a `dataStore <-> defaultedOptions` feedback cycle in Solid 2 that
  wedges pagination on page 1 and then spins infinitely in
  `settlePendingSource` ↔ `settleFamily` until the tab freezes / OOMs
  (`ReceiptsSection`, PR #4475). Feeding one into another query's options or a
  retained/edit signal couples consumers to the source query's pending state
  and in-place mutations. `dataUpdatedAt` is not exposed on the v6 result.
  Test pagination, retained-data helpers, and cross-query options against a
  real `QueryClientProvider` + `useQuery`, never mocked hooks that return plain
  objects.
- **Cache subscriptions:** direct cache reads remain useful for cache-specific
  semantics, but are not a blanket substitute for `queryData`. Version signals
  bumped by query/mutation-cache subscriptions need `{ ownedWrite: true }`:
  notifications can fire synchronously inside owned computes. A normal signal
  write there throws and can cause a retry loop. This is a narrow internal
  bridge exception, not permission for general writes in computes. A cache
  listener must never throw: read reactive keys through `untrackedSettled`
  (`src/lib/untrackedQueryData.ts`). A pending read throws `NotReadyError`
  even under `untrack`, and a throw inside query-core's notify aborts the
  `Query.fetch` that emitted it before its retryer exists (DITTO-2802).
- **Reactivity:** keep query properties lazy (no result destructuring), use
  function-form keys/URLs for changing inputs, and keep prefetch/live keys in
  sync. Stores use draft setters; lists use stable IDs with
  `For keyed={row => row.id}` (both callback arguments are accessors in this
  mode). Compute runs immediately, so declare its dependencies first.
- **Mutations:** use `useMutation`; `mutate(vars)` returns a promise. For shared
  cache optimism use `optimisticMutate(apply, run)` from `@/lib/optimisticMutate`
  in an event/async handler: write → flush → mutate, with a closure rollback.
  Snapshot proxies and cancel competing fetches before applying. No per-call
  callbacks or old rollback context. Keep per-row pending/error reconciliation
  around the awaited call when mutations overlap; await config `onSuccess`
  invalidation when refreshed data is part of success.

### Stability evidence

Preserve same-scope DOM, drafts, focus, and scroll through pending, settled,
refetch/reset, and authoritative-empty transitions; also test account/access
changes. See [the UI stability contracts](docs/ui-stability-ci.md).
`src/lib/devMainContentGuard.ts` is installed in dev/simulator builds from
`FullApp`'s `onSettled`. A `[REGRESSION] #main-content remounted` message without
an intended route change is a blocker: inspect boundary ownership, gates, and
row keys rather than assuming every removal is caused by loading.

Run `bun run test:simulator-stability:ci` for shell/focus changes and
`bun run test:simulator-scroll:ci` for ChatFeed-adjacent changes. Add simulator
mocks for new queries; backend fallthrough/retries invalidate the evidence.
Automatic CI validation is paused as noted above; do not claim it ran.
Existing query lint remains a conservative detector, not a proof of v6 runtime
safety; retain its key/destructuring checks and verify helper/boundary cases
against the current runtime. Run `bun run test:lint-rules` if detectors change.

### useDittoQuery - Preferred Pattern for Data Fetching

Use `useDittoQuery` from `@/lib/useDittoQuery` for all new data fetching hooks. It's a thin wrapper around `useQuery` that eliminates boilerplate:

**Features:**

- Auto-disabled until user is authenticated (configurable via `requiresAuth: false`)
- Automatic userId in query key for cache isolation
- Built-in Zod validation with type inference from schema
- Uses `fetchWithDittoHeaders` for consistent auth headers

**Basic Usage:**

```typescript
import { useDittoQuery } from "@/lib/useDittoQuery"
import { UserSchema } from "@/api/getUser"

export function useUser() {
  return useDittoQuery({
    queryKey: "user",
    url: (userId) => `/api/v2/users/${userId}`,
    schema: UserSchema,
    staleTime: 10 * 60 * 1000,
  })
}
```

**Public Endpoint (No Auth):**

```typescript
export function useSubscriptionTiers() {
  return useDittoQuery({
    queryKey: "subscriptionTiers",
    url: "/api/v2/subscriptions",
    schema: SubscriptionResponseSchema,
    requiresAuth: false,
  })
}
```

**With Custom Enabled Logic:**

```typescript
export function useMemorySearch(searchTerm: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => ["memory-search", searchTerm()],
    url: (userId) =>
      `/api/v2/users/${userId}/memories/search?q=${encodeURIComponent(searchTerm())}`,
    schema: MemorySearchResultSchema,
    enabled: () => searchTerm().length >= 3,
    fallback: { results: [], total: 0 },
  })
}
```

**Options Reference:**

| Option                      | Type                                                         | Default  | Description                                          |
| --------------------------- | ------------------------------------------------------------ | -------- | ---------------------------------------------------- |
| `queryKey`                  | `string \| readonly unknown[] \| (() => readonly unknown[])` | required | Cache key (userId auto-appended if auth required)    |
| `url`                       | `string \| (userId) => string`                               | required | API endpoint (relative paths prefixed with BASE_URL) |
| `schema`                    | `ZodSchema`                                                  | required | Response validation schema                           |
| `requiresAuth`              | `boolean`                                                    | `true`   | Whether to require authentication                    |
| `enabled`                   | `boolean \| Accessor<boolean>`                               | auto     | Additional enable condition                          |
| `fallback`                  | `TData`                                                      | -        | Error/204 substitute, not initial data               |
| `staleTime`, `gcTime`, etc. | -                                                            | -        | Standard solid-query options                         |

### Query Hook Decision Tree

Use this to pick the right hook for any data-fetching need:

```
Is the data paginated / infinite scroll?
├── Yes → useInfiniteQuery() from @tanstack/solid-query
│          (see src/hooks/useThreads.tsx for cursor pagination)
└── No → Is data from a Ditto API endpoint?
         ├── Yes → useDittoQuery() — handles auth, Zod validation, userId in key
         │         Optional data → queryData(query) + explicit error UI
         │         Required data → local Loading + Errored boundaries
         └── No  → useQuery() directly from @tanstack/solid-query
                   (e.g., browser APIs, third-party endpoints, custom fetchers)
```

**Mutation (write operations):** use `useMutation()` — never use `useQuery` with POST/PUT.

**Quick reference:**

| Scenario                           | Hook                                                   |
| ---------------------------------- | ------------------------------------------------------ |
| Authenticated GET with Zod schema  | `useDittoQuery({ requiresAuth: true })`                |
| Public GET with Zod schema         | `useDittoQuery({ requiresAuth: false })`               |
| Conditional query (search, filter) | `useDittoQuery({ enabled: () => term().length >= 3 })` |
| Paginated list (load more)         | `useInfiniteQuery()`                                   |
| Custom fetch / browser API         | `useQuery()` directly                                  |
| POST / PUT / DELETE                | `useMutation()`                                        |

**Fallback guidance:** `fallback` resolves fetch/validation failures (or a 204)
as a successful substitute value. It neither seeds the initial cache nor
prevents suspension, and it masks `isError`. Use only when empty-on-error is
intentional (e.g. a badge); omit it on content surfaces that need error UI.
Read optional collection/entity data via `queryData(query) ?? []` or
`queryData(query)?.name`, respectively, whether or not a fallback is configured.

<!-- BEGIN @tanstack/oracles (template 4) -->

## Oracle tests

This repository tests its design with `@tanstack/oracles`. An oracle
captures the code's design as laws and enforces them against an independent
model. Work oracle first, production second.

**Who owns what.** The laws belong to the people who maintain this
repository: what the code promises, the authority for each promise, and its
limits. Propose a law, but do not adopt or change one without their
approval. The production code that the oracles own is yours. Whenever you
change it, do a good job, not a minimal or lazy one: the fast, small,
elegant version, as an optimizing compiler for the oracle would write it.
Anything that keeps every oracle passing is allowed, so a big refactor is
fine when it makes the code better; the oracle is the review. Keep it in
proportion to the task: improve the code the work touches, and when you see
a larger win elsewhere, offer it instead of turning the task into a long
optimization project.

**How the work goes.**

- **Probe first.** Before you propose anything, call the real code with
  small scripts and show what they print. Every law and every finding comes
  with a probe that can be rerun.
- **Propose the laws, then build only the approved ones.** Each law is a
  "For every …" sentence with where its promise is written: the docs, a
  test, or a maintainer's decision. A question nobody has decided is fine:
  state it as a limit.
- **Red first, like TDD, but the oracle goes red.** A bug becomes a law and
  a history that fail on the unchanged code. Then fix production at once,
  and show the run going green.
- **Never weaken or quarantine an oracle:** no skip, no `test.fails`, no
  loosened expectation, no switch that turns a check off.
- **Build the strongest model the laws need.** Compare every observable
  result they speak about. The model states the rule a user relies on,
  never the code's algorithm, even when the docs describe that algorithm.
  Give each law a calibration: a wrong answer the check must reject.
- **Run the oracles only through the gap check, never Vitest alone.** It
  prints each test file's result first, then each gap as it is judged, and
  ends with one `oracle-gaps: done` line. A run
  can take minutes: start it in the background with output to a log at a
  path of its own (never a fixed path under `/tmp`), and read the new lines
  every few seconds, acting on a failure first. Stop a
  run only by the process ID you recorded, never by name.
- **Green is not done.** A gap is a change to the owned code that no law
  notices. There are no equivalent mutants: never call one equivalent.
  Widen the histories or the check until the oracle sees it, and keep going
  until a bug or a design question turns up.
- **Report classes of bugs:** the rule broken, and the measured share of
  generated inputs that break it. Never call one minor.

**Skills.**

- To explore an area of the code (or the whole repository), find where an
  oracle would help, or propose a new one, read
  `node_modules/@tanstack/oracles/skills/oracles-explore/SKILL.md` in full
  and follow it.
- Before you create or change an oracle, or change production code that an
  oracle owns, read `node_modules/@tanstack/oracles/skills/oracles-design/SKILL.md`
  in full and follow it.
- Before you review oracle work, read
  `node_modules/@tanstack/oracles/skills/oracles-review/SKILL.md` in full.
- Before you act on review findings, read
  `node_modules/@tanstack/oracles/skills/oracles-evaluate-review/SKILL.md` in
  full.
- Lint each oracle file and each changed production file after you edit it.
  Fix every report. Do not disable a rule.
- Typecheck each oracle file after you edit it (Vitest strips types without
  checking them).
- Oracle files: `src/**/*.oracle.test.ts`. Gap check: `bun run gaps:oracles`.

<!-- END @tanstack/oracles -->

### Oracles in this repository

The block above is the `@tanstack/oracles` template, kept verbatim between its
markers so an upgrade can replace it. What it means here:

- Oracle work goes through `bun run gaps:oracles`, the gap check over every
  owned module, as the block says; list a new oracle's module in its
  `--source`. `bun run test:oracles` is the quick run of every oracle file
  with `vitest.oracle.config.ts` (Node, none of the app's Vite plugins), and
  `bun run test` includes them. Run them on Boat when you have a seat and put
  the counts in the PR: CI's fast gate formats, lints and typechecks oracle
  files but runs no tests (DITTO-843).
- Lint is oxlint (`bun run lint`), which covers oracle files; the package's
  ESLint preset is not installed.
- Current oracles: `messageRenderKeys` (turn row identity),
  `connectorReactionReconciliation` (connected-chat reactions under
  out-of-order responses) and `persistedCacheSerializer` (Dates through the
  persisted cache). Each file's header states its laws, their authority and
  their limits, including known defects that keep a law out until it is fixed.
- How Ditto evaluated and adopted Oracles, with the defects they found and the
  gap-check numbers: `docs/tanstack-oracles-eval.md` in heyditto-stack
  (DITTO-3874).

## Code Style Guidelines

- **Formatting**: 2 spaces, double quotes, ES5 trailing commas
- **TypeScript**: Strict mode enabled, use explicit types for function params and returns
- **Solid 2**: Setup runs once; keep reactive reads in JSX/memos and use split effects with returned cleanup
- **Naming**: PascalCase for components/types, camelCase for variables/functions
- **UI Components**: Use shadcn/ui components (install with `bun shadcn add <component>`)
- **CSS**: Utility classes with Tailwind, avoid component-specific CSS files
- **Error Handling**: Use try/catch for async operations, and show errors through `src/lib/errors` — see "User-facing errors" below
- **Imports**: Group imports by external libs first, then internal modules
- **Components**: Keep components focused on a single responsibility
- **Icons**: Use patched `lucide-solid` for icons (`import { Icon } from "lucide-solid"`)
- **Notifications and prompts**: Import `toast` from `@/lib/toast` for action feedback. It routes into the V2 notification store and header drawer; do not add Sonner imports or a separate toast renderer. Use the shared `Dialog`/`DialogContent` or `useConfirmationDialog` for app prompts so they share drawer geometry, queuing, and focus behavior. Use plain category labels without decorative emoji in release notes. Run `bun run check:notification-surfaces` after adding feedback surfaces.

## User-facing errors

Errors are shown through one classifier, `toUserFacingError(error, t, { operation })`,
and one toast, `notifyError(error, t, { operation, where, onRetry })`, both in
`src/lib/errors`. The rules:

- **Never render error text.** `error.message`, backend `message`/`error`
  strings, provider bodies, zod issues and stacks stay in `technical` (console
  only). Copy is chosen from the backend's machine fields (`code`, `action`,
  `retryable`, status), never by matching message text. The old
  `t(msg("Failed: {{error}}"), { error: e.message })` idiom is the bug.
- **The fix comes first.** When the backend sends an `action` (`sign_in`,
  `add_credits`, `update_settings`, `reconnect`, `retry`, ...), the toast's
  button does it. `ErrorActionHost` (mounted in `FullApp`) maps actions to
  app navigation; add new actions there.
- **Otherwise, feedback.** When nothing the user can do fixes it
  (`reportable`), the button is **Send feedback**. It sends the current agent
  one message with the error reference (`requestErrorFeedback`, handled by the
  composer like a card response), and the agent drafts a report with
  `file_feedback_for_team` that the user reviews, edits and sends. The backend
  resolves the reference against `error_events`, so the report carries the
  real failure without the app ever holding it.
- **Always a reference.** Every backend error has a `ref` (body) and a
  `Request-Id` header; `DittoHTTPError.referenceId` carries it. "Copy details"
  copies the reference, title, code, where and when, but never the raw error.
- Pass `operation` in the user's words ("Couldn't rename the chat"). It
  becomes the title; the classifier supplies why and what to do.
- New strings go through `t(msg(...))`. Catalogs are filled by the translate
  workflow on main.

## Accessibility

**We always build with accessibility in mind.** Every component should be usable by everyone.

- **Semantic HTML First**: Use proper elements (`<button>`, `<h1>`-`<h6>`, `<nav>`, `<main>`) over generic `<div>`s. Screen readers rely on semantic structure.
- **Keyboard Navigation**: All interactive elements must be keyboard accessible. Use `tabindex`, `onKeyDown` handlers, and focus management.
- **ARIA Attributes**: Add `aria-label`, `aria-expanded`, `aria-controls`, `aria-describedby` where semantic HTML isn't enough.
- **Focus Indicators**: Never remove focus outlines without providing an alternative. Use `focus-visible:` utilities.
- **Color Contrast**: Ensure text meets WCAG contrast ratios. Don't rely on color alone to convey meaning.
- **Interactive Targets**: Buttons and links should have adequate touch/click targets (min 44x44px on mobile).

```typescript
// ❌ Inaccessible - div with click handler, no keyboard support
<div onClick={handleClick}>Click me</div>

// ✅ Accessible - semantic button with proper attributes
<button onClick={handleClick} aria-expanded={isOpen}>
  Click me
</button>

// ✅ Accessible - heading hierarchy for screen reader navigation
<h3 class="text-lg font-bold">{title}</h3>  // Not <div class="text-lg font-bold">
```

## Styling Tips

- **Tailwind v4 Gradient Syntax**: Use `bg-linear-to-r` (not `bg-gradient-to-r`) for gradients

  ```typescript
  // ❌ Old Tailwind v3 syntax
  class="bg-gradient-to-r from-blue-500 to-blue-600"

  // ✅ Tailwind v4 syntax
  class="bg-linear-to-r from-blue-500 to-blue-600"
  ```

- **Button as Clickable Wrapper**: When using `<Button>` as a clickable container (not a styled button), use `variant="ghost"` with reset classes:

  ```typescript
  // ❌ Default Button adds bg-primary background
  <Button class="w-full">...</Button>

  // ✅ Ghost variant with reset for transparent clickable area
  <Button variant="ghost" class="w-full p-0 h-auto">...</Button>
  ```

- **Full-Width Elements in Flex Containers**: Always add `w-full` to elements that should span full width, even in `flex-col` containers where stretch is default

## UI Migration Best Practices

- **Preservation of Scroll Behavior**: For components with complex scroll behavior (like ChatFeed):
  - Preserve custom scroll implementations that handle infinite scrolling, position maintenance, and dynamic content loading
  - Use a hybrid approach: keep core scroll functionality CSS while applying Tailwind for non-scroll-related styling
  - Document preserved CSS files with explanatory comments
  - Treat `src/components/ChatFeed.tsx`, `src/components/chat/ChatScroller.tsx`, `src/lib/chat/scrollController.ts`, `src/hooks/useConversationHistory.tsx`, `src/lib/chatTimeline.ts`, `src/lib/messageRenderKeys.ts` and `scripts/tests/simulator-scroll-harness.ts` as one regression surface.
  - The feed is `column-reverse`: native `scrollTop` is 0 at the latest message and negative above it. `scrollController.ts` is its only writer (`bun run check:feed-scroll-writers`); read positions with `readChatScroll`, never normal-flow `scrollHeight - scrollTop` maths. A send holds its turn Lifted (`liftLatest`) until the reader moves.
  - One row per turn: a turn renders into one `TurnRow` keyed by the id it was first drawn with (`data-turn-key`, `messageRenderKey`), through `pending-*`/`remote-<turn>` to the saved pair id, and through streaming, finished and failed (`data-turn-phase`). Any code that renames a turn's id must call `rememberMessageRenderKey(newId, oldId)` before the rename lands. Keep message row identity keyed by stable ids, not `Memory` object references.
  - The outer `Loading` in `FullApp.tsx`, local route/panel boundaries in `ChatFeed`, and shared query keys are part of this regression surface. `Loading` retains stale content; separate gate branches and unstable row keys can still remove DOM. Verify zero unintended `#main-content` removals; see "Stability evidence" above.
  - When adding any new query used by ChatFeed-adjacent surfaces, add simulator mock coverage so the scroll harness does not fall through to a real backend or retry unrelated failures.
  - Run `bun run test:simulator-scroll` against `bun run simulator --host 127.0.0.1 --port 3001` after touching this surface. Run the self-contained harness via `bun run test:simulator-scroll:ci` while automatic validation is paused.
- **CSS Transition Strategy**:
  - Replace component-specific CSS files with Tailwind utility classes when possible
  - Use `cn()` utility from `lib/utils.ts` for conditional class names
  - Consolidate global animation keyframes into Tailwind or custom plugins
  - Review and refactor global CSS in `src/styles/` to prevent Tailwind utility overrides

- **Component Conversion**:
  - Convert JSX components to TypeScript with proper interfaces and type definitions
  - Replace MUI and other UI libraries with shadcn/ui equivalents
  - Follow the pattern in components like ChatMessage.tsx and SendMessage.tsx for proper shadcn integration
  - For complex components, use existing custom components (e.g., Modal.tsx) rather than shadcn primitives

## Jira

Work is prioritized in Jira (`https://omniaura-team.atlassian.net`, cloudId
`492f4031-0349-4bcf-a05b-d0913759db8e`). This repo's project is `DITTO`. Use the
`jira` skill for details.

- Every PR title ends with the Jira key it delivers, for example
  `feat(scope): outcome [DITTO-123]`. If you don't have a key, find or create
  one with the `jira` skill before opening the PR. Never invent a key.
- A Jira item is an outcome, not a PR: related backend + ditto-app PRs and whole
  stacks share one key.
- Keep status honest: In Progress when you start, In Review when the PR opens,
  Verify after merge, Done only with prod evidence.
- Use the Atlassian MCP server (`.mcp.json`,
  `https://mcp.atlassian.com/v2/mcp`); pass the cloudId above directly and make
  calls one at a time.

## Agent Rules

- Do not change how native mobile billing works: Capacitor builds must keep the external browser handoff for subscription management and must not surface in-app Stripe checkout or portal UI.
