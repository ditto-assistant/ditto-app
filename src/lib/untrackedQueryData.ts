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
 * What it cannot see, and what the caller owes: a change of QUERY KEY that
 * lands on a cache entry sharing the previous one's `dataUpdatedAt`. One
 * realtime event can write several entries in a single synchronous loop, so
 * two keys routinely share a timestamp. READ THE KEY'S OWN INPUTS (uid,
 * thread id, …) IN THE SAME TRACKED SCOPE as this call.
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
