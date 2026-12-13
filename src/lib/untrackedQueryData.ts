import { hashKey, type QueryKey, useQueryClient } from "@tanstack/solid-query"
import {
  type Accessor,
  createSignal,
  NotReadyError,
  onCleanup,
  untrack,
} from "solid-js"

/**
 * Reads reactive state from a query-cache listener, or any other callback
 * query-core runs synchronously inside its own state transitions. Returns
 * `undefined` while the value is still resolving.
 *
 * `untrack` is not an opt-out from Solid 2 async reads: reading a value that
 * is pending throws `NotReadyError`. Thrown from a cache listener, it escapes
 * `Query.#dispatch`, so the `Query.fetch` that emitted the event rejects
 * after marking the query `fetching` but before creating its retryer. The
 * query is left fetching with no promise, and solid-query's data projection,
 * finding a fetch with nothing to wait on, starts another one on every
 * recompute, each of which dispatches into the same throwing listener. That
 * loop is the DITTO-2802 space-switch stall: switching while the access list
 * refetched leaves every key derived from the active graph pending, and the
 * switch never lands (a synchronous loop that exhausts the renderer at
 * native speed; a wedge waiting on mocked latency under CPU throttling).
 */
export function untrackedSettled<T>(read: Accessor<T>): T | undefined {
  try {
    return untrack(read)
  } catch (error) {
    if (error instanceof NotReadyError) return undefined
    throw error
  }
}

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
    // A key that is still resolving names no entry yet. The consumer reads
    // the key in its own tracked scope and re-runs when it settles, so
    // skipping this event loses nothing.
    const key = untrackedSettled(queryKey)
    if (
      key === undefined ||
      event.query.queryKey[0] !== key[0] ||
      hashKey(event.query.queryKey) !== hashKey(key)
    )
      return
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

/**
 * Wraps a Solid Query result so `.data` reads synchronously from the
 * QueryClient cache instead of Solid Query's suspense-backed data projection.
 *
 * In solid-query v6, `.data` (and `queryData(query)`) yields a pending
 * projection during any background refetch, mount-time revalidation, or poll.
 * Under Solid 2, a `<Switch>`, `<Show>`, or `<Loading>` transition that reads
 * such a query (for example returning from Settings > Apps or revealing loaded
 * messages from `<ConversationSkeleton />`) stays frozen on the skeleton until
 * that unrelated connector or metadata fetch settles.
 *
 * Reading the cache keyed by `queryKey()` with `dataUpdatedAt` and
 * `useQueryCacheRevision` preserves reactive updates (including same-ms
 * writes, key switches, and cache removals) while never throwing
 * `NotReadyError` or blocking chats when a connector is slow, pending,
 * polling, or errored.
 */
export function withCachedQueryData<
  TData,
  TQuery extends {
    readonly data: TData | undefined
    readonly dataUpdatedAt: number
    readonly isPlaceholderData: boolean
    readonly isPending: boolean
    readonly fetchStatus: string
  },
>(
  query: TQuery,
  queryKey: Accessor<QueryKey>,
  options?: {
    placeholderData?: Accessor<TData | undefined>
  }
): TQuery {
  const queryClient = useQueryClient()
  // Store the latest resolved key in a plain variable so QueryCache listeners
  // (which can fire synchronously inside Solid 2 effect callbacks) never invoke
  // reactive prop getters without an ambient owner. `revision()` is private to
  // this Proxy and is only tracked after `lastKey` has been populated below.
  let lastKey: QueryKey | undefined
  const revision = useQueryCacheRevision(() => lastKey ?? [])
  return new Proxy(query, {
    get(target, property, receiver) {
      if (property === "data") {
        const key = queryKey()
        lastKey = key
        void target.dataUpdatedAt
        void revision()
        const entry = queryClient
          .getQueryCache()
          .find({ queryKey: key, exact: true })
        if (entry) {
          if (entry.state.data !== undefined) return entry.state.data as TData
          if (target.isPlaceholderData && options?.placeholderData) {
            return options.placeholderData()
          }
          return undefined
        }
        if (target.isPlaceholderData && options?.placeholderData) {
          return options.placeholderData()
        }
        return !target.isPending && target.fetchStatus !== "fetching"
          ? untrackedSettled(() => target.data)
          : undefined
      }
      return Reflect.get(target, property, receiver)
    },
  })
}
