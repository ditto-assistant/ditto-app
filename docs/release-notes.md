# Release notes, translations and backfill

After a successful main deploy, `.github/workflows/release-notes.yml` plans
every missing tagged release in the What's New archive. The archive begins
at its oldest existing JSON entry; tags older than that are historical and
are not recreated. Only strict `vX.Y.Z` tags reachable from main count.

For each missing release, the job renders the commits after the preceding
ancestor release tag through that release's tagged commit. Notes PR merge
dates do not affect this range. Each release gets its own JSON entry, even
when newer notes already exist. Large backlogs are planned in bounded batches
of 30 releases to stay within timeouts and API limits. Releases newer than
the latest archived note take priority, oldest first. Remaining slots go to
historical gaps, starting with platform-only releases that the old planner
missed. Within each group the oldest gaps come first. Each merged batch deploy triggers the next
until caught up. Releases without source changes are skipped;
the agent also skips source-only maintenance with no user-facing changes.
Existing notes, including previously merged rollups, stay unchanged.

There is one generated-content workflow after a successful deployment of
`main`; feature and integration branches continue through their normal PR flow.
The former push-triggered `translate.yml` is retired. The no-shell agent runs `gm/gpt-6-luna` through Ditto Router (`ditto-app-release-notes`)
and drafts the backlog with read-only GitHub access and a restricted `faircopy` tool. That
tool runs the pinned [Faircopy CLI](https://faircopy.dev/) from an isolated,
locked install, outside the agent-writable checkout. It offers no arbitrary
commands or paths and passes no Router/GitHub keys to the CLI. The agent must
call it, revise errors and consider warnings. Both the draft and publish jobs
independently lint final new notes; an error prevents publication. A periodic
schedule (`release-notes.yml`, every 2 hours) acts as a no-op when everything is
fresh and automatically catches up if a deploy-triggered run failed transiently.

The pipeline checks translation freshness without inference. Fresh catalogs
and no missing notes are a no-op. Only stale catalogs trigger translation. While
an open generated combined PR already reaches the newest planned release,
generation defers until its merge deploy, avoiding repeated AI work against an
unmerged catalog. An open generated PR that a newer planned release has outgrown
does not defer anything: the run treats it as the reuse source of a recovery,
seeds its notes and translations into a combined replacement through the newest
tag (or continues cleanly from `main` without deferring if the old PR cannot be
reused), and closes it once the replacement contains every notes file it added
(`scripts/release/supersede-release-notes.ts`). So the generated PR keeps moving
with main instead of one blocked head starving every later release (DITTO-2247:
#3834 sat on v3.35.3 for 42 hours behind 37 newer releases). The planner checks
`src/`, `desktop/`, `ios/`, `android/` and `extensions/`. Changes confined to
the notes archive or outside these directories do not churn the open PR. A branch older
than main's package version is already superseded and does not block a
replacement. This comparison uses the
package version, not the latest tag: tags normally advance ahead of package.json.
A fresh publish job recomputes the allowed targets, checks them against an immutable
plan artifact uploaded before the agent ran, copies only missing notes, formats
and validates every new entry, and updates only package.json's version line.
If a newer release appears during drafting, publication can proceed only for
the drafted version and its still-missing, unchanged tagged ranges. The PR and
package version remain bounded by the drafted version; the next run handles
newer releases. Changed or newly discovered earlier ranges, a missing drafted
tip, and an advancing recovery run still fail closed and require a fresh run.

After applying the notes, publication extracts their headings and descriptions
alongside the app strings. A generated extraction-only marker file lives under
ignored `.tmp/i18n/`; it is never bundled or committed. The app translates those
same strings when rendering What's New, with English fallback. Eight target
catalogs use batches of 16 and a global concurrency of 4. Library retries stay
inside each worker; the workflow does not repeat whole translation runs.
`router.heyditto.ai` avoids the API hostname's proxy timeout. The final freshness
check must pass before publication.

The solid-translate 2.1.0 CLI is pinned in `scripts/release/tools` with its own
Bun lock and AI provider packages. The app runtime stays on solid-translate 1.x
and Solid 1. Dependency lifecycle scripts stay disabled. The draft job explicitly runs only
the pinned OpenCode binary setup, which selects and verifies the matching
OS/CPU/libc executable. Run
`bun install --cwd scripts/release/tools --frozen-lockfile --ignore-scripts`
before testing the Faircopy wrapper locally. The app typecheck excludes this
isolated tool directory, so a normal app install does not need the OpenCode SDK.

The result is one `release-notes/vX.Y.Z` PR containing both the notes
and complete locale catalogs. The auto-merge controller
requests Ditto Review, waits for CI and a trusted approval on that exact head,
and squash-merges it to publish the entries and catch package.json up to the
newest release tag. Notes and translations ship in the same subsequent app
deployment; the feature deploy that cut the tag still precedes generation.
`chore(release)` makes no new tag, and the following freshness check terminates
the loop. Repository protections remain enforced; no one needs to approve the
wording of routine generated content.
Unmerged notes remain missing on main, so the next release includes them
again. Same-version reruns preserve a branch that still has an open PR and its
reviewer edits. A `release-notes/vX.Y.Z` branch that survives a closed PR no
longer blocks that version silently (DITTO-1348): the publisher replaces it
under an exact lease on the head it observed, and the old head stays reachable
from the closed PR. Older generated PRs are closed only after the new PR's tree
contains their own version's notes or every notes file they added; their
branches are retained.

## Automatic review and merge

`.github/workflows/release-notes-auto-merge.yml` only accepts same-repository
PRs authored by the release-notes App, targeting main with a generated notes
branch and title. It independently validates every changed file: only new,
schema-valid notes JSON, an advancing package.json version line, configured
locale JSON dictionaries and the translation lock are allowed. Every target
must contain exactly the source keys, with nonempty strings, and the lock's
source hashes must match. Translation-only updates are eligible even when no
notes are missing. Code, config, dependencies, unknown locales, deletions and
incomplete catalogs are ineligible.
It never checks out PR code. Other PRs and edits to existing notes require the
normal manual workflow.

The controller runs the shared PR title validator from trusted main on each
eligibility check, including immediately before merge. This avoids waiting for
a missing `validate` job when GitHub blocks `pull_request_target` at startup.
The controller requires a successful GitHub Actions `fast-gate`, preview
route/change/build checks, a published preview and Ditto Review on the current
head.
It verifies the check Apps as well as their names, requires the trusted
Ditto bot's APPROVE verdict for the same SHA, and blocks on unresolved review
threads, other pending/failed checks, legacy statuses or an unclean merge.
Skipped preview builds only count alongside a successful preview on that head.
Automatic full-app validation remains paused under DITTO-843; this does not
pretend those paused jobs have run.

The controller uses a bounded wait while review/CI settle, exiting immediately
on terminal states (failed checks, human unresolved threads, exhausted retries)
instead of holding the concurrency slot. Final Ditto comments, preview-account
comments, completed title/release workflows, and a 15-minute scheduled sweep
resume reconciliation on the default branch. If Ditto Review stops or cancels
without posting a verdict on the current head, the controller retries `@ditto review`
once. Read-only GitHub API calls retry transient 5xx/429/network errors with
exponential backoff. The controller does not
run as a pull_request_target check on the generated head: otherwise Entire
Gates waits for the controller while the controller waits for Entire, creating
a circular wait. It avoids relying on check_run events, which
GitHub can suppress for Actions-associated SHAs. The existing release-notes App
performs the final SHA-guarded merge so the normal production deploy is triggered.
If its credentials are absent, automation fails closed; it never falls back to
a GITHUB_TOKEN merge. A manual retry can run **Release Notes Auto-merge** with
the PR number. Both credentials already used by the publisher must stay set.

A generated branch that falls behind main is updated through GitHub's branch-update
API with an expected-head guard when GitHub reports `BEHIND` or Entire Gates fails.
An approved single-commit batch also gets one update if GitHub Actions
`fast-gate` fails. That job checks the whole tree, so a fix on main can unblock
an unrelated formatting or type error. The update adds a second commit and
requires fresh CI and review approval. A repeated fast-gate failure stays blocked.
If a generated PR conflicts, its package version has been superseded, a changed
translation fails deterministic quality checks, or Ditto Review
leaves unresolved bot-only review threads (or `CHANGES_REQUESTED` with bot-only threads),
the controller dispatches the combined generator on latest main. Translation
quality defects always block auto-merge (`scopeProblem`), while structural
scope (`recoveryScopeProblem`) still permits bounded regeneration and selective
cache reuse (where defective entries are dropped and re-translated). Human review threads
are never overridden or auto-resolved. It validates the
old PR identity, exact head and entire data scope again in both draft and publish
jobs. For auto-discovered supersession, if the older PR merges or moves during drafting,
publication continues cleanly from `main` instead of failing. Current notes and valid
main translations win. Pending notes seed the draft only when their tagged history
matches (checked locally via git ancestry) and no unresolved review thread flagged them;
Faircopy still checks every draft.
Cached translations are reused only for matching source hashes, context, and
deterministic quality checks (rejecting foreign-script bleed such as Cyrillic in
`zh-CN` or CJK in Latin locales, and enforcing placeholder parity). Verified
single-key suggestions from `ditto-code[bot]` that pass quality checks are applied
automatically; other review-flagged keys are excluded from cache reuse and freshly
re-translated. After `solid-translate` finishes, up to two targeted repair passes
re-translate any defective keys before publication, and the diff gate rejects any
remaining defect in changed keys.

Recovery updates the same version’s PR with a new tree built on main, retaining
the previous PR head as a parent, and resolves superseded `ditto-code[bot]`-only
threads from before the push so fresh Ditto Review on the new head is the gate. An ancestry check plus an exact Git lease
preserves history and rejects concurrent pushes. It never executes the old PR
tree. A newer release gets its own canonical combined PR; an obsolete or empty PR with
all its notes already on main is closed without provider calls. Branch history
is retained. Fresh CI and Ditto Review approval are required before any merge.
When several releases are pending, the newest recovers first; older PRs defer
until it merges, avoiding mutual deferral. Active recovery runs are deduplicated. Three completed attempts at the same
main revision stop automatic retries and leave the failed workflow visible;
cancelled runs can retry, and a new main revision gets a fresh retry budget.
Only the controller’s Actions token gains workflow-dispatch permission; all
repository writes still use the existing publisher App.

Only immutable file contents are cached while polling; heads and all live gates are
rechecked. The final merge rechecks both the PR head and main and uses GitHub's server-side SHA guard.
A push invalidates the earlier decision and requires current-head CI/review.
GitHub can carry an approval onto a base-merge commit; its older signed marker
never counts as review of the new head.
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
bun test ./scripts/release/auto-merge-release-notes.test.mjs ./scripts/release/generated-translations.test.mjs
bun run typecheck
bunx oxlint -c .oxlintrc.json scripts/release
actionlint .github/workflows/release-notes.yml
```
