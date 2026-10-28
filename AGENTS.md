# Ditto App - Development Guide

## Temporary CI cost pause (DITTO-843)

Automatic validation is paused; retained workflows have `.yml.disabled`
extensions. Run the affected lint/tests locally and record their scope/results
in the PR. Keep Ditto Review and user-visible manual QA. Do not routinely
substitute Depot preflights for the paused jobs. See
[the canonical cost audit and pause policy](https://github.com/ditto-assistant/backend/blob/main/docs/ci-cost-pause.md).
Keep preview, release, migration-numbering and cleanup workflows active.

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

Firebase PR previews read the backend selection from the PR title. Add a
bracketed marker to choose the backend compiled into the staging build:

- `[backend:qa]` or `[backend=qa]` — the QA lane, same as no marker
- `[backend:prod]`
- `[backend:staging]` or `[backend:staging-1]` — the same QA lane, spelled out
- `[backend:feature/my-branch]` for an existing branch in the backend repository

**A PR with no marker builds against the QA lane (`qa` = compatibility lane 1,
`https://staging-api.heyditto.ai`), not production**, so that every preview
can mint test-account logins: previewctl runs each compatibility lane in preview
mode, which is what exposes the backend's preview-test-account endpoint.
Production refuses the reserved email domain, so `[backend:prod]` previews still
get no accounts. A no-marker preview therefore cannot write to production data;
pin `[backend:prod]` when you specifically need live production.

`staging-2` through `staging-16` are **decommissioned**: their DNS records are
gone and previewctl refuses to deploy them, so a `[backend:staging-N]` pin now
fails the preview build with the alternatives in the error. Previews are
spawn-and-die — use `[backend:<branch>]` for an isolated backend rather than
asking for a lane.

The QA lane is shared by every unpinned preview, so the workflow never links it
to a preview URL (linking rewrites `APP_BASE_URL` and restarts the lane). App
links the backend generates during QA — share links, emails — point at
`staging.heyditto.ai`. Pin a backend branch when that matters. If the lane is
not serving, an unpinned preview falls back to production with minting off and
says so in the job summary; an explicitly pinned lane fails the build instead of
silently switching to production.

**The QA lane is canonical staging, so treat it as shared property.** Lane 1 is
the default `backend_hostname` for both backend staging workflows, which is why
it is the QA lane: whoever deploys staging by default keeps unpinned previews
current. It follows that it serves whatever was last deployed there — check the
commit printed in the sticky test-accounts comment before trusting a QA result,
and redeploy it from backend `main` (`Deploy to Staging` with the default
`backend_hostname=staging-api.heyditto.ai`) rather than parking an unrelated
branch on it. `[backend:staging-1]` names the same host as `[backend:qa]`; the
workflow therefore skips `link` for both spellings so no single PR can
repoint the lane's `APP_BASE_URL`.

**Refresh it by hand, not on a schedule or per merge.** `previewctl` only
preserves a lane's database when the _same_ commit is redeployed
(`refresh_build`); any new commit restores a fresh snapshot and drops
provisioning for every open PR, so an automatic refresh would wipe QA accounts
out from under whoever is mid-session. The sticky comment prints the commit the
lane is serving, so drift is visible where you read the credentials.

A branch marker provisions `https://pr-N-api.heyditto.ai` on prod-2 with its own
database cloned from a recent validated production-replica snapshot. Cloudflare
DNS is managed through Terraform. The workflow builds the frontend against
that URL, publishes Firebase, then links the backend to the frontend preview.
Retagging redeploys; closing the frontend PR cleans up its backend and database.
After another backend push, rerun this frontend's preview workflow. A retry at
the same backend commit preserves its healthy database. Staging aliases remain
compatibility targets; new branch previews do not consume a fixed staging slot.

Invalid markers fail the preview build. Pinned builds make the Dev settings tab
read-only; unpinned local/staging builds keep the Dev tab backend selector
unlocked.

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
snapshot: only allowlisted tester accounts (every `@omniaura.ai` user plus the
addresses staff list in Backroom) and their data. `[db:full]` / `[database:full]`
and `DATABASE_MODE=full` no longer select full clones. Stale database title
markers are ignored and noted in the summary and sticky account comment.
For full production data, use the backend's **Migration rehearsal** workflow
(`.github/workflows/migration-rehearsal.yml` / `previewctl rehearse`), which
uses the newest certified production-replica snapshot without a preview login.
Compatibility QA lanes (`staging-api`) intentionally retain their full clone;
summary and comment provenance still report that fact. Trusted coordinator
enforcement requires separately authorized infra `preview-controller.yml`
reinstallation on prod-2 (ditto-preview-1); merging app code alone is not enforcement.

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
the tier, balance and memories. The per-PR password and the account table are
posted in a sticky PR comment starting with `<!-- preview-test-accounts -->`;
read it with `gh pr view <N> --comments` or `gh api`. The password is derived
from the `PREVIEW_TEST_ACCOUNT_SECRET` repository secret and is never stored.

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

Provision from this repository (GitHub dispatch relay to Depot, same `DITTOBOX_*` SSH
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
(password redacted) and in the `preview-test-accounts-be-N` artifact (full
text). `destroy` removes the lane and the Firebase users for scope `be<N>`.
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
to the job summary (password redacted) and the `preview-test-accounts-br-N`
artifact. `scripts/manage-preview-backend.ts --kind backroom` drives the
coordinator with `{action, kind: "backroom", pr, branch, sha}` and
`{action: "link", kind: "backroom", pr, services: {backroom: {url, sha}}}`.

## Hosted-preview QA for drafts and app updates

`scripts/tests/preview-draft-durability-smoke.ts` covers the two things nothing
else in this repo can:

- The simulator disables the PWA and jsdom has no `ServiceWorkerRegistration`,
  so **no other check exercises a real service worker.** Only a hosted build
  shows that a new deploy installs a worker that WAITS and prompts rather than
  reloading the page out from under someone mid-sentence.
- A **real page reload** against a real backend is the case composer drafts
  exist for; a unit test's unmount/remount keeps the same JS context.

```
PREVIEW_URL=<preview> QA_EMAIL=prN-hero@preview-test.heyditto.ai \
  QA_PASSWORD=<per-PR password> bun scripts/tests/preview-draft-durability-smoke.ts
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
- **src/hooks/**: Custom React hooks for shared functionality
  - Data fetching hooks with React Query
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

## React Patterns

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

### Background refresh stability

Follow [the UI stability CI contracts](docs/ui-stability-ci.md) when changing
query-backed UI. A pending guard alone does not prove reset stability: a
successful render-time resource read can register an ancestor Suspense owner
before a later reset. Preserve same-scope settled DOM/drafts through refreshes,
but clear retained state on identity/access changes and adopt authoritative
empty results. Test the real pending and settled transitions. CI also runs
mutation checks against these contracts; refactors must update their exact
source anchors and detectors rather than skipping them.

- **Suspense by default**: Unlike React Query, Solid Query suspends automatically when `.data` is read while the query is pending, inside any reactive render-tracking scope (component body, `createMemo`, JSX expression, or a derived accessor called from one). The throw propagates to the **nearest enclosing `<Suspense>`** and replaces that whole subtree with its fallback. Our nearest boundary for almost every surface (TopBar, sidebar, ChatFeed, SendMessage, modals, settings) is the high-level `FullApp` `AppSkeleton` — so one unguarded read blanks the entire app. Always guard:

  ```typescript
  // ❌ Reads query.data while pending → suspends → whole app shows AppSkeleton
  const value = createMemo(() => query.data?.property ?? fallback)

  // ✅ Guard with success/pending state before touching .data
  const value = createMemo(() =>
    query.isSuccess ? (query.data?.property ?? fallback) : fallback
  )
  ```

- **`fallback` does NOT prevent suspense.** `useDittoQuery`'s `fallback` only substitutes on fetch/validation error or HTTP 204 — during the initial pending state `.data` is still `undefined` and the read still suspends. Optional chaining (`data?.x`) does not help either; the suspense fires on the `.data` read itself. The only things that prevent suspension are: an `isPending` guard that returns before `.data`, an `isSuccess` / `status === "success"` branch, `placeholderData`/`initialData` (data is defined from first render), or an intentional inner `<Suspense>` that isolates the region.
- **`fallback` also masks errors.** Because `fallback` makes the query resolve _successfully_ with the fallback value on error, `query.isError` never fires — a failed fetch is indistinguishable from an empty result. Keep `fallback` for trivial/scalar surfaces where empty-on-error is acceptable (badge counts, avatars). **Omit it on content surfaces that should show an error state**, then render an explicit `<Switch>` (`error → loading → empty → content`) or an inner `<Suspense>` + `<ErrorBoundary>`. Gate the error branch on "nothing to show" (`isError && empty`) so a failed _background_ poll doesn't blow away an already-rendered list. Example: `src/components/agent-tasks/AgentJobsList.tsx` (`CombinedListView`).
- **`isLoading` alone is NOT a data-availability guard — use `isPending` or `isSuccess`.** We use `PersistQueryClientProvider`, so a query rehydrated from the persist cache (or one just after a re-key) is `status:"pending"` with `fetchStatus:"idle"`: `isLoading` is **false** because TanStack defines it as `isFetching && isPending`, but `.data` is still `undefined`, so reading it **still suspends**. A guard like `query.isLoading ? fallback : query.data` therefore leaks the idle-pending case straight to the nearest boundary. Guard no-data reads with `isPending`, or read `.data` only inside `isSuccess` / `status === "success"`. `isLoading || isPending` is safe but redundant; do not use it as the documented pattern. This was the root cause of the #1845 app-wide remount cascade: many always-mounted shell readers (RegionGate via `useRegionStatus`, `useActiveGraphKgID`, `useWhatsNew`, the avatar/greeting/staff/Hero memos) guarded only on `isLoading`, so on a fresh surface transition their idle-pending reads each suspended the app-root `AppSkeleton` and remounted the whole shell.
- **Reads in event handlers / `createEffect` / `onMount` never suspend** — suspense only triggers during render tracking. Don't add guards there.
- **No destructuring**: Query results are proxies. Access properties directly on the query object (`query.data`, not `const { data } = query`).
- See `.claude/skills/solidjs-patterns/solid-query.md` for full patterns.

### A guard fixes reading undefined data — it does NOT fix ancestor suspension

These are two different failure modes and the fix for one does not address the
other. Conflating them is a documented trap: an afternoon was spent applying
guards and `untrack` to memos that were never the problem.

**Mode 1 — reading undefined data.** An unguarded `.data` read on a pending
query. This is the #1845 cascade described above, and an `isPending` /
`isSuccess` guard genuinely fixes it.

**Mode 2 — ancestor suspension by subscription.** Two independent reasons the
guarded read is not enough here, the first of which needs no argument because
it is already documented in the code:

1. **The flag can be stale.** `useThreads.tsx (settledLane)`: _"Query reset clears data
   before Solid Query publishes its pending flag."_ On a reset the query's own
   `isPending` is still `false` while `.data` is already gone, so the guard is
   not merely insufficient — it is **wrong about availability** at exactly the
   moment it matters. That is why the reference implementation reads the status
   from the cache too, not from the query.
2. **The derivation is subscribed to the resource.** A transition re-runs it and
   registers the nearest `<Suspense>` **whichever branch the guard takes**. The
   guard is not the problem; touching the resource at all is.

Symptom: a query reset or an `invalidateQueries` detaches a whole subtree —
Solid's `insertExpression` replaces the boundary's child with the fallback — so
scroll position, focus and unsaved drafts are lost, with every captured node
re-attached by the time a `MutationObserver` callback runs.

For Mode 2, read the cache directly and never touch the query proxy:

```ts
// ✅ Cannot suspend: getQueryData/getQueryState never touch the resource.
const cached = queryClient.getQueryData<InfiniteData<SessionList>>([
  "sessions",
  kgID,
  uid,
])
if (!cached) {
  // A reset clears data BEFORE Solid Query publishes its pending flag, so the
  // query's own isPending is stale here — read the status from the cache too.
  const state = queryClient.getQueryState(["sessions", kgID, uid])
  if (state?.status === "pending") return settledSessions
}
```

`useThreads.tsx (listLane / settledLane)` is the reference implementation, and the invariant is
enforced: the `ancestor-suspense-subscription` mutation in
`scripts/tests/ui-stability-mutations.ts` rewrites that `getQueryData` call
into `recentQuery.isPending ? undefined : recentQuery.data` — the exact
form this file prescribes above — and
`useThreads.test.tsx` then fails with the parent rendering "Suspended". So the
guarded read is _proven_ insufficient for Mode 2 by a test in this repo.

**`untrack` DOES prevent the registration — read the source, not the symptom.**
`createResource`'s `read()` (`solid-js/dist/dev.js:337`) registers with a
boundary only under three conditions:

```js
const c = SuspenseContext && useContext(SuspenseContext),
  v = value()
if (Listener && !Listener.user && c) {
  createComputed(() => {
    track()
    if (pr) {
      c.increment()
      contexts.add(c)
    }
  })
}
return v
```

`untrack` sets `Listener = null` for the duration of its callback, so
`untrack(() => query.data)` returns the identical `v` **and** takes that branch
false: no `increment()`, no entry in the resource's `contexts` set, no
suspension — whether or not the resource is resolved. It is therefore a genuine
remedy, not a partial one, and it is what a6d18d35 relied on.

Two consequences worth knowing. `!Listener.user` means a registration can never
originate in a `createEffect` (`createComputation` sets `user = true` for those,
`:246`), which is the mechanism behind the effects-never-suspend rule above.
And the registration lives in `contexts`, a closure `Set` on the _resource_ —
nothing is written to the owner, so owner-walking (`getOwner`, `owner.suspense`)
cannot attribute a registration to a boundary. `owner.suspense` is assigned only
in `createEffect` (`:241`) and `createReaction` (`:249`), never in `createMemo`,
so it is empty for exactly the scopes that register.

Its one real cost is that `untrack` also drops the reactive dependency, so the
scope stops re-running when that data changes — which is why `dataUpdatedAt` is
read alongside it in the pattern above.

An earlier revision of this section claimed `untrack` "does not prevent a
suspend if the memo re-runs while the resource is unresolved". That was wrong.
Two `untrack`-based fixes were measured as no-ops for an unrelated reason — the
sites they changed were not the registrant, which later cache-read conversions
confirmed independently — and the no-op result was mistakenly attributed to the
mechanism rather than to the choice of site.

**Do not let this distinction distract you from the unguarded form.** The two
modes above are both about _guarded_ reads, and an investigation that internalises
"guards are insufficient" can spend a long time auditing guards while the actual
registrant has no guard at all. `(query.data ?? [])` and `query.data?.x` are the
same hazard as an unguarded read — the coalesce or the optional chain runs
_after_ the `.data` access has already suspended, exactly as the `fallback` note
above says. A real instance: `SendMessage`'s `chatApps` memo read
`(connections.data ?? [])` on the render path, and because `SendMessage` is
created as JSX in a prop its owner is the **creating** scope, so the composer's
own `<Suspense>` was not its nearest boundary and the suspension reached the
shell. When hunting a suspension, grep for `.data` first and only then ask what
guards it.

**Prefer seeding the query over fixing each call site.** `initialData` with
`initialDataUpdatedAt: 0` makes `state.data` never-undefined, so **no** consumer
— present or future — can reach the suspending branch, and `updatedAt: 0` keeps
a real fetch mandatory. `useCompanyMembers` and `useConnectorConnections` both do
this. A call-site `getQueryData` fix also works, but it only protects that one
reader and it couples the fix to whatever a test suite mocks.

**`getQueryData` is equivalent to `.data` across this codebase**, which is what
makes it safe to substitute: `useDittoQuery` applies `transform` _inside_
`queryFn` (`useDittoQuery.ts:220`), so the cache stores the transformed value,
and the file uses no `select`. If either ever changes, cache reads and `.data`
diverge silently — the value shape differs while the key stays correct, so no
key-mismatch check would catch it.

**Never "check, then conditionally track". It cannot be made sound on this
proxy.** The tempting shape — probe whether data is present, and take a tracked
read only when it is — fails because the proxy's branch condition and its return
value come from two different objects (`@tanstack/solid-query/build/dev.js`):

```js
get(target, prop) {
  if (prop === "data") {
    if (state.data !== void 0) {        // the reconciled STORE
      return queryResource.latest?.data // the RESOURCE
    }
    return queryResource()?.data        // the RESOURCE — suspends
  }
  return Reflect.get(target, prop)
}
```

The store is written by `setStateWithReconciliation(obs.getOptimisticResult(…))`
and the resource by `refetch()` → `loadEnd` → `setValue`. Separate paths, no
ordering guarantee. So when the store has been cleared while the resource still
holds the old value, a probe reports "present" and the very next read takes
`queryResource()` anyway. **No probe of `.data` can predict which branch a
subsequent `.data` read will take** — including a probe on `data` itself, since
the two reads are separate proxy gets with a window between them.

Two revisions of a real fix were written this way (`state.data !== undefined`,
then `fetchStatus === "idle"`) and both re-broke the scenario they were meant to
fix. The remedies below work because none of them takes a tracked `.data` read
at all, so the branch is irrelevant.

**Why a status guard is exposed, mechanically.** The suspending branch is taken
exactly when `state.data === undefined`, and `status` is _also_ a store
property. So the hazard window is `state.status === "success"` while
`state.data === undefined` — two properties of one store transiently
disagreeing while `reconcile` propagates per property and dependent
computations run between the writes. The guard and the branch condition are
different store properties updated in sequence, not one atomic state. That
gives the audit criterion a mechanical form: **a tracked `.data` read guarded by
any store property other than the data it is guarding is exposed.** It covers
`isSuccess`, `status === "success"`, `isLoading`, `isPending` and `isFetching`
alike, and it explains why searching for an offending read _inside_ the observed
window keeps coming up empty — the read that registers ran earlier, in the
window where the two properties disagreed.

**Rule of thumb:** inside a component whose nearest boundary wraps
always-mounted chrome — the shell `<Suspense>` at `V2Shell.tsx:740`, or the
app-wide one — a guarded `.data` read is not enough. Any of three remedies
works, in rough order of blast radius:

1. **Seed the query** (`initialData` + `initialDataUpdatedAt: 0`) — protects
   every consumer, present and future, and cannot be undone by a later reader.
2. **`untrack(() => query.data)`** — protects that one read, preserves the
   exact value, and is the least invasive. Pair it with a subscription, and
   pick the subscription deliberately: `void query.dataUpdatedAt` is enough for
   absent→present transitions (an empty query reports `0`), but it is
   `Date.now()` on success, so two writes inside one millisecond share a value
   and `setQueryData` accepts an explicit `updatedAt` that can repeat. Where a
   flag must reflect _every_ write, subscribe to the query cache and read the
   value from the cache too — notification and value must come from the same
   source, or the notification arrives before the store settles and the read
   returns the previous value.
3. **`getQueryData`/`getQueryState`** — also protects one read, but substitutes
   the _value_, so it diverges wherever `placeholderData` is used (never
   written to the cache) or where a reactive key changes before an observer
   writes `initialData`. Prefer (2) unless you specifically want the cache.

Reserve plain guards for reads whose blast radius is a single surface.

### Guard at the source: derived accessors are the worst landmine

A hook that returns a **derived accessor reading `.data`** (e.g. `const status = () => q.data ?? EMPTY`, or `syncedAt: () => q.data?.syncedAt ?? 0`) suspends at the **consumer's** call site, inheriting whatever boundary the consumer sits under. The consumer can't see the hazard. **Fix it once, inside the hook**, so every consumer is safe:

```typescript
// ❌ Hidden landmine — suspends wherever a consumer calls status() during render
const status = () => statusQuery.data ?? EMPTY

// ✅ Guard inside the hook; consumers stay simple and safe
const status = () =>
  statusQuery.isPending ? EMPTY : (statusQuery.data ?? EMPTY)
```

Any hook exposing `data`, a derived accessor over `.data`, or a `get`-property over `.data` must guard internally with `isPending` or read only in an `isSuccess` branch. Hooks already hardened this way (use as reference): `useAIDataConsent`, `useUserAvatar`, `useModelsSync`, `useTermsOfService`, `useRunningJobCount` (in `useAgentJobs`), plus `useSubjectGraph`, `useTopSubjects`, `useMemorySearch`. When you guard a derived accessor, return the **same** value the accessor already yields for the empty case (`[]`, `0`, `""`, `null`, `EMPTY_*`) — that keeps behavior identical, swapping only "suspend" for "show the empty state briefly."

### Gate hooks above the shell must UNTRACK their `.data` reads (persisted-cache flash)

An `isSuccess`/`isPending` guard is **not sufficient** for a hook whose tracked
`.data` read sits between the app-wide `<Suspense>` and the shell — today that
is `useRegionStatus` (RegionGate). After a boot
with a **persisted query cache**, `data` is hydrated before the solid-query
resource behind the `.data` proxy resolves its first promise, so the guard
passes and the first-render read goes `resource.latest` → `read()`, permanently
registering that scope with the boundary that wraps the entire shell. Every
later observer emission on that query (the 30s `staleTime` timer, an
invalidate) re-runs the resource fetcher, whose promise is unresolved for one
microtask — long enough to flip the boundary to its fallback and back,
detaching and re-attaching `#main-content` (the "cold boot remounts the shell
~20s after load" report). The fix is to keep reactivity on plain store props
and read `.data` untracked:

```typescript
// ✅ Track isSuccess + dataUpdatedAt (plain store props); read data untracked
if (!q.isSuccess) return "resolving"
void q.dataUpdatedAt
return untrack(() => q.data)?.features?.[FLAG] === true
```

Regression coverage: the stability-harness scenario
`v2-persisted-reload-features-refetch-keeps-main-content` reproduces the flash
deterministically (persisted reload + `__dittoSimulator.refetchFeatures()`);
it was written against the since-removed V2 access gate, which read the
features query, and now guards against any new gate doing the same.
This applies only to reads whose nearest boundary contains `#main-content`;
surface-level consumers under their own inner `<Suspense>` keep using the
normal `isPending`/`isSuccess` guards above.

### Gate hooks above the shell must also LATCH their answer (mid-session reset)

Untracking fixes the Suspense half of the problem. It does nothing for the
other half, which is not a Suspense flip at all: a gate renders the shell from
a plain `<Show>`/`<Switch>`, so if its accessor ever returns its _loading_ value
again after having resolved, the shell is swapped for the fallback and rebuilt
— `#main-content` detached, scroll, focus and any open panel gone. The
`isSuccess` guard that makes untracking safe is exactly what causes this:
`isSuccess` goes false again on a `resetQueries`, a re-key, or a gc eviction,
so a straightforward `if (!q.isSuccess) return "resolving"` re-enters the
loading arm mid-session.

So for a gate above the shell, "loading" must mean **never known**, not
**temporarily unknown**. Latch the last authoritative answer, keyed by whatever
identity makes it valid (uid), so a different account still resolves from
scratch:

```typescript
let latched: { uid: string | undefined; state: State } | null = null
return () => {
  const uid = user()?.uid
  if (!q.isSuccess) {
    return latched && latched.uid === uid ? latched.state : "loading"
  }
  void q.dataUpdatedAt
  latched = { uid, state: derive(untrack(() => q.data)) }
  return latched.state
}
```

The since-removed V2 access gate latched this way; any new gate above the
shell must too. Regression coverage: the stability-harness scenario
`settings-ditto-code-reset-preserves-draft-focus-scroll` (which resets `user`,
`keyStorage` and `features` under an open settings panel with a dirty draft).
When you see the
`[REGRESSION] #main-content remounted` log, check the gates before hunting for
an unguarded `.data` read: the pending query keys in that report name the query
that reset, not necessarily anything that suspended.

### Every top-level surface MUST own its `<Suspense>` boundary (defense-in-depth)

"Guard at the source" is necessary but **not sufficient by itself** — it demands perfect discipline across every shared hook forever, and a single unguarded `.data` read on a hot path silently regresses the **whole app**. This is not hypothetical: the app-wide scroll-reset + focus-loss bug was fixed and then **reintroduced 17 minutes later** by an unrelated "QA remediations" commit. The durable defense is structural, not vigilance.

- The authenticated app has ONE app-wide `<Suspense fallback={<AppSkeleton/>}>` at `FullApp.tsx`. If that boundary is the **nearest** one when any descendant suspends, the entire shell — **including `#main-content`** — is detached and remounted. A remount is the _only_ thing that loses **scroll position AND input focus simultaneously, across every surface at once**. Symptom: scroll jumps to top and the focused `<input>`/textarea blurs — on Files, Settings, Memories, and chat — and it's **intermittent** because only a _cold_ query (first load / gc eviction / invalidate-to-pending) suspends; warm queries don't. That intermittency is why it's so hard to repro and keeps "coming back."
- Therefore **every top-level surface in `ChatFeed`'s `<Switch>` must be wrapped in its own inner `<Suspense fallback={<…Skeleton/>}>`** (`FilesSkeleton`/`AgentTasksSkeleton`/`MemoriesSkeleton` in `src/components/skeletons/SurfaceSkeletons.tsx`; Settings gets its boundary via `LazyShow`). This bounds the blast radius: a cold read can blank at most that one surface, never the shell. **The app-wide boundary must never be the nearest boundary for surface content.**
- Keep **always-visible chrome that holds focus or scroll OUTSIDE the inner boundary.** The chat composer (`SendMessage`) lives outside the message-list `<Suspense>`, so a conversation re-suspend repaints only the messages and never tears down the focused textarea.
- Fallbacks must be **real wireframe skeletons that reuse the surface's layout classes** (`main-surface-*`), not blank `<div>`s — same pattern as `AppSkeleton`/`ConversationSkeleton`, so the loading→loaded transition has no layout shift.

**Pre-merge invariant check (do this for any change to a Suspense boundary, how a surface mounts, or a query key on a shared/always-mounted path):** confirm `#main-content` is **never removed** while navigating between surfaces, switching graphs (`?graph=`), or typing into a settings input on a cold cache. This is automated in two layers — you should rarely need a manual observer:

- **Dev/simulator builds install the observer for you**: `src/lib/devMainContentGuard.ts` (wired in `FullApp.tsx` `onMount`, dev/simulator only, tree-shaken from production) logs `[REGRESSION] #main-content remounted` with the pending query keys that suspended. If you see that log without a route change, a descendant is suspending the app-wide boundary: find the unguarded `.data` read (or the query that re-keyed/reset into `pending`) and either guard it at the source or add the missing inner `<Suspense>`.
- **CI enforces it**: `bun run test:simulator-stability` includes `mobile-drawer-cold-settings-keeps-main-content` (cold cache + mobile drawer + Settings tabs — the exact iOS regression path from #2078's follow-up) plus desktop scroll/focus scenarios, all asserting zero `#main-content` removals.

**Lint enforces the read-level guards** (`scripts/lint/ditto-solid-query-plugin.mjs`, all `"error"` in `.oxlintrc.json`):

- `ditto-solid-query/require-guarded-query-data` — derived accessors reading `.data` need `isPending`/`isSuccess` guards.
- `ditto-solid-query/require-guarded-jsx-query-data` — `.data` reads in JSX need a guard in the same component; flags `isLoading`-as-guard with a dedicated message (the #1845 landmine).
- `ditto-solid-query/no-static-accessor-query-key` — accessor-parameterized hooks must use function-form `queryKey`/`url` so keys track the accessor (the useGraphShares class of bug).
- `ditto-solid-query/no-query-result-destructure` — query proxies must not be destructured.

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
    queryKey: ["memory-search", searchTerm()],
    url: (userId) =>
      `/api/v2/users/${userId}/memories/search?q=${encodeURIComponent(searchTerm())}`,
    schema: MemorySearchResultSchema,
    enabled: () => searchTerm().length >= 3,
    fallback: { results: [], total: 0 },
  })
}
```

**Options Reference:**

| Option                      | Type                           | Default  | Description                                          |
| --------------------------- | ------------------------------ | -------- | ---------------------------------------------------- |
| `queryKey`                  | `string \| unknown[]`          | required | Cache key (userId auto-appended if auth required)    |
| `url`                       | `string \| (userId) => string` | required | API endpoint (relative paths prefixed with BASE_URL) |
| `schema`                    | `ZodSchema`                    | required | Response validation schema                           |
| `requiresAuth`              | `boolean`                      | `true`   | Whether to require authentication                    |
| `enabled`                   | `boolean \| Accessor<boolean>` | auto     | Additional enable condition                          |
| `fallback`                  | `TData`                        | -        | Value to return on validation failure                |
| `staleTime`, `gcTime`, etc. | -                              | -        | Standard solid-query options                         |

### Query Hook Decision Tree

Use this to pick the right hook for any data-fetching need:

```
Is the data paginated / infinite scroll?
├── Yes → createPaginatedQuery() from @/hooks/utils/queryHelpers
│          (handles cursor-based pagination automatically)
└── No → Is data from a Ditto API endpoint?
         ├── Yes → useDittoQuery() — handles auth, Zod validation, userId in key
         │         Does the data have a safe "empty" fallback?
         │         ├── Yes → Add fallback: [] / fallback: null
         │         │         (data is T[], never undefined — no null-check needed)
         │         └── No  → Omit fallback
         │                   (data is T | undefined — guard with isLoading)
         └── No  → useQuery() directly from @tanstack/solid-query
                   (e.g., browser APIs, third-party endpoints, custom fetchers)
```

**Mutation (write operations):** always use `createMutation()` — never use `useQuery` with POST/PUT.

**Quick reference:**

| Scenario                           | Hook                                                   |
| ---------------------------------- | ------------------------------------------------------ |
| Authenticated GET with Zod schema  | `useDittoQuery({ requiresAuth: true })`                |
| Public GET with Zod schema         | `useDittoQuery({ requiresAuth: false })`               |
| Conditional query (search, filter) | `useDittoQuery({ enabled: () => term().length >= 3 })` |
| Paginated list (load more)         | `createPaginatedQuery()`                               |
| Custom fetch / browser API         | `useQuery()` directly                                  |
| POST / PUT / DELETE                | `createMutation()`                                     |

**Fallback guidance:**

```typescript
// ✅ Use fallback for list/collection endpoints — prevents undefined juggling
const bookmarks = useDittoQuery({ ..., schema: BookmarkArraySchema, fallback: [] })
bookmarks.data // Bookmark[] — always an array

// ✅ Omit fallback for single-entity endpoints — undefined signals "not loaded yet"
const profile = useDittoQuery({ ..., schema: ProfileSchema })
profile.data // Profile | undefined — check isLoading before use
```

## Code Style Guidelines

- **Formatting**: 2 spaces, double quotes, ES5 trailing commas
- **TypeScript**: Strict mode enabled, use explicit types for function params and returns
- **React**: Functional components with hooks, avoid class components
- **Naming**: PascalCase for components/types, camelCase for variables/functions
- **UI Components**: Use shadcn/ui components (install with `bun shadcn add <component>`)
- **CSS**: Utility classes with Tailwind, avoid component-specific CSS files
- **Error Handling**: Use try/catch for async operations, and show errors through `src/lib/errors` — see "User-facing errors" below
- **Imports**: Group imports by external libs first, then internal modules
- **Components**: Keep components focused on a single responsibility
- **Icons**: Use Lucide React for icons (`import { Icon } from "lucide-react"`)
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
  - Treat `src/components/ChatFeed.tsx`, `src/components/CustomScrollToBottom.tsx`, `src/hooks/useConversationHistory.tsx`, `src/lib/chat-scroll.ts`, `src/lib/scroll-preservation.ts`, and `scripts/tests/simulator-scroll-harness.ts` as one regression surface.
  - Do not rely on browser `overflow-anchor` alone for ChatFeed streaming, sidebar, image, or query-invalidation changes. Preserve anchors explicitly for mid-history readers and pin bottom-pinned readers during animated buffer collapse.
  - Keep message row identity keyed by stable message IDs, not `Memory` object references. Background refetches create fresh objects and can otherwise recreate the whole DOM list.
  - The single app-wide `<Suspense>` at `FullApp.tsx`, the per-surface inner `<Suspense>` boundaries in `ChatFeed`'s `<Switch>`, and any query key on a shared/always-mounted path are part of this regression surface too — a cold read that suspends the app-wide boundary remounts `#main-content` and loses scroll + focus everywhere. See "Every top-level surface MUST own its `<Suspense>` boundary" above for the rule and the pre-merge `#main-content` invariant check.
  - When adding any new query used by ChatFeed-adjacent surfaces, add simulator mock coverage so the scroll harness does not fall through to a real backend or retry unrelated failures.
  - Run `bun run test:simulator-scroll` against `bun run simulator --host 127.0.0.1 --port 3001` after touching this surface. CI runs the same harness via `bun run test:simulator-scroll:ci`.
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
