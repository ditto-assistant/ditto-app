# Depot CI

Automatic app validation and its GitHub dispatch-only mirror are paused under
DITTO-843; both definitions are retained as `ci.yml.disabled`.
The cost audit and pause policy live in one place:
[backend/docs/ci-cost-pause.md](https://github.com/ditto-assistant/backend/blob/main/docs/ci-cost-pause.md).
Depot owns PR preview deployment and stack cleanup. The obsolete GitHub Actions
preview workflow is removed, so it no longer starts a runner just to route to
Depot. The owner switch and historical migration procedure are described below.
The pause also covers overnight validation. Preview, release,
migration-numbering, and cleanup workflows remain active where present.
Use a focused preflight only for an active workflow changed by the task, after
inspecting its side effects; it does not prove a published-head check or deploy.

Run affected checks locally against the working tree:

```sh
bun run lint
bun run lint:copy
bun run typecheck
```

Existing test scripts remain available for targeted local runs.
`Depot CI / app-required` (App 219785) has been removed from required checks
for the pause; restore it only after the retained workflow is re-enabled and
emits a successful result.

## Firebase PR previews

`.depot/workflows/firebase-hosting-pull-request.yml` moves the entire PR preview
lifecycle to Depot CI: change detection, exact-head builds, Firebase publication,
backend selection/linking, deterministic test accounts, and shared-session QA.
`.depot/workflows/preview-cleanup.yml` owns cleanup after close or stack merge. Builds use 4 CPU / 16 GB; routing, changes, and cleanup use
2 CPU / 8 GB. Fresh Linux workers install Chromium's system dependencies.
The production web deploy also runs on Depot
(`.depot/workflows/firebase-hosting-merge.yml`, DITTO-3174): GitHub-hosted jobs
stopped starting once the organisation's Actions budget ran out. The GitHub copy
(`.github/workflows/firebase-hosting-merge.yml`) is kept for manual dispatch only;
never give both a push trigger. GitHub workflows that wait on its `workflow_run`
do not see Depot runs: the Depot job `mobile_release` dispatches the Android and
iOS releases for each new release, and release notes catch up on their schedule.
The daily orphan sweep remains on GitHub.

### Deployment gate

Depot reads `.github/preview-deployer.json` from the trusted default branch.
Keep `provider: depot` for normal operation and use `paused` to stop deployment
and cleanup. The `github` value and `depot-preview` label remain understood for
older PR heads; they are migration compatibility, not a working rollback after
the GitHub workflow's removal. Fork and superseded-head guards, exact-head
builds, test-account minting, and Depot cleanup remain unchanged.

The retired GitHub workflow is also disabled in repository Actions settings,
which stops older PR heads from starting its `route` job. A legacy PR head
without the Depot workflow must rebase onto current main before its next preview
deployment. Depot's trusted default-branch cleanup handles closed legacy heads.

Restoring GitHub preview deployment requires restoring its workflow from Git
history and re-enabling it in Actions settings. Pause and drain both providers
before any ownership change; their concurrency locks do not span providers.

### Native mobile cost pause

`.github/workflows/native-mobile.yml` now accepts only manual dispatch. The
workflow is disabled in Actions settings as an immediate pause for old PR heads
too. Re-enable it explicitly before requesting manual iOS/Android diagnostics;
normal PR updates no longer launch the macOS `ios-native` job. Test scripts and
both native jobs remain available for deliberate use. Automatic Depot validation
stays paused under DITTO-843.

### Historical migration and acceptance

The sections below record the original dual-provider cutover. The GitHub preview
workflow has since been removed; these instructions are not the current
activation or rollback procedure.

Both preview workflows read `.github/preview-deployer.json` **from the repository's
default branch through the GitHub API**, not the PR checkout. The allowed values
are `github`, `depot`, and `paused`; the current default is `depot`. If the switch
is set to `github`, a same-repository PR with the `depot-preview` label selects Depot, allowing
a bounded canary before the global cutover. `paused` always overrides the label.
Both workflows use the labels in the same GitHub event, not PR-controlled code.
Only a missing file (before this PR lands) falls back to GitHub; invalid JSON,
unknown values, and API failures stop the route job. Never delete the switch to
pause deployments.

The read-only route job runs before any deployment credentials are used. Fork PRs
skip it. Both deployment and cleanup use the same owner. The selected workflow
retains per-PR concurrency with cancellation disabled so a newer event cannot
interrupt provisioning. **Concurrency is local to each CI provider**: changing the
switch does not stop jobs that already passed their gate. Use the drain below.

### Credentials before activation

Depot secrets are separate from GitHub Actions secrets. Provision the following
repository-scoped secrets in Depot for `ditto-assistant/ditto-app`, using the same
values as the existing preview workflow; do not rotate or print values during
migration:

- `DITTOBOX_SSH_KEY`
- `FIREBASE_SERVICE_ACCOUNT_DITTO_APP_DEV`
- `PREVIEW_LOGIN_SECRET` (the preview-account seed; renamed from `PREVIEW_TEST_ACCOUNT_SECRET` at the DITTO-2431 rotation and equal to Backroom's `PREVIEW_TEST_ACCOUNT_SECRET` Worker secret)
- `PREVIEW_SOURCES_APP_ID`, `PREVIEW_SOURCES_APP_PRIVATE_KEY`
- `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`,
  `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`,
  `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_MEASUREMENT_ID`, `VITE_WEBSOCKET_URL`

Depot supplies `GITHUB_TOKEN`; do not copy a token from a GitHub job. Keep the
workflow's contents-read, checks-write, and pull-requests-write permissions.
The Firebase action uses the existing service-account JSON, not OIDC, so this
migration does not change cloud federation or SSH authorization.

The three previously missing `PREVIEW_*` secrets were imported on 2026-09-22
using Depot's one-shot secrets migration (GitHub run `35778789044`); all three
names now appear in Depot. Values were not printed or rotated. Presence does
not prove remote access: the canary preview must still publish and mint accounts.
Recheck with `depot ci secrets list --repo ditto-assistant/ditto-app`.

### Repository variables

Depot CI variables (`vars.*`) are also separate from GitHub Actions repository
variables. An unset variable silently evaluates to empty in Depot expressions
and env blocks, which skips `Configure production consent redirects`, bakes an
empty `VITE_GOOGLE_REDIRECT_HOSTS`, skips `desktop_release`, and disables the
automatic `ios-release.yml` dispatch. Keep these non-secret repository-scoped
variables synced with GitHub (`gh variable list --repo ditto-assistant/ditto-app`):

- `AUTH_CONSENT_ENABLED` (enables the production `/oauth/consent` and `/apps/consent/:id` redirects to `auth.heyditto.ai`)
- `GOOGLE_REDIRECT_HOSTS` (baked into `VITE_GOOGLE_REDIRECT_HOSTS` on production builds)
- `DESKTOP_RELEASE_AUTOMATION_ENABLED` (enables `desktop_release` dispatch on new releases)
- `IOS_RELEASE_ENABLED`, `IOS_TESTFLIGHT_UPLOAD_ENABLED`, `IOS_AUTOMATIC_RELEASE_ENABLED` (match `ios-release.yml`'s automatic path in `mobile_release`)
- `MICROSOFT_SIGN_IN` (passed as `VITE_MICROSOFT_SIGN_IN` to `build:auth` in PR previews)

Inspect with `depot ci vars list --repo ditto-assistant/ditto-app` and update
with `depot ci vars set <NAME> --repo ditto-assistant/ditto-app --value <VALUE>`.

### Test one PR on Depot

First ensure the PR head includes **both** guarded workflows. Wait for all of
that PR's existing GitHub/Depot preview runs to finish, add the `depot-preview`
label, then push the tested head. Label changes alone do not deploy. Confirm
GitHub skips its deploy and Depot publishes the preview and mints test accounts.
Keep the label through close/merge so Depot also owns cleanup. To return an open
PR to GitHub, drain its runs before removing the label and pushing again. Never
label a PR that still carries the unguarded GitHub workflow.

### Stack-safe cleanup on Depot

`.depot/workflows/preview-cleanup.yml` runs on a push to `main`, a
`pull_request_target: closed` event, or manual dispatch with `pr_number`.
The push path paginates the pushed commit range and resolves associated PRs,
covering every merged stack layer even when the upper PR's close-event workflow
never starts. Discovery and deletion always check out the trusted default
branch, because intermediate stack branches may already have been deleted.

Cleanup shares the deployment's per-PR Depot concurrency group. After waiting,
it re-reads the PR state and the owner switch. It skips reopened/fork PRs,
paused ownership, old heads whose workflow is still owned by GitHub, and exact
close receipts posted by the Depot integration. Accounts are removed first;
Auth domain and backend teardown still run if an earlier stage fails. The job
fails on any incomplete stage and records a receipt only after all three pass.
Layers in a cleanup matrix run sequentially because Firebase Auth domains share
a read/modify/write list. No preview/deployment credentials are used by candidate
discovery.

### Reviewed cutover and rollback

1. Validate a real labeled stack: deploy each layer on Depot, merge the stack,
   and inspect the default-branch push's cleanup matrix, removed-account counts,
   verified domain removal, backend teardown, and per-PR receipts.
2. Audit open PR heads before changing owners. A head with both the Depot
   workflow and an unguarded GitHub workflow is a blocker. A legacy head without
   a Depot workflow continues using GitHub until rebased; do not rewrite other
   contributors' branches just to migrate CI. Its cleanup also stays on GitHub.
3. Set the default-branch owner to `paused` through a PR, then drain queued and
   running preview workflows on both providers. Provider concurrency locks do
   not span GitHub and Depot. Record events skipped while paused.
4. In the activation PR, set the owner to `depot`. Current/updated heads use
   Depot automatically, with no label required; older workflow revisions retain
   their existing single owner. Verify an unlabeled preview on shared QA,
   exact served assets, minted accounts, and automatic post-merge cleanup.
   Replay any skipped deploy via a title edit/synchronize event and any skipped
   cleanup via Depot manual dispatch with that closed PR's number.
5. Roll back with `paused` → drain → `github`. Never rerun pre-migration workflow
   revisions after updating a PR to Depot. Production deploys remain on GitHub.

Depot supports these triggers and workflow syntax in its
[compatibility guide](https://depot.dev/docs/ci/compatibility). Credential
presence alone is not live deployment evidence.

Local contract validation (no infrastructure mutations):

```sh
bun test ./scripts/ci/preview-deployment-contract.test.ts
bun run lint
```

Do not run the deployment job as a preflight: it provisions remote backends and
publishes previews. Passing contract tests is not evidence of a live Depot
publication; activation requires the hosted checks above.

### Verify a native stack merge

Use a two-layer stack containing the guarded workflows, with `depot-preview` on
both PRs while the default owner is GitHub. If a documentation-only layer does
not otherwise need a preview, edit its title after creation to request one.
Wait for publication and test-account provisioning on both layers before merge.
Merge the top layer once; the resulting `main` push must discover both closed PR
numbers and complete both cleanup matrix jobs. Inspect the per-PR cleanup
receipts and logs, including removed users and zero remaining matching Auth
domains. A successful manual replay alone does not pass this acceptance check.

### Recorded stack acceptance

On 2026-09-22, [#2870](https://github.com/ditto-assistant/ditto-app/pull/2870)
and [#2871](https://github.com/ditto-assistant/ditto-app/pull/2871) both published
previews through Depot before a native stack merge. The automatic
[cleanup run](https://depot.dev/orgs/4q2czr6whg/workflows/f23vx1ksc7) discovered
both layers from the merge push and completed both cleanup jobs: seven Firebase
users removed per PR, both Auth domains removed, and backend teardown completed.
A separate read-only Firebase check confirmed neither PR domain remained.

The owner then moved through `paused` in
[#2873](https://github.com/ditto-assistant/ditto-app/pull/2873) and `depot` in
[#2874](https://github.com/ditto-assistant/ditto-app/pull/2874). The drain found
no active preview deployment jobs on either provider. Deployment events for
#2874 and cleanup for #2873 were intentionally skipped during the pause; replay
that closed PR cleanup and verify an unlabeled preview after activation.
These are dated acceptance results, not a substitute for checking current runs.

## Backend-only and Backroom-only previews (DITTO-1326)

Provisioning for `be-N` and `br-N` lives in `.depot/workflows/backend-preview.yml`
and `backroom-preview.yml`. Both use the existing omniaura Depot connection
(`tag:depot`) and the job-local pinned SSH transport to `100.95.18.117:22`.
No new Tailscale trust credential or public SSH fallback is needed.

The corresponding `.github/workflows/` files are compatibility relays only:
callers keep `workflow_dispatch` against `main`, the existing input names and
the existing Actions-write dispatch token. Each relay runs trusted inline code
without checking out a branch or using repository secrets, then sends one
`backend-preview-depot` or `backroom-preview-depot` repository event to its own
repository with a short-lived `GITHUB_TOKEN`. GitHub requires Contents-write
for that event. The Depot listener subscribes only to the suffixed event;
legacy repository events and manual requests therefore cannot deploy twice.
The caller's GitHub run proves forwarding only; follow the Depot run for
provisioning, account minting, Backroom linking/QA and cleanup.

Both Depot workflows also run the relay/transport tests on matching PRs. The
provisioning job is guarded to repository events, so PR checks cannot deploy.
Before pushing a change to this active workflow, run the focused, non-mutating
preflight `depot ci run --workflow .depot/workflows/backend-preview.yml --job test`.
Normal app validation remains paused under DITTO-843.

Depot currently lacks the optional `BACKEND_REPO_COMMENT_TOKEN` and
`BACKROOM_REPO_COMMENT_TOKEN` secrets (name-only audit, 2026-10-23). Until those
are separately configured, the existing artifact fallback carries minted
credentials; a successful deploy need not have a sticky cross-repository comment.
Never print or paste those credentials into another tracker.
