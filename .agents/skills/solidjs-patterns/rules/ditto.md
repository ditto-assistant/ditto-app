# Ditto integration conventions

Ditto-local addition to upstream v3.0.1. Keep this file and its SKILL.md row
when syncing upstream. General Solid 2 semantics live in the other rules.

## Queries and boundary ownership

- Use `useDittoQuery` from `@/lib/useDittoQuery` for Ditto API reads; it
  handles auth, uid cache isolation, Zod validation, and API headers. Reactive
  inputs need function-form `queryKey` and `url`. Keep query properties lazy.
- Where missing data is normal, use `queryData` from `@/lib/queryData`:
  `queryData(query)?.name` or `queryData(query) ?? []`. It returns undefined
  on initial pending/error, retaining data on refetch errors. Expose explicit
  error UI too; returning undefined is not error reporting.
- Raw `.data` is intentional only when a local `Loading` owns the first load
  and `Errored` handles failures. Disabled, empty queries can suspend forever.
  Optional chaining and `??` do not stop suspension. `isPending`, `isSuccess`,
  `status`, `error`, and (with our solid-query patch) the `isFetching` family
  are safe status reads. They are still not no-data guards.
- A query's `enabled` (or other options) that depends on ANOTHER query's fetch
  state (`settled()`, `dataUpdatedAt`, `fetchStatus`, `untrackedQueryData`)
  must go through a `createMemo` boolean. Raw cross-query reads can refetch
  the source query forever (`src/lib/queryOptionsCrossRead.test.tsx`).
- Place boundaries at route/panel level. `FullApp.tsx` has an outer `Loading`;
  `ChatFeed.tsx` has local surface/message boundaries; `@/lib/LazyShow` owns
  lazy module loading. Keep composer, focused chrome, and scroll containers
  outside unrelated loading regions. `Loading` retains stale content during
  refetch: do not hide it behind new background-loading branches.
- `fallback` on `useDittoQuery` is an error/204 substitute, not initial data.
  Omit it where a failed fetch must differ from an authoritative empty result.
- `.data` object/array proxies (and nested items from `queryData`,
  `untrackedQueryData`, or `createProjection`) keep identity across refetch AND
  key changes. Never detect updates with `data === lastData`. Compare the query
  key/uid or `snapshot()` content, and **always detach with `snapshot()` (or
  `deep()` / `deepData()` when tracking inside an effect compute) before
  storing query-backed objects in any signal, selection, draft, or pagination
  state**. Note: in Solid 2, `deep(proxy)` tracks every reachable leaf AND
  returns a detached `snapshot`, **only when passed the proxy itself** — passing
  a plain wrapper like `deep({ ...proxy })` or `deep([proxy])` returns the
  wrapper untouched without tracking or unwrapping nested proxies, so unwrap
  with `snapshot(...)` too. Never feed a live query proxy back into the same
  query's options (`queryKey`/`enabled`/`queryFn`): `defaultedOptions`
  subscribes to `dataStore` leaves, wedging updates and then spinning infinitely
  in `settlePendingSource` ↔ `settleFamily` until browser OOM (the
  `ReceiptsSection` pagination crash, PR #4475). v6 does not expose
  `dataUpdatedAt` on the result. Explicit cache reads/subscriptions remain
  appropriate where cache semantics are required, not as a blanket workaround.
  Version signals bumped by query/mutation-cache subscriptions MUST use
  `{ ownedWrite: true }`: notifications can run inside owned computes. A normal
  signal write there can throw/retry forever (the simulator Chrome OOM cause).
  Keep this exception internal; derive normal UI state instead of write-back.
- Above-shell access gates must retain the last authoritative answer for the
  **same uid/access scope** during a reset, but clear on identity/access change.
  `Loading` cannot preserve a shell that a separate `Show` loading branch removes.

## Mutations

Use `useMutation`; `mutate(vars)` returns a promise. No async-suffixed mutate
method, per-call callbacks, or rollback context in `onError`.

For immediate shared-cache optimism, call `optimisticMutate(apply, run)` from
`@/lib/optimisticMutate` in an event/async handler: apply writes the cache and
returns a rollback closure; the helper flushes before starting the mutation
and rolls back on rejection. Cancel competing fetches before apply. Snapshot
proxy values; avoid whole-list rollback that overwrites another writer. Treat
post-commit invalidation failures separately from server rejections.

Return/await invalidation in config `onSuccess` when freshness is part of
success. Overlapping mutations entangle callbacks: keep per-row pending/error
and reconciliation in the outer handler around `await mutation.mutate(vars)`;
flush per-row pending before starting the action when it must paint immediately.

## Local adapters and dependencies

- Hotkeys: `@/lib/hotkeys`, the vendored Solid 2 adapter, same API as
  `@tanstack/solid-hotkeys`. Do not import the Solid 1 adapter directly.
- Focus traversal: `getAllTabbableIn` / `isElementVisible` from
  `@/lib/tabbable`; isolation: `ariaHideOutside` from `@/lib/ariaHideOutside`.
  Release isolation on cleanup; the adapter shares Kobalte's refcounts.
- Kobalte 2 has no root export. Use `@kobalte/core/dialog`,
  `@kobalte/core/dropdown-menu`, `@kobalte/core/polymorphic`, etc.
- Keep the patches documented in `patches/README.md`: lucide-solid's Solid 2
  imports/props, Kobalte close-autofocus cancellation, drag-drop renderer import.
  The old locked-scroll traversal patch is removed; do not resurrect it.
- Router `2.0.0-next.42`: config-based `createRouter` (see `FullApp.tsx`),
  native `<a>` links, not component-route declarations.
- Devtools/tooling: `@omniaura/solid-pulse` 1.x, `solid-grab` 2.x,
  `solid-translate` 2.x, and `@omniaura/scenario-sim`.

## Lifecycle and scroll gotchas

- Compute runs immediately at effect registration; declare everything it reads
  first. Apply is queued for `createEffect`. Use split compute/apply and return
  cleanup, not `onCleanup` inside apply. See effects in `ChatFeed.tsx`.
- `createRenderEffect` first apply runs synchronously in the creating owned
  scope: avoid signal write-back there (the same owned-write restriction can
  hit first render). Derive instead, or defer the necessary imperative write
  to an unowned callback; do not blanket-enable owned writes. Its later applies
  do not make the first one safe. Pre-paint DOM work is its intended use.
- Ref callbacks are unowned. Capture the element there; register listeners in
  `onSettled` (block body, returned cleanup) or an owned ref factory.
- Writes are deferred: scroll math must use the local value just calculated,
  not reread a signal after its setter. Prefer existing chat scroll helpers;
  see `../../chatfeed-scroll-stability/SKILL.md` for anchors, guards, and harnesses.
- Use `For keyed={row => row.id}` for fetched rows; in this mode both callback
  arguments are accessors. Default `For` has raw items/accessor indices;
  `keyed={false}` has accessor items/numeric indices and keys slots.

## Tests

Use `bun run test <path>` (Vitest + Solid 2 compiler), not bare `bun test` for
TSX. `src/test/renderWithRouter.tsx` exports **`TestRouter`**, not a render
function: pass `routes` and optional `url` to use memory history; omit `url`
for browser URL/back tests. See `@solidjs/testing-library` for `render`.

After signal/cache writes, use `flush()` for synchronous assertions or
`waitFor`/`findBy*` for async observers and DOM. For Vitest timing (imported as
`vi`, or aliased `vt`), advance fake timers/queued RAFs, then flush reactive
writes before asserting; restore real timers and dispose renders/clients.
`CustomScrollToBottom.test.tsx`'s `flushNextRaf` demonstrates RAF → `flush()`.
Keep tests for disabled/no-cache queries, stale-content retention, optimism
before settlement, cleanup, and stable row/focus/scroll identity.
