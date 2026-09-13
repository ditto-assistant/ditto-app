import { untrack } from "solid-js"

/**
 * A Solid Query result's data, read from a tracked scope WITHOUT registering
 * the enclosing `<Suspense>` boundary.
 *
 * Solid Query serves `query.data` through a resource. Reading it inside a memo
 * or JSX while the query is settled registers that scope with the nearest
 * boundary — and solid-query calls `refetch()` on the resource on EVERY
 * observer emission (a background poll, a realtime `setQueryData`, an
 * `invalidateQueries`), which leaves the resource pending for a microtask.
 * The boundary then swaps the live subtree for its fallback and back inside
 * one task. Nothing is disposed and nothing paints, but the DOM nodes were
 * detached: a scroller's `scrollTop` is 0 and the focused textarea is blurred.
 * Measured on the connected-chat surface: the transcript scroller went
 * 1390 → 0 and `document.activeElement` went to `<body>` on a refetch of the
 * very query that rendered it, with no component cleanup and no scroll event.
 *
 * Tracking `dataUpdatedAt` and `status` in place of `.data` keeps every
 * consumer recomputing when data actually changes, without the registration.
 * Guard with `isPending`/`isSuccess` at the call site as before; this only
 * replaces the read itself.
 */
export function untrackedQueryData<T>(query: {
  readonly data: T | undefined
  readonly dataUpdatedAt: number
  readonly status: string
}): T | undefined {
  void query.dataUpdatedAt
  void query.status
  return untrack(() => query.data)
}
