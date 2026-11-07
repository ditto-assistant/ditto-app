# Code Splitting & Lazy Loading

## Use Ditto's LazyShow

Reuse `LazyShow` from `@/lib/LazyShow` rather than copying a loader. It uses an
async memo, a local `Loading`, and an optional cache key. The module read stays
inside its local boundary, so a cold chunk does not block the app shell.

- Fallback skeletons must be synchronous and match the surface geometry.
- `Loading` keeps settled content visible during updates; do not reintroduce
  manual refetch hiding. Errors belong under a purposeful `Errored` boundary.
- Keep composer, focused chrome, and scroll containers outside unrelated slots.
- Cache keys must distinguish modules. Do not create unbounded per-instance keys.

For simple cases use `lazy` from `solid-js` plus a local `Loading`. Do not use
removed resource options to opt out of async tracking. See
[async.md](../solidjs-patterns/rules/async.md).

## Prefetch deliberately

Start likely code chunks and independent data in parallel on navigation intent
or idle time. If setup needs the DOM, use `onSettled(() => { ... })` with a block
body; cancel idle handles/timers in returned cleanup. Do not make every modal
part of the initial bundle to eliminate its first-open wait.

Query prefetch must use the live hook's exact key, uid/graph scope, and response
shape. Share key factories; a hand-built stale key warms dead entries. Dependent
queries should wait only on inputs they genuinely need, not arbitrary parent
mounting. Test cold direct URLs as well as warm in-app navigation.

## Measure the bundle and waterfall

```bash
bun run build
ls -lh dist/assets/*.js
```

Compare initial chunk transfer, parse/execute time, lazy chunk discovery, and
first useful paint under the same cache/device/network conditions. A smaller
main chunk is not a win if it creates a serial code → data waterfall.
Historical size/timing numbers in this skill are examples, not current budgets.

## Validate visible behavior

- Skeleton appears immediately with stable geometry on first load.
- Optional queries use `queryData(q)` and explicit missing/error UI; required
  reads have local `Loading`/`Errored` ownership. Disabled queries do not hang.
- No `isFetching`/`isLoading` reads on disabled empty Query v6 queries outside
  a boundary. Safe no-data guards are `isPending`/`isSuccess`/`status`.
- Refetch keeps settled controls, draft, focus, scroll, and row DOM identity.
- Navigating away disposes listeners/timers; returning does not duplicate them.
- New ChatFeed-adjacent fetches have simulator mocks and scroll harness coverage.
