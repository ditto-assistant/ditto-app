---
name: solid-ui-stability
description: Diagnose Ditto focus loss, duplicate refocus, scroll jumps, shell remounts, cold-load fallback flashes, and refetches that replace editing controls. Use for behavior and identity regressions, not cosmetic CSS or backend-only issues.
---

# Solid UI Stability

## Establish the contract

Record the surface, trigger, focused element, scroll container, and invariant.
Distinguish loading/conditional remount, stale focus callback, row identity,
and changing geometry before fixing. Read
[query.md](../solidjs-patterns/rules/query.md),
[components.md](../solidjs-patterns/rules/components.md), and
[ditto.md](../solidjs-patterns/rules/ditto.md). For ChatFeed-adjacent work, also
read [chatfeed-scroll-stability](../chatfeed-scroll-stability/SKILL.md).

## Audit with evidence

- Reproduce on a cold direct load and a surface transition; inspect request
  order, query keys, focus calls, element identity, and scroll offsets.
- Use `src/lib/devMainContentGuard.ts` and/or a browser MutationObserver:
  removing `#main-content` without a route change is a blocker. A removal is
  evidence, not proof of loading: inspect `Show`/gate branches and keys too.
- Find hidden `.data` accessors, disabled queries, ref/observer cleanup,
  autofocus handoffs, stale timers/RAFs, and refetch-created row instances.
- Compare prefetch keys with live hook keys. Share key factories; prefetch
  independent code/data together instead of serial `enabled` waterfalls.

## Fix the lifetime, not the symptom

- Missing data is normal: `queryData(q)` from `@/lib/queryData`, plus explicit
  error/empty/pending UI. Data is required: raw `.data` under local `Loading`
  and `Errored`. Boundaries belong at route/panel level, not around all chrome.
- `Loading` retains stale content on updates. Do not add refetch branches that
  replace controls or scroll containers. It cannot save a shell removed by a
  separate gate; retain a gate's known answer only within the same uid/access
  scope and clear it on identity/access changes.
- Safe no-data guards: `isPending`, `isSuccess`, `status`. Query v6 rc.5
  `isFetching` and `isLoading` can suspend disabled/empty queries; do not treat
  either as a universal status-only read. Keep query properties lazy.
- `.data` proxies retain identity across refetches AND key changes. Compare
  scope/key or snapshot content, not proxy references. Snapshot previous data.
- Use `For keyed={row => row.id}` for fetched rows; item and index are both
  accessors. Default `For` keys by reference; `keyed={false}` keys slots.
  Preserve edited local fields; reconcile drafts with `reconcile(next, "id")`,
  not Solid 1 options/path setters. Adopt authoritative empty results.
- Ref callbacks are unowned. Capture refs, set up observers/listeners in
  `onSettled` with a block body and returned cleanup, or use owned factories.
- Split effects into pure compute and untracked apply; return cleanup from
  apply. Compute runs immediately: declare its dependencies first. Avoid
  signal write-back in `createRenderEffect`'s first, owned apply.
- Writes are deferred. Carry new local values into focus/scroll math instead
  of reading a just-written signal. Use `flush()` only at intentional
  imperative boundaries/tests; use `optimisticMutate` for cache optimism.
- Token-guard callbacks; unregister idempotently. Cancel RAFs/timers and never
  refocus detached, hidden, disabled, or modal-owned controls. Respect prevented
  Kobalte close-autofocus events (see `patches/README.md`).
- Keep global `refetchOnWindowFocus: false` unless a query has a product reason
  to opt in; validate that opt-in updates do not steal focus or reset controls.

## Prevention and validation

Keep independent fixes reviewable; put behavior fixes before broad tooling.
For a broad audit, partition by query/boundary, focus lifecycle, and
scroll/control identity, with exclusive edit ownership and concrete evidence.
Use parallel agents or PR stacks only when that workflow is requested.

- Add a regression for initial pending, settled, refetch/reset, authoritative
  empty, and identity/access changes as relevant. Assert node identity, focus,
  scroll, and zero shell removals, not merely final text.
- Extend simulator mocks for every new endpoint. Never count backend fallthrough
  or retries as valid simulator evidence.
- Keep query lint conservative: result destructuring, unsafe optional reads,
  hidden accessors, and stale prefetch keys. Accept the local-boundary and
  `queryData` contracts; reject `isLoading`-first guard chains.
- Run focused tests, `bun run typecheck`, `bun run lint`; run
  `bun run test:lint-rules` when changing detectors.
- Shell/focus/scroll: `bun run test:simulator-stability:ci`. ChatFeed or shared
  boundary changes: `bun run test:simulator-scroll:ci`. If the port is occupied,
  set `SIMULATOR_PORT=<open-port>`; report environmental failures distinctly.
- Automatic validation is paused (AGENTS.md); run these locally and preserve
  retained harness workflows. Do not claim CI ran. Report unrelated warnings
  without expanding the diff. Use the requested PR workflow and include the
  invariant and exact validation scope/results.
