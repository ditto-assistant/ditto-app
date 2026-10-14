# Temporary CI spending pause

Tracked in [DITTO-843](https://omniaura-team.atlassian.net/browse/DITTO-843), under
[DITTO-510](https://omniaura-team.atlassian.net/browse/DITTO-510). Peyton requested
an immediate reversible reduction after the October 14 Depot alert reported an
upcoming invoice of $917.10. Expensive validation is paused rather than moved to
nightly. Ditto Review remains the PR feedback loop.

## October usage evidence

Enumerated 7,935 Depot runs created from October 1 through October 14, 2026
(listing started at approximately 21:44 UTC / 5:44 p.m. Toronto). Inspected all
run statuses and fetched all 9,795 workflows containing started attempts. The
table covers 38,850 attempts with both start and finish timestamps, including
cancelled attempts and retries. Skipped jobs and unfinished attempts are excluded.

Elapsed time is measured. Compute below is an **estimate**, using runner CPU
configuration from the earliest and latest job in each of 182 repo/job groups.
When those samples differ, the range applies each sampled size to the whole
group. Intermediate size changes can escape this sampling; these are not an
invoice reconciliation or a guaranteed future saving. Container builds, Sandbox,
remote cache, discounts and other Depot products are not included.

| Repository    | Completed attempts | Elapsed minutes | Estimated vCPU-minutes |
| ------------- | -----------------: | --------------: | ---------------------: |
| ditto-app     |             23,654 |          32,359 |        118,962–142,963 |
| backend       |             10,563 |          18,672 |        133,233–133,233 |
| ditto-subnet  |              3,091 |           2,650 |          10,581–10,581 |
| landing-astro |                829 |             873 |            1,747–1,747 |
| console       |                691 |             163 |            1,426–1,426 |
| ditto-cli     |                 22 |              34 |                  67–67 |

Backend and ditto-app together account for about 95% of estimated compute.
Their `ci.yml` workflows plus backend `nightly.yml` account for approximately
79–81% of the estimated compute in this snapshot. Pausing these definitions
targets that historical usage; the accrued $917.10 is not erased. Preview,
deployment, migration-numbering and explicit local Depot preflights can still
consume compute. Subnet's last started workflow in this snapshot was October 9;
its later Depot run records contain no started jobs after the validation move
back to GitHub-hosted runners.
Landing, console and CLI are small contributors and are outside this cutback.

## Large job candidates

| Repository / job                                                | Attempts | Median seconds | Elapsed minutes | Estimated vCPU-minutes |
| --------------------------------------------------------------- | -------: | -------------: | --------------: | ---------------------: |
| backend / ci.yml:test                                           |    1,263 |            368 |           8,403 |          67,223–67,223 |
| ditto-app / ci.yml:android-native                               |      492 |            228 |           1,834 |          14,668–29,337 |
| backend / ci.yml:golangci_lint                                  |      913 |            236 |           3,580 |          28,644–28,644 |
| ditto-app / ci.yml:test                                         |    1,295 |            288 |           5,999 |          23,997–23,997 |
| ditto-app / ci.yml:simulator-stability:matrix-0                 |    1,297 |            150 |           5,788 |          23,153–23,153 |
| ditto-app / firebase-hosting-pull-request.yml:build_and_preview |    1,606 |             51 |           4,666 |           9,333–18,666 |
| ditto-app / ci.yml:simulator-scroll                             |    1,306 |            194 |           4,103 |          16,410–16,410 |
| backend / production-deploy.yml:deploy                          |       64 |            587 |             652 |          10,430–10,430 |
| ditto-app / ci.yml:friend-search-layout                         |    1,289 |            115 |           2,427 |            9,709–9,709 |
| ditto-app / ci.yml:simulator-ios-keyboard                       |      394 |            371 |           2,262 |            9,049–9,049 |

Inspected `depot ci logs` for backend test `6q7pk0xq13`, golangci-lint
`69xfd17f9v`, app test `rk76ws9v3h` and scroll `plc85958xs`. The backend
test outlier spent 26m03s overall: its Go test timer was 461.54s, and a late
cache archive ran out of disk, spending another roughly 7m40s before warning.
The lint log downloaded many Go dependencies and ended with zero issues. The
scroll report passed 174/174 checks with 37 skips; its nine-minute outlier
includes build/browser overhead. Those checks still have diagnostic value and
remain available locally. App test also runs script/CI contract checks after
Vitest. This pause is a cost decision, not a finding that the tests are useless.

API method/field reference: [Depot CI API](https://depot.dev/docs/api/ci/reference).
Read-only collection used the authenticated `omniaura` organization
`4q2czr6whg`: paginated `ListRuns` with all five statuses, `GetRunStatus`,
`GetWorkflow`, and sampled `GetJob.runsOn`. Logs used the installed Depot CLI.
No credentials or raw logs are committed.

## Paused definitions

- `.depot/workflows/ci.yml.disabled`
- `.github/workflows/ci.yml.disabled`

The complete app validation workflow is paused, including scroll/stability,
iOS keyboard, Android, Vitest, layout, mutation contracts, lint, knip,
typecheck, capability checks, Faircopy and the `app-required` aggregate. Its
GitHub dispatch-only mirror is archived too. This keeps the aggregate and all
its dependencies together rather than leaving a gate waiting for absent jobs.
Preview deployment, release, preview cleanup and native-mobile's existing
dispatch-only regressions stay available. There is no app nightly validation
schedule in the current CI definition. Scheduled cleanup and capability sync
are operational maintenance and remain active.

## Agent-local validation

Use the pinned Bun/Node versions, install with `bun install --frozen-lockfile`,
then select checks for the affected surface:

```sh
bun run lint
bun run lint:copy
bun run typecheck
bun run test -- path/to/affected.test.ts
bun test ./scripts/ci ./scripts/tests/ui-stability-mutation-utils.test.ts
```

Browser runners remain opt-in for scroll, focus, keyboard or layout changes:
`bun run test:simulator-scroll:ci`, `bun run test:simulator-stability:ci`,
`bun run test:simulator-ios-keyboard:ci`, and
`bun run test:friend-search-layout:ci`. Native Android remains available through
`bash scripts/tests/run-native-android-ci.sh` with its documented SDK/emulator
prerequisites. They use local compute; do not replace paused CI with routine
`depot ci run` calls. Record local commands/results and manual QA in the PR.

The existing `.codex/hooks.json` Stop hook already invokes Faircopy. It remains
available and is not replaced by a second agent hook. Workflow contract tests
read the retained `.disabled` definition when the active file is absent;
the aggregate evaluator and its tests are preserved for restoration.

## Merge policy and restoration

The authorized settings change removes only `Depot CI / app-required`
(integration ID `219785`) from repository ruleset `22523452`, scoped to
`refs/heads/main`. The before-state was one required-status rule with
`strict_required_status_checks_policy: false`, `do_not_enforce_on_create: false`
and no bypass actors. Classic main protection had no required-status rule.
No other protection or review setting needs changing. Settings are independent
of this PR; see DITTO-843 for the live read-back and timestamp.

To restore, rename both `.disabled` definitions back in a reviewed PR, run the
retained contract tests and the selected jobs, then add the exact status context
and integration ID above to the current ruleset. Restore the gate only after
the workflow emits it successfully. Inspect current rules first so restoration
does not overwrite newer settings. Definitions are preserved byte for byte.

## Optional Faircopy commit hook

`.githooks/pre-commit` runs `bun run lint:copy`. Nothing installs it automatically.
After dependencies are installed, a developer who wants this hook and has no
existing custom hook path can opt in for this clone:

```sh
git config --local --get core.hooksPath
git config --local core.hooksPath .githooks
```

If the first command prints a path, integrate with that existing hook instead
of replacing it. To undo this opt-in, `git config --local --unset core.hooksPath`.
The hook checks the working tree with the existing Faircopy command; it does
not format, stage or commit files. A partial commit still needs copy review
of the exact staged diff. Agents can run the command directly without a hook.
