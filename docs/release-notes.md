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

The result is one `release-notes/backfill-vX.Y.Z` PR. Review and merge it to
publish the entries and catch package.json up to the newest release tag.
Unmerged notes remain missing on main, so the next release includes them
again. Same-version reruns preserve an existing branch and reviewer edits.
Older generated PRs are closed only after their version exists in the new
PR's tree; their branches are retained. PRs with existing reviewer edits
should be checked before accepting the replacement.

Inspect the plan locally without credentials, inference, or publication:

```sh
bun scripts/release/plan-release-notes.ts .tmp/release-notes-input
cat .tmp/release-notes-input/plan.json
```

After the workflow fix merges, run **Release Notes → Run workflow** against
main, or use `gh workflow run release-notes.yml --ref main`. The next successful
main deploy also triggers it. Review the resulting PR's per-version wording
before merging. The generation run and notes PR do not themselves publish
notes to the app; its normal merge deployment does.

Focused validation:

```sh
bun run test scripts/release src/components/WhatsNew/versions/schema.test.ts
bun run typecheck
bunx oxlint -c .oxlintrc.json scripts/release
actionlint .github/workflows/release-notes.yml
```
