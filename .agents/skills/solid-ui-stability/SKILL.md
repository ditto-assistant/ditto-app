---
name: solid-ui-stability
description: Use when Ditto app UI feels unstable from focus loss, double refocus, scroll jumps, app-shell remounts, Suspense fallback flashes, Solid Query idle-pending reads, or broad stability audits that need parallel auditors plus atomic Graphite PR stacks. Don't use for isolated cosmetic CSS tweaks, backend-only incidents, or simple one-file SolidJS fixes that do not affect focus, scroll, or mounted surface identity.
---

# Solid UI Stability

Use this workflow for product-visible instability in the Ditto app frontend: chat input focus loss, duplicate refocus, Settings scroll jumps, component remounts, app-wide skeleton flashes, and query refetches that replace active controls. Treat these as stability regressions, not polish bugs.

## Procedure

### 1. Define The Instability Contract

1. Capture the user-facing failure in concrete terms: active surface, focused element, scroll container, triggering action, and expected invariant.
2. Classify the likely regression class before editing:
   - **Suspense/remount:** `#main-content` disappears, app skeleton flashes, focus and scroll are both lost.
   - **Focus lifecycle:** stale callback, autofocus race, window-focus refocus, modal close handoff, detached element refocus.
   - **Scroll identity:** list rows remount, background refetch changes row identity, image or streaming geometry shifts.
   - **Control identity:** active inputs or toggles are replaced while a user is editing because refetched arrays are fully recreated.
3. Read `../solidjs-patterns/SKILL.md` for SolidJS/Solid Query rules. For query-related work, also read `../solidjs-patterns/rules/data-guard-suspense.md` and `../solidjs-patterns/rules/data-no-destructure-query.md`.
4. If ChatFeed, streaming, sidebar, files, tasks, image attachments, or conversation history are involved, read `../chatfeed-scroll-stability/SKILL.md` before touching code.

### 2. Audit Before Fixing

1. Inspect live evidence or simulator evidence first. Do not start from code speculation when logs, request paths, screenshots, or reproducible UI steps are available.
2. Install a browser-side `MutationObserver` during repro to detect `#main-content` removal. Treat any removal without a route change as a blocker.
3. Track `document.activeElement`, focus call counts, scroll offsets, and stable element identity around the suspected trigger.
4. Search for Solid Query `.data` reads in render-tracked scopes and hidden derived accessors in hooks. An accessor that returns `query.data ?? EMPTY` can suspend wherever the consumer calls it.
5. Search for focus side effects that are not token-guarded or cleaned up: `setTimeout`, `requestAnimationFrame`, modal open/close autofocus handlers, window focus handlers, and callback registries.
6. Search for list or form state that replaces arrays from refetches while a user may be editing. Prefer `createStore` plus `reconcile({ key, merge: true })` when row identity must survive background updates.

### 3. Fan Out Auditors

1. Use `../parallel/SKILL.md` when there are at least three independent surfaces or theories to inspect.
2. Assign auditors by regression class, not by arbitrary directories:
   - Solid Query/Suspense auditor: pending guards, derived accessors, query keys, app-shell boundary blast radius.
   - Focus lifecycle auditor: chat input, compose modal, callback registration, modal focus handoff, window focus.
   - Scroll/control identity auditor: Settings/Admin, ChatFeed, feature flags, row keys, store reconciliation.
3. Give each auditor exclusive read or edit ownership and a required report shape: repro evidence, files inspected, concrete fix candidates, and test gaps.
4. Synthesize findings into an atomic stack plan before implementation. Do not let auditors produce one broad mixed PR.

### 4. Implement Atomic Fix Branches

1. Put each independent behavior fix in its own Graphite branch:
   - One branch for a Settings/Admin query guard.
   - One branch for feature flag row identity.
   - One branch for composer callback lifecycle.
   - One branch for compose modal focus handoff.
   - One branch for shared hook accessor hardening.
2. Keep product fixes below prevention/tooling branches so reviewers can land urgent behavior fixes before broader guardrails if needed.
3. Guard Solid Query reads with `isPending` or `isLoading || isPending` before touching `.data` during render tracking. `isLoading` alone is not enough with persisted query caches.
4. Keep query result properties on the query object. Do not destructure query results.
5. Token-guard callback registration and make unregister functions idempotent.
6. Cancel timers and animation frames on cleanup. Prevent detached, disabled, hidden, or modal-owned elements from stealing focus.
7. Preserve user-edited row state across refetches. Update local state after successful saves so background data and local controls converge.

### 5. Add Prevention At The Stack Tip

1. Add harness coverage only after the behavior fixes are below it in the stack.
2. For shell remount, focus, or scroll bugs, add a simulator harness that checks:
   - `#main-content` is not removed.
   - Active input remains focused when focus is an invariant.
   - Scroll offsets remain stable through refetches and surface transitions.
   - The harness can drive the exact surface through simulator controls instead of relying on manual clicks only.
3. Extend simulator mocks when new harness paths touch API endpoints. Missing mocks make browser evidence unreliable.
4. Add custom lint rules for bug classes that are statically detectable, especially:
   - Solid Query result destructuring.
   - Unguarded `.data` reads in `createMemo`, derived accessors, and short render-derived functions.
5. Keep lint rules conservative. Prefer blocking the repeated high-confidence pattern over banning every possible variant.

### 6. Validate And Submit The Stack

1. Run focused unit tests for the files touched by each branch.
2. Run `bun run typecheck`.
3. Run `bun run lint`.
4. Run lint-rule tests when the stack adds custom rules: `bun run test:lint-rules`.
5. Run the stability simulator harness when shell/focus/scroll invariants are involved: `bun run test:simulator-stability:ci`.
6. Run the ChatFeed scroll harness when ChatFeed-adjacent behavior or shared shell Suspense behavior may affect scroll: `bun run test:simulator-scroll:ci`. If port `3001` is occupied, rerun with `SIMULATOR_PORT=<open-port>`.
7. Use `../graphite/SKILL.md` for branch creation, tracking, submission, and PR body updates.
8. Submit draft PRs unless the user explicitly asks for ready PRs. Include the invariant and validation commands in each PR body.

## Error Handling

- If the simulator CI script fails because the default preview port is occupied, rerun with `SIMULATOR_PORT=<open-port>` and report the original failure as environmental.
- If `bun run lint` reports unrelated pre-existing warnings but exits successfully, report the warnings without widening the diff.
- If a new lint rule reports too many existing violations, either harden the obvious high-risk call sites in the prevention branch or narrow the rule until it catches the repeated class without forcing unrelated refactors.
- If a focused fix requires touching ChatFeed scroll internals, stop and apply `../chatfeed-scroll-stability/SKILL.md` before editing.
