# Solid Query Stability Follow-Up

## Context

This follow-up audit targeted the stability stack after the Settings/Admin scroll
and composer focus fixes. The new focus was Solid Query rendering contracts:
preventing app-shell Suspense remounts, avoiding pending-idle `.data` reads,
keeping controls stable during background refetch, and identifying request
waterfalls that make cold loads feel unstable.

Primary references:

- TanStack Solid Query useQuery return semantics:
  https://tanstack.com/query/latest/docs/framework/solid/reference/useQuery
- TanStack Solid Query request waterfalls:
  https://tanstack.com/query/v5/docs/framework/solid/guides/request-waterfalls
- TanStack Solid Query prefetching:
  https://tanstack.com/query/v5/docs/framework/solid/guides/prefetching
- TanStack Solid Query important defaults:
  https://tanstack.com/query/v5/docs/framework/solid/guides/important-defaults
- TanStack Solid Query background fetching indicators:
  https://tanstack.com/query/v5/docs/framework/solid/guides/background-fetching-indicators
- TanStack Solid Query disabling queries:
  https://tanstack.com/query/v5/docs/framework/solid/guides/disabling-queries

## Findings

1. Query result rendering should prefer explicit `<Switch>/<Match>` state
   branches: no data yet (`isPending`), hard error when no retained data can be
   shown, success/content (`isSuccess` or `status === "success"`) before
   reading `.data`, then empty. `isLoading` is only the active first-fetch
   subset of `isPending`, and `isFetching` should be an inline background
   refresh indicator, not a reason to replace active controls.

2. Solid Query results are reactive proxy stores. Shared hooks should not expose
   raw `.data`, and their loading contracts should not report "not loading" when
   the hidden data getter is still pending-idle. Prefer exposing pending-safe
   accessors plus a separate `isPending` / `hasData` contract. If a legacy
   `isLoading` / `loading` getter must cover no-data-yet behavior, implement it
   with `isPending` and document that it is not strictly first-fetch-in-flight.

3. Existing global query defaults are stability-friendly: nonzero stale/gc time,
   `refetchOnWindowFocus: false`, and persisted cache max age aligned to
   staleTime. Per-query focus refetch should stay opt-in and must keep retained
   data or an inner Suspense boundary.

4. Strategic prefetch must use the exact live query key. A drifted prefetch key
   warms a dead cache entry and leaves the visible surface cold.

5. Request waterfalls worth tracking separately remain: direct chat/thread
   hydration, `?graph=` resolution before graph-scoped queries, lazy chunks that
   own queries, and parent components that gate child query mounting.

## Changes Landed

- Updated `solid-ui-stability` and `solidjs-patterns` guidance to recommend
  `Switch` query state rendering, pending-safe accessors, background fetching
  indicators, placeholder/initial data tradeoffs, focus-refetch exceptions, and
  request-waterfall audits.
- Updated the local Solid Query lint rule so success-gated accessors are valid
  while `isLoading`-only guards remain invalid.
- Added shared memory-count query-key factories and fixed the auth prefetch path
  to match the live memory-count key.
- Aligned user prefetch staleTime with `useUser`.
- Made shared hook loading accessors pending-safe for region, prompt storage,
  TOS, memory count, insight history, OpenRouter models, and related UI checks.
- Gave agent workflow lists the same short stale window as agent job lists to
  reduce remount/refetch bursts while polling remains active.

## Deferred

The direct `/chat/:threadId` and `?graph=` hydration waterfalls should not be
patched as a drive-by. A good fix likely seeds route/thread/graph state before
the provider tree enables the main-thread/main-graph queries, or adds
route-level prefetch keyed from the parsed URL before child queries mount.
