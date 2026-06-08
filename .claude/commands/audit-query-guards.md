---
description: Audit + fix Solid Query correctness (Suspense guards + missing error states) via the audit-query-guards workflow
---

# Audit Query Guards

Run the committed [`audit-query-guards`](../workflows/audit-query-guards.js) multi-agent workflow, which audits
and fixes two classes of Solid Query correctness bugs across the app:

- **suspense-guard** — unguarded `query.data` reads (incl. hook-exposed derived accessors) that bubble to a
  high-level `<Suspense>` and blank the app while a query loads.
- **missing-error-state** — content surfaces that fetch + render but have no error branch, plus the
  error-masking `fallback` anti-pattern (a failed fetch shows an empty state instead of an error).

Both are documented in the "Solid Query" section of `AGENTS.md`.

**Input**: $ARGUMENTS

## What to do

1. Parse `$ARGUMENTS` (all optional) into the workflow `args`:
   - `--dry-run` → `dryRun: true` (report confirmed bugs, make **no** edits). Default is to apply fixes.
   - `--class=suspense-guard` / `--class=missing-error-state` (repeatable) → `classes: [...]`. Default: both.
   - any bare paths/globs (e.g. `src/components/modals/Settings src/hooks`) → `targets: [...]`. Default: the
     workflow's built-in file buckets covering the whole app.
2. Invoke the workflow:

   ```js
   Workflow({
     name: "audit-query-guards",
     args: {
       /* dryRun, classes, targets from above */
     },
   })
   ```

   This requires multi-agent orchestration (it spawns many subagents). If the session hasn't opted in, tell
   the user it will run a multi-agent workflow and roughly what that costs before proceeding.

3. When it completes, summarize the returned report: classes audited, sites evaluated, candidate vs confirmed
   bugs, and the files touched (or, for a dry run, the confirmed findings per file). If fixes were applied,
   remind the user to run `bun run lint` + `bun run typecheck` and review the diff.

## Examples

- `/audit-query-guards` — full sweep, applies fixes.
- `/audit-query-guards --dry-run` — full audit, report only.
- `/audit-query-guards --dry-run --class=missing-error-state src/components/agent-tasks` — just the
  error-state class, scoped to the agent-tasks surface, no edits.
