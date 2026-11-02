# Blocking Patterns & Fixes

## Async reads: local Loading, not manual refetch hiding

Solid 2 uses async memos, not resource tuples/options. Capture inputs before
await; reads after await do not establish reactive dependencies.

```tsx
import { createMemo, Errored, Loading } from "solid-js"

export function Profile(props: {
  id: string
  load: (id: string) => Promise<string>
}) {
  const name = createMemo(() => props.load(props.id))
  return (
    <Errored fallback={() => <p>Could not load profile</p>}>
      <Loading fallback={<p>Loading profile…</p>}>
        <p>{name()}</p>
      </Loading>
    </Errored>
  )
}
```

`Loading` owns the initial fallback and retains stale content on updates.
Do not hide settled content behind a new loading branch. No boundary above an
unready read can blank the render root. Keep independent panels under their
own boundaries; keep chrome/composer outside unrelated loading regions.

## Query v6 optional reads and disabled queries

- Shared cached/paginated data still belongs in Query, not a per-consumer memo.
  Lift genuinely shared non-query async state to a provider; duplicate hook
  instances can otherwise launch duplicate fetches.
- Optional/missing data: `queryData(q)` from `@/lib/queryData`; expose explicit
  error UI. Required data: raw `.data` under local `Loading` + `Errored`.
- A disabled query with no cache can suspend forever on `.data`; `??` and
  optional chaining run too late. Guard by `isPending`/`isSuccess`/`status`.
- **`isFetching` and `isLoading` can also suspend** in rc.5 on disabled/empty
  queries. Reserve them for enabled queries or under a boundary; do not use
  `isLoading` as the first operand of a no-data guard.
- `initialData` populates shared cache; placeholders do not. Supply defaults
  only when semantically valid. The hook's error fallback is not initial data.
- Query data proxies have stable identity even across key changes. Compare
  scope/key or snapshot content; snapshot retained previous data.
- Cache optimism needs write → `flush()` → mutate. Use `optimisticMutate` from
  `@/lib/optimisticMutate`, not onMutate rollback context. `mutate` is a promise;
  await invalidation when success includes refreshed data.

## Service worker competing with auth

A historical 20s auth delay came from competing IndexedDB work. Measure auth
and worker timing before changing it; idle/deferred worker registration can
help cold load, but preserve the hosted update/draft durability contract in
AGENTS.md. Do not force activation/reload to improve a paint metric.

## Cache keys and waterfalls

Keep every fetch input in a reactive key, including uid/graph/filter. Stable
IDs help only if they fully identify the result: if text changes the response,
include that input/version or deliberately invalidate. Do not omit mutable
inputs merely to force cache hits. Copy arrays before sorting keys.

Start independent code/data together; retain enabled dependencies only when
required for correctness. Compare live hook keys with prefetch keys. A slow
child mount should not serialize requests that could already have started.

## Global listeners and deferred writes

Prefer `@/lib/hotkeys`. For a bespoke listener, use a split effect with pure
compute, visibility/focus checks at event time, and returned cleanup:

```ts
import { createEffect, type Accessor } from "solid-js"

export function listenKeys(
  open: Accessor<boolean>,
  target: Accessor<HTMLElement | undefined>
) {
  createEffect(
    () => ({ visible: open(), element: target() }),
    ({ visible, element }) => {
      if (!visible || !element) return
      const handler = (event: KeyboardEvent) => {
        if (document.activeElement !== element || event.key !== "Escape") return
        event.preventDefault()
        element.blur()
      }
      window.addEventListener("keydown", handler)
      return () => window.removeEventListener("keydown", handler)
    }
  )
}
```

Compute runs immediately: declare dependencies first. Ref callbacks are
unowned; setup belongs in an owned factory or `onSettled` with returned cleanup.
After a setter, use the local value in imperative math; setters commit later.
Avoid unnecessary `flush()` loops or signal writes in compute/first render apply.
