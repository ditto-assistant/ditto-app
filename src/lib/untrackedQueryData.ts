import { untrack } from "solid-js"

/**
 * A Solid Query result's data, read from a tracked scope WITHOUT registering
 * the enclosing `<Suspense>` boundary.
 *
 * Solid Query serves `query.data` through a resource. A `.data` read made
 * while that resource has not settled — the component's initial render, before
 * the first load resolves a microtask later, or any time data is undefined —
 * installs a computed on the boundary that stays alive until the memo or
 * render effect which made the read re-runs. Meanwhile solid-query calls
 * `refetch()` on that resource on EVERY observer emission (a background poll,
 * a realtime `setQueryData`, an `invalidateQueries`), and each one flips the
 * boundary to its fallback and back inside one task. Nothing is disposed and
 * nothing paints, but the DOM nodes were detached: a scroller's `scrollTop` is
 * 0 and the focused textarea is blurred. For the composer that boundary is the
 * app-root `AppSkeleton`, so the blast radius is the whole shell.
 *
 * `status` is also not a witness that `data` is present: they are separate
 * properties of the result store, so a guard on one cannot prove the other.
 * Callers still guard with `isPending`/`isSuccess` as before — this replaces
 * only the read itself — and should optional-chain the result.
 *
 * What this tracks instead of `.data`: `dataUpdatedAt` (every write stamps
 * it), `status` (pending → success, success → error) and `fetchStatus` (a
 * fetch settling always toggles it, so a fetch landing in the same
 * millisecond as a manual write still recomputes).
 *
 * What it cannot see, and what the caller owes:
 *
 * - A change of QUERY KEY that lands on a cache entry sharing the previous
 *   one's `dataUpdatedAt`. One realtime event can write several entries in a
 *   single synchronous loop, so two keys routinely share a timestamp. READ THE
 *   KEY'S OWN INPUTS (uid, thread id, …) IN THE SAME TRACKED SCOPE as this
 *   call.
 * - Two writes to ONE entry inside the same millisecond — an optimistic row
 *   and its reconciled replacement on a fast round trip, or any two writes
 *   under a coarse clock. `dataUpdatedAt` is `Date.now()` at write time, so
 *   both collide on it and the second is invisible here. A hot, write-heavy
 *   entry needs an event-driven trigger rather than a timestamp;
 *   `useQueryCacheRevision` (ditto-app#2728, on `v2`) is that companion and is
 *   deliberately not duplicated here while no caller on this branch needs it.
 *   Port it with its tests rather than reinventing it.
 */
export function untrackedQueryData<T>(query: {
  readonly data: T | undefined
  readonly dataUpdatedAt: number
  readonly status: string
  readonly fetchStatus: string
}): T | undefined {
  void query.dataUpdatedAt
  void query.status
  void query.fetchStatus
  return untrack(() => query.data)
}
