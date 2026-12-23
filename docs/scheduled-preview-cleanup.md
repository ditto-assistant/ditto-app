# Scheduled preview cleanup

GitHub Actions runs the scheduled-preview-cleanup workflow daily on the default branch.
It uses this repository's GITHUB_TOKEN to confirm PR state and the existing
preview SSH credential to call the trusted controller on prod-2. No additional
GitHub App permissions or cross-repository token are needed.

The default branch's `.github/preview-deployer.json` controls frontend previews,
backend-only and Backroom-only dispatches, and cleanup. Use `github` for normal
operation and `paused` to stop preview mutations. Reissue any requests that
arrive during a pause.

The credentialed jobs use the repository-scoped Tailscale workload identity
configured in `TS_APP_PREVIEW_CLIENT_ID` and `TS_APP_PREVIEW_AUDIENCE`. It
admits the app repository and can mint ephemeral `tag:preview-ci` nodes with
access to the preview host's SSH port. Jobs still verify the pinned SSH host
key. Forked app pull requests never enter the credentialed jobs.

Discovery calls the controller's read-only sweep only to inventory previews.
It ignores the controller's age-based retirement decisions. The subsequent
cleanup job **executes destroy**, including Terraform Cloudflare DNS deletion,
route removal, services, and preview database retirement. It is not a dry run.
Only ready previews owned by this repository whose PR has been closed for at
least one hour qualify. Open PRs never expire by age; compatibility lanes and
other repositories' previews are excluded. Failed/interrupted previews need
manual recovery. A backlog larger than ten fails before any deletion.

Each deletion rechecks PR state after acquiring its per-preview GitHub Actions job lock.
GitHub lookup failures, missing PRs, and invalid inventory abort cleanup rather
than interpreting missing data as closure. The host's existing lifecycle lock
and Terraform scope validation remain authoritative. The adapter and tests are
mirrored in backend/scripts/dittobox and ditto-app/scripts/ci so each repository
can use its own token; keep those copies in sync.

The host's daily report timer may remain read-only: GitHub Actions owns the actual
scheduled deletion. This workflow handles backend resources. Firebase Preview Cleanup separately deletes
Firebase Hosting channels, test accounts, and Auth domains on close/merge. Its daily
02:00 UTC reconciliation inventories Hosting channels and Auth domains, rechecks PR
closure, and retries URL removal even if a prior cleanup receipt exists. This replaces
the old GitHub daily Firebase sweep. Production/live and open PR URLs are preserved. It also does not cover
Backroom-only br-N previews.

Activation: merging this PR enables the daily schedule with real deletion.
No host controller rollout or extra secret is required. PR CI runs only the
unit tests; discovery and cleanup require main and schedule/manual dispatch.
A manual workflow dispatch on main performs the same real cleanup. To stop
scheduled mutations, remove the schedule or disable this workflow in GitHub Actions;
the frontend also honors the existing preview-deployer pause/owner switch.

Validation:

```sh
python3 -m unittest discover -s scripts/ci -p test_scheduled_preview_cleanup.py
python3 -m unittest discover -s scripts/ci -p test_scheduled_preview_cleanup.py
```
