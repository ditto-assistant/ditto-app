# Scheduled preview cleanup on Depot

Depot runs the scheduled-preview-cleanup workflow hourly on the default branch.
It uses this repository's GITHUB_TOKEN to confirm PR state and the existing
preview SSH credential to call the trusted controller on prod-2. No additional
GitHub App permissions or cross-repository token are needed.

Discovery calls the controller's read-only sweep only to inventory previews.
It ignores the controller's age-based retirement decisions. The subsequent
cleanup job **executes destroy**, including Terraform Cloudflare DNS deletion,
route removal, services, and preview database retirement. It is not a dry run.
Only ready previews owned by this repository whose PR has been closed for at
least one hour qualify. Open PRs never expire by age; compatibility lanes and
other repositories' previews are excluded. Failed/interrupted previews need
manual recovery. A backlog larger than ten fails before any deletion.

Each deletion rechecks PR state after acquiring its per-preview Depot job lock.
GitHub lookup failures, missing PRs, and invalid inventory abort cleanup rather
than interpreting missing data as closure. The host's existing lifecycle lock
and Terraform scope validation remain authoritative. The adapter and tests are
mirrored in backend/scripts/dittobox and ditto-app/scripts/ci so each repository
can use its own token; keep those copies in sync.

The host's daily report timer may remain read-only: Depot now owns the actual
scheduled deletion. This workflow is separate from the Firebase channel/account
sweep and does not delete Firebase test identities or Hosting channels. Existing
close-event cleanup continues to handle those resources. It also does not cover
Backroom-only br-N previews.

Activation: merging this PR enables the hourly schedule with real deletion.
No host controller rollout or extra secret is required. PR CI runs only the
unit tests; discovery and cleanup require main and schedule/manual dispatch.
A manual workflow dispatch on main performs the same real cleanup. To stop
scheduled mutations, remove the schedule or disable this workflow in Depot;
the frontend also honors the existing preview-deployer pause/owner switch.

Validation:

```sh
python3 -m unittest discover -s scripts/ci -p test_scheduled_preview_cleanup.py
depot ci run --workflow .depot/workflows/scheduled-preview-cleanup.yml --job test
```
