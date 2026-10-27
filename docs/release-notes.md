# Release notes and backfill

After a successful main deploy, `.github/workflows/release-notes.yml` plans
every missing tagged release in the What's New archive. The archive begins
at its oldest existing JSON entry; tags older than that are historical and
are not recreated. Only strict `vX.Y.Z` tags reachable from main count.

For each missing release, the job renders the commits after the preceding
ancestor release tag through that release's tagged commit. Notes PR merge
dates do not affect this range. Each release gets its own JSON entry, even
when newer notes already exist. Releases without source changes are skipped;
the agent also skips source-only maintenance with no user-facing changes.
Existing notes, including previously merged rollups, stay unchanged.

The no-shell, read-only-GitHub agent drafts the backlog in one run. A fresh
publish job recomputes the allowed targets, checks them against an immutable
plan artifact uploaded before the agent ran, copies only missing notes, formats
and validates every new entry, and updates only package.json's version line.
If a newer release appeared during drafting, publication fails rather than
mislabeling the draft. A new trigger or manual rerun plans the latest backlog.

The result is one `release-notes/backfill-vX.Y.Z` PR. The auto-merge controller
requests Ditto Review, waits for CI and a trusted approval on that exact head,
and squash-merges it to publish the entries and catch package.json up to the
newest release tag. Repository protections remain enforced.
Unmerged notes remain missing on main, so the next release includes them
again. Same-version reruns preserve an existing branch and reviewer edits.
Older generated PRs are closed only after their version exists in the new
PR's tree; their branches are retained.

## Automatic review and merge

`.github/workflows/release-notes-auto-merge.yml` only accepts same-repository
PRs authored by the release-notes App, targeting main with a generated notes
branch and title. It independently validates every changed file: only new,
schema-valid notes JSON and an advancing package.json version line are allowed.
It never checks out PR code. Other PRs and edits to existing notes require the
normal manual workflow.

The controller requires the current head's successful title check, Depot
preview route/change/build checks, published preview and Ditto Review check.
It verifies the check Apps as well as their names, requires the trusted
Ditto bot's APPROVE verdict for the same SHA, and blocks on unresolved review
threads, other pending/failed checks, legacy statuses or an unclean merge.
Skipped preview builds only count alongside a successful preview on that head.
Automatic full-app validation remains paused under DITTO-843; this does not
pretend those paused jobs have run.

The controller uses a bounded wait while review/CI settle. Generated PR events,
final Ditto comments, preview-account comments and completed title/release
workflows resume reconciliation. It avoids relying on check_run events, which
GitHub can suppress for Actions-associated SHAs. The existing release-notes App
performs the final SHA-guarded merge so the normal production deploy is triggered.
If its credentials are absent, automation fails closed; it never falls back to
a GITHUB_TOKEN merge. A manual retry can run **Release Notes Auto-merge** with
the PR number. Both credentials already used by the publisher must stay set.

The final merge rechecks the PR head and uses GitHub's server-side SHA guard.
A push invalidates the earlier decision and requires current-head CI/review.
Review requests carry a per-head marker to avoid repeatedly pinging the bot.
Ditto Review admits this publisher's signed commands only for its own generated
PRs in ditto-app, with the same head marker. Other bots and fix commands remain
ineligible; normal repository admission, billing and review budgets still apply.

Inspect the plan locally without credentials, inference, or publication:

```sh
bun scripts/release/plan-release-notes.ts .tmp/release-notes-input
cat .tmp/release-notes-input/plan.json
```

After the workflow fix merges, run **Release Notes → Run workflow** against
main, or use `gh workflow run release-notes.yml --ref main`. The next successful
main deploy also triggers it. The guarded controller reviews and merges eligible
generated PRs. The generation run and notes PR do not themselves publish
notes to the app; its normal merge deployment does.

Focused validation:

```sh
bun run test scripts/release src/components/WhatsNew/versions/schema.test.ts
bun run typecheck
bunx oxlint -c .oxlintrc.json scripts/release
actionlint .github/workflows/release-notes.yml
```
