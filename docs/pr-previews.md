# PR Previews, Test Accounts & Hosted QA

## PR Preview Backend Pinning

Firebase PR previews use the production API by default. Testers sign in with
their own accounts and exercise live production data through the usual API
permissions. The workflow provisions no backend and mints no QA accounts by
default. `[backend:prod]` explicitly selects the same behavior.

For backend changes or isolated test data, add `[backend:main]` or
`[backend:feature/my-branch]`. The workflow deploys an isolated backend with a
synthetic tester database, links it to the preview build, and mints test
accounts. The database starts empty with migrations and synthetic test accounts.
Rerun the preview after a backend push. Retrying
the same backend commit preserves its healthy database. Closing the owning
frontend PR removes the backend and database.

**Public PR hygiene:** this repository is public. Preview deployments report a
clean `Deploy Preview` status check without posting preview URLs in PR comments
or check runs, and public test-account comments list minted handles, tiers, and
status without preview addresses, email addresses, or credentials. Do not paste
temporary preview URLs (including `.web.app` channels) or test credentials into
public PR descriptions, comments, or logs. Maintainers retrieve preview URLs
and test credentials through internal tooling.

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

Isolated PR environments start with an empty database and migrations. First
sign-in with a real identity creates local application state without importing
production records. Test accounts use synthetic fixtures. Reusing the same
generation retains changes. Sharing a preview shares that generation and its
expiry. A new generation starts fresh. The host checks for expiry every minute
after 72 hours, even for open PRs. The database timer does not delete Firebase
identities or hosting channels. Database title markers cannot select imports.

### Preview test accounts

An isolated preview mints deterministic QA logins so automated checks and
maintainers can sign in with email + password and test the PR itself. The
roster is served by every preview-mode backend at
`GET /api/v2/preview-test-accounts/roster`; the workflow mints whatever that
returns. When the backend serves no roster (an older branch, or a lane outside
preview mode) it falls back to the checked-in `scripts/preview-test-accounts.json`
(free, spark, strong and hero accounts, some with a zero or large balance, some
pre-seeded with fake memories). The sticky comment names which source was used. The
workflow creates one Firebase user per entry with uid `preview-pr<N>-<handle>`,
then signs in as each user and calls the backend's preview-only
`POST /api/v2/users/{uid}/preview-test-account` to set the tier, balance and
memories. On public `ditto-app` PRs, the sticky `<!-- preview-test-accounts -->`
comment lists minted handles, tiers, balances, and status without preview URLs,
test account email addresses, or passwords; read it with `gh pr view <N> --comments`
or `gh api`. **This repository is public, so preview URLs, test account emails,
and passwords are never posted** on PR comments, job summaries, logs, or
artifacts. All accounts of a preview share one password derived from the
`PREVIEW_LOGIN_SECRET` GitHub Actions secret (the scripts read it as
`PREVIEW_TEST_ACCOUNT_SECRET`), and the PR-preview mint step runs the default
branch's script from `.preview-control`. Maintainers retrieve preview addresses
and credentials through internal preview tooling. Never paste preview URLs or
test credentials into a PR, issue, commit or public log.

Override the roster for one PR with a body block such as
`<!-- preview-accounts {"accounts":[{"handle":"qa","planTier":"hero","memories":true}]} -->`
or disable minting with `<!-- preview-accounts none -->`, then edit the title to
retrigger the preview. `"fixtureState":"fresh"` mints an account that has not
accepted the Terms, for first-run testing. The automated preview checks never
sign in as one, so list at least one other account or those checks are skipped.
`handle` is lowercase kebab-case; `planTier` is free,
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
not: redeploying the lane creates an empty migrated database, which drops the plan tier,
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
prod-2 — the same coordinator, synthetic database and Terraform DNS as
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
separate origin, so a preview override never leaks into it, and
`src/lib/apiBase.ts` honours `?apiBase=` only on the staging hosts it lists, on
Firebase preview channels and on a dev server on this computer or local network. Everywhere else, including
the hosts customers use, which serve the same unpinned build, it ignores the
query and deletes a stored override. Firebase's default names for the live site
(`ditto-app-dev.web.app`, `ditto-app-dev.firebaseapp.com`) are among those: use
`staging-app.heyditto.ai`, or a preview's own `--<channel>` name. Desktop,
Android, iOS and Chrome extension releases are pinned to production: whatever
Vite mode they are built in, they send credentials only to the production API.
Local native builds (`cap:run:*`) are not pinned and still accept a local or
preview backend.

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
PR (a private repository) using `BACKEND_REPO_COMMENT_TOKEN` — a fine-grained
PAT (or GitHub App token) on `ditto-assistant/backend` with _Pull requests: write_.
Public job summaries and artifacts in this repository omit preview URLs, email
addresses, and passwords. `destroy` removes the lane and the Firebase users for
scope `be<N>`.
Concurrency is per backend PR, and a redeploy at the same backend commit keeps
its database, as with `pr-N`.

### Backroom-only previews

A `ditto-assistant/backroom` PR with an explicit backend marker gets a `br-<Backroom PR>` lane on prod-2 and
its own first-party hostname without any ditto-app PR: the coordinator builds
the backend (`main` unless the Backroom PR title pins `[backend:<branch>]`),
initializes a synthetic database, and `link` routes that PR's immutable Cloudflare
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
PREVIEW_URL=<preview> QA_EMAIL=<preview test email> \
  QA_PASSWORD=<preview test password> bun scripts/tests/preview-draft-durability-smoke.ts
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
