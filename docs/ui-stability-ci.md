# UI stability merge contracts

The September 8 audit covered the sidebar, shared shell, and all 23 visible
Settings pages. The fixes landed in [#2623](https://github.com/ditto-assistant/ditto-app/pull/2623),
[#2626](https://github.com/ditto-assistant/ditto-app/pull/2626), and
[#2628](https://github.com/ditto-assistant/ditto-app/pull/2628).
Idle background refreshes caused scroll jumps, focus loss, discarded drafts,
and reordered threads. Initial page-load CLS checks did not exercise these paths.

## What must remain true

| Failure class                                                                               | Required behavior                                                                                                                                                                  | Detection                                                                                                                               |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| A query resource read registers an ancestor Suspense owner, then a reset detaches the shell | Always-mounted projections must not subscribe the root boundary to resource reads, even when the first read is successful                                                          | `useThreads.test.tsx`, `useUserAvatarSource.test.tsx`, `useAllServices.query-reset.test.tsx`; delayed-reset browser scenarios; mutation |
| Pending/refetch or a transient error replaces successful data with a skeleton/empty array   | Keep the same-scope settled content, editor, draft, focus, and scroll container mounted                                                                                            | Every affected Settings reset suite and browser scenario; pending and transient-error mutations                                         |
| Fresh objects replace list DOM identity                                                     | Reconcile by the authoritative stable ID while adopting changed fields, inserts, removals, and reorders                                                                            | Companies, Models, MCP, Storage and Passport identity tests; list-replacement mutation                                                  |
| A refetch hands a chat turn equal copies of its parts (structural sharing is off)           | Keep each feed card's display record while its part content is unchanged (`samePartContent`), so a send draft being edited keeps its focused field and a phone keyboard stays open | `MessagePartsRenderer.draftFocus.test.tsx`; reference-only identity control                                                             |
| Inference activity reranks visible threads on every refresh                                 | Keep existing relative order unless user intent changes it; remove missing IDs, append new IDs, honor pinning                                                                      | `agentFolders.test.ts`, `ThreadSidebarContent.test.tsx`; ordering mutation                                                              |
| Retention crosses account, graph, company, or endpoint scope                                | Clear old data/drafts immediately, reject late old responses, and adopt the exact new scope's cached or fetched value                                                              | UID/graph tests in endpoint, Admin, Companies, MCP, Storage, Connections and insight suites; scope and keyed-owner mutations            |
| A 401/403 retains revoked data, or a 5xx destroys an open editor                            | Clear on access denial; keep same-scope warm data on transient failure                                                                                                             | Insight, MCP, Storage, Connections reset suites; separate access-denial and transient-error mutations                                   |
| Retention ignores a successful empty/null result                                            | Empty success is authoritative; it is different from pending/undefined                                                                                                             | Insight, Storage, MCP, Companies and Apps tests; null-result mutation                                                                   |
| Retained display data permits a write before authority is settled                           | Disable the control and guard its handler until current authorization succeeds                                                                                                     | Admin tryout/publish, graph sharing and agent account tests; pending-authority mutation                                                 |
| An async response updates a cancelled or replaced operation                                 | Scope cancellation and in-flight state to the operation generation                                                                                                                 | Passport tests for late job A and unresolved A while job B polls; two mutations                                                         |
| Equivalent graph metadata restarts requests/loading                                         | Track semantic UID/graph identity, not incidental object replacement                                                                                                               | Passport export estimate test; metadata-refresh mutation                                                                                |
| Eager hidden tab/component creation owns reactive reads in the shell                        | Create tab contents lazily under the intended owner; preserve the shell on navigation and cold resets                                                                              | Settings/feature tests and desktop/mobile cold-tab browser scenarios                                                                    |
| Guard exists but does not protect the read                                                  | Require branch dominance for the same query; an unrelated guard, optional chaining, or `isLoading` alone is insufficient                                                           | AST lint fixtures for aliases, long accessors, wrong-query and wrong-branch guards                                                      |
| Keyed control flow uses an incidental query object or a zero-argument child                 | Key by durable scalar identity; use a parameterized keyed child so account-local state actually resets                                                                             | `no-unstable-keyed-show` and endpoint keyed-owner mutation                                                                              |

Source tests named without directories are under `src/hooks` or
`src/components/modals/Settings`; sidebar tests are under `src/components/threads`.
The full unit suite also retains the artifact, subject, insight history,
dialog and composer regressions from #2623.

## CI enforcement (temporarily paused)

As of DITTO-843, automatic app validation and its required merge gate are
paused for cost. The definitions below describe the retained workflows in
`.github/workflows/ci.yml.disabled`.
Run relevant checks locally until restoration; see [the canonical cost audit
and pause policy](https://github.com/ditto-assistant/backend/blob/main/docs/ci-cost-pause.md).

### Retained workflow behavior

- App-impacting changes always run validation; the CI optimizer cannot skip it.
- Jobs checkout the triggering PR head SHA, not a moving branch name.
- `app-required` fails if change detection fails or any required validation
  fails, is cancelled, is missing, or is skipped. Only a successful explicit
  no-app-change result can omit app tests.
- Browser stability runs in both development and production simulator modes.
  The development run uses a real Vite dev server with simulator aliases.
  Both exercise delayed pending/fetching and settled states, retained DOM
  identity, focus, drafts, and scroll—not only warm invalidation.
- CI entrypoints reject scenario/viewport filters and empty reports.
  Direct local harness commands remain filterable for diagnosis.
- `ui-stability-contracts` runs an unmodified test baseline, then reintroduces
  13 representative regressions in an isolated disposable source copy. Each
  must fail its named assertion. A syntax/import failure, timeout, missing
  test, changed source anchor, or surviving mutant fails the job.
- Development reports are written outside the watched project and copied after
  shutdown. Tailwind treats scanned report writes as content changes and can
  broadcast a full-page reload, so logging must not interfere with the test.
- Reports and mutation assertion evidence are uploaded on success and failure.
  The `app-required` status is intended to be required by the repository's
  main-branch rules; workflow YAML alone cannot enforce GitHub merge policy.

Run locally:

```sh
bun run lint
bun run test:lint-rules
bun test ./scripts/ci ./scripts/tests/ui-stability-mutation-utils.test.ts
bun scripts/tests/ui-stability-mutations.ts
SIMULATOR_BUILD_MODE=development bun run test:simulator-stability:ci
SIMULATOR_BUILD_MODE=production bun run test:simulator-stability:ci
bun run test:simulator-scroll:ci
```

## Adding or rewriting a surface

Add a real delayed reset test before relying on retention. Establish successful
content first, focus an input and set a draft, then prove both pending and settled
states occurred. Assert original node identity and all observed scroll positions,
not merely the final restored position. Exercise fresh/reordered payloads,
authoritative empty results, transient errors, access denial, and relevant scope
changes. Add cancellation/liveness checks for async operations.

When a refactor changes a mutation anchor, update the mutant and its named
detector together; do not turn a missing anchor into a skip. A pending guard
can prevent a cold read and still register an ancestor on the initial successful
read, so lint alone does not prove the shell survives the next reset.

These checks enforce the observed contracts; they are not a proof against every
future UI bug. Static lint cannot infer all cross-component ownership, async
interleavings, layout effects, or custom wrappers. Keep browser regressions and
manual idle QA for new interactions, and extend the contracts when a new failure
mechanism is found. Solid 2 migration parity remains tracked separately in
[#2624](https://github.com/ditto-assistant/ditto-app/issues/2624).
