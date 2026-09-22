# Depot CI

These workflows run on Depot CI, not Depot GitHub Actions runners.
The GitHub CI workflow remains available through manual dispatch for rollback.
PR preview deployment has a gated Depot migration described below; GitHub remains
the deployment owner until the reviewed cutover.

Run the same checks against an uncommitted working tree:

```sh
depot ci run --workflow .depot/workflows/ci.yml
```

Use `--job <job-id>` for a targeted iteration. Small jobs use 2 CPU / 8 GB;
medium jobs use 4 CPU / 16 GB; backend Go-heavy jobs use 8 CPU / 32 GB.
Existing scripts and check behavior are retained. No production secrets are
needed for these validation workflows.

Required GitHub check: `Depot CI / app-required`, posted by Depot Code Access
(App 219785). It retains the same fail-closed dependency gate as GitHub CI.

## Firebase PR previews

`.depot/workflows/firebase-hosting-pull-request.yml` moves the entire PR preview
lifecycle to Depot CI: change detection, exact-head builds, Firebase publication,
backend selection/linking, deterministic test accounts, shared-session QA, and
close-event cleanup. Builds use 4 CPU / 16 GB; routing, changes, and cleanup use
2 CPU / 8 GB. Fresh Linux workers install Chromium's system dependencies.
Production deploys and the daily orphan sweep remain on GitHub.

### Deployment owner

Both preview workflows read `.github/preview-deployer.json` **from the repository's
default branch through the GitHub API**, not the PR checkout. The allowed values
are `github`, `depot`, and `paused`. This migration ships with `github`, so adding
the Depot workflow does not publish previews or delete resources from Depot.
A same-repository PR with the `depot-preview` label instead selects Depot, allowing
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
- `PREVIEW_TEST_ACCOUNT_SECRET` (must match the existing preview-account seed)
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

### Test one PR on Depot

First ensure the PR head includes **both** guarded workflows. Wait for all of
that PR's existing GitHub/Depot preview runs to finish, add the `depot-preview`
label, then push the tested head. Label changes alone do not deploy. Confirm
GitHub skips its deploy and Depot publishes the preview and mints test accounts.
Keep the label through close/merge so Depot also owns cleanup. To return an open
PR to GitHub, drain its runs before removing the label and pushing again. Never
label a PR that still carries the unguarded GitHub workflow.

### Reviewed cutover and rollback

1. Merge the migration while the switch is `github`. Ensure **every active base
   branch (including `v2`) and open PR** has the guarded GitHub workflow before
   switching owners. Old workflow revisions do not honor this switch. Do not
   rerun pre-migration workflow runs after cutover.
2. Provision and verify the credentials above. Confirm Depot has discovered the
   preview workflow and its route job reads `github`, with deployment and cleanup
   skipped. The [Depot compatibility guide](https://depot.dev/docs/ci/compatibility)
   describes supported events/actions; secrets require separate provisioning in
   [Depot](https://depot.dev/docs/ci/how-to-guides/manage-secrets-and-variables).
3. In a separately reviewed activation change, set the default-branch switch to
   `paused`. Drain **all queued and running preview workflows on both providers**,
   including routes that resolved the previous owner. Record PR events that arrive
   during the pause; skipped events are not replayed automatically.
4. Set the switch to `depot`. Exercise a disposable same-repo PR with an actual
   frontend change: verify default QA selection, exact served frontend assets,
   Firebase Auth domain registration, and sign-in with the minted preview account.
   Edit its title to select a pushed backend branch; verify backend build SHA,
   linked console/backroom URLs, and shared-session QA. Edit its body and confirm
   it does not deploy. Close it and verify accounts, Auth domain, backend, and
   database cleanup. Inspect actual Depot job logs and resources, not just the
   GitHub check summary. Replay paused open-PR deployments with a synchronize or
   reopen event; for PRs closed during the pause, rerun their guarded close-event
   run on the selected provider and verify cleanup before ending the cutover.
5. Roll back with the same `paused` → drain → `github` procedure. The existing
   GitHub implementation and secrets remain available. Do not flip directly
   between providers while either has in-flight deployment or cleanup jobs.

Local contract validation (no infrastructure mutations):

```sh
bun test ./scripts/ci/preview-deployment-contract.test.ts
depot ci run --workflow .depot/workflows/ci.yml --job lint
```

Do not run the deployment job as a preflight: it provisions remote backends and
publishes previews. Passing contract tests is not evidence of a live Depot
publication; activation requires the hosted checks above.
