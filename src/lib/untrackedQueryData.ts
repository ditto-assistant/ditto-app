import { hashKey, type QueryKey, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createSignal, onCleanup, untrack } from "solid-js"

/**
 * A Solid Query result's data, read from a tracked scope WITHOUT registering
 * the enclosing `<Suspense>` boundary.
 *
 * Solid Query serves `query.data` through a resource. A `.data` read made
 * while the resource has not settled yet — the component's initial render,
 * before the first load resolves a microtask later, or any time data is
 * undefined — installs a computed on the boundary that stays alive until the
 * memo or render effect that made the read re-runs. Meanwhile solid-query
 * calls `refetch()` on that resource on EVERY observer emission (a background
 * poll, a realtime `setQueryData`, an `invalidateQueries`), and each one flips
 * the boundary to its fallback and back inside one task. Nothing is disposed
 * and nothing paints, but the DOM nodes were detached: a scroller's
 * `scrollTop` is 0 and the focused textarea is blurred. Measured on the
 * connected-chat surface: the transcript scroller went 1390 → 0 and
 * `document.activeElement` went to `<body>` on a refetch of the very query
 * that rendered it, with no component cleanup and no scroll event — and only
 * while the rendering memo had not re-run since mount, which is why the report
 * said "sometimes".
 *
 * What this tracks instead of `.data`: `dataUpdatedAt` (every write stamps
 * it), `status` (pending → success, success → error) and `fetchStatus` (a
 * fetch settling always toggles it, so a fetch that lands in the same
 * millisecond as a manual write still recomputes).
 *
 * What it cannot see, and what the caller owes:
 * - A change of QUERY KEY that lands on a cache entry with the same
 *   `dataUpdatedAt` as the previous one. One realtime event writes several
 *   sessions' caches in one synchronous loop, so two threads routinely share a
 *   timestamp; a memo that only tracked the helper kept showing thread A's
 *   rows after switching to B. READ THE KEY (session id, uid) IN THE SAME
 *   TRACKED SCOPE.
 * - Two manual `setQueryData` writes to ONE entry in the same millisecond
 *   (an optimistic row and its reconciled replacement on a fast round trip,
 *   or any two writes under a coarse clock). For a hot, write-heavy entry pair
 *   this with `useQueryCacheRevision` below, which is event-driven and exact.
 *
 * Guard with `isPending`/`isSuccess` at the call site as before; this only
 * replaces the read itself.
 */
export function untrackedQueryData<T>(query: {
  readonly data: T | undefined
  readonly dataUpdatedAt: number
  readonly status: string
  readonly fetchStatus: string
}): T | undefined {
  void query.dataUpdatedAt
  const status = query.status
  void query.fetchStatus
  if (status === "pending" || (status === "error" && !query.dataUpdatedAt))
    return undefined
  return untrack(() => query.data)
}

/**
 * A signal that advances on every cache event for one query key — each write,
 * fetch transition, addition or removal — with no timestamp involved. Read it
 * in the same tracked scope as `untrackedQueryData` and the consumer
 * recomputes exactly when the cache entry changes, including two writes in
 * the same millisecond. The key accessor is read untracked here; track it
 * yourself where you read the data, as the contract above requires.
 */
export function useQueryCacheRevision(
  queryKey: Accessor<QueryKey>
): Accessor<number> {
  const client = useQueryClient()
  const [revision, setRevision] = createSignal(0, {
    // Bumped from query-cache events, which query-core can emit while a
    // query compute builds its cache entry, i.e. inside an owned scope.
    ownedWrite: true,
  })
  let pending: ReturnType<typeof setTimeout> | undefined
  const unsubscribe = client.getQueryCache().subscribe((event) => {
    if (
      event.type !== "updated" &&
      event.type !== "added" &&
      event.type !== "removed"
    ) {
      return
    }
    if (hashKey(event.query.queryKey) !== hashKey(untrack(queryKey))) return
    // NOT synchronously. The cache event fires before solid-query's own
    // subscriber has adopted the new result: that happens in a microtask
    // (`refetch()` on the resource) and lands in the result store one more
    // microtask later. A bump here would re-run the consumer against the
    // OLD data and leave nothing to re-run it afterwards. A macrotask is
    // after that whole chain, whatever its exact length.
    if (pending !== undefined) return
    pending = setTimeout(() => {
      pending = undefined
      setRevision((n) => n + 1)
    }, 0)
  })
  onCleanup(() => {
    unsubscribe()
    if (pending !== undefined) clearTimeout(pending)
  })
  return revision
}
