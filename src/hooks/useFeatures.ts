import { type Accessor, untrack } from "solid-js"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { FeaturesResponseSchema } from "@/api/features"

// useFeatures fetches the caller's resolved feature-flag map. uid-scoped (via
// useDittoQuery) so it re-keys cleanly on logout/login as a different account.
// Short staleTime so an admin toggle / override propagates quickly.
export function useFeatures() {
  return useDittoQuery({
    queryKey: "features",
    url: "/api/v5/features",
    schema: FeaturesResponseSchema,
    fallback: { features: {} as Record<string, boolean> },
    staleTime: 30 * 1000,
  })
}

// useFeature returns a reactive accessor for one flag. FAIL-CLOSED: while the
// (cached) query is loading or unknown it returns false, so a gated surface is
// never flashed to someone who may not have it — it appears once the flag
// resolves on. Guards .data with isLoading||isPending (the documented suspense
// hazard for always-mounted readers like the settings nav).
/**
 * Shared non-registering flag read. Exported so `settingsNav`'s default uses
 * the identical logic rather than a second copy that can drift.
 *
 * THE PROBLEM. solid-query's proxy returns the non-suspending
 * `queryResource.latest` when `state.data !== undefined`, and the SUSPENDING
 * `queryResource()` when it is undefined (`build/dev.js`). A reset clears
 * `data` before Solid Query publishes its pending flag, so for that window the
 * `isLoading || isPending` guards pass while `data` is undefined. A tracked
 * read there registers with the nearest Suspense owner, and registration IS
 * the fallback — `increment` is `if (++counter === 1) setFallback(true)` — so
 * the shell swaps to its skeleton and `insertExpression`'s `replaceChild`
 * destroys the subtree, losing scroll, focus and drafts. (Registration also
 * needs `pr`, an in-flight promise, per `read()` in solid-js: that is why the
 * window is narrow, and why `completeLoad` un-flips it within a millisecond
 * while the DOM damage is already permanent.)
 *
 * THE SHAPE OF THE FIX. Decide which branch the proxy WOULD take, using an
 * untracked probe, then read accordingly:
 *
 *   - data undefined -> the read would suspend, so do not make it. Fail closed.
 *   - data present   -> the proxy returns `.latest`, which subscribes and
 *                       cannot suspend, so read it TRACKED.
 *
 * The tracked read in the present branch is what carries reactivity, and it
 * depends on the data node itself rather than on a timestamp. That matters:
 * `dataUpdatedAt` is `Date.now()` on success, so two updates inside the same
 * millisecond carry the SAME timestamp, and `setQueryData` accepts an explicit
 * `updatedAt` that can repeat or go backwards. A design that subscribed only to
 * the timestamp would silently serve a stale flag in exactly those cases.
 * `dataUpdatedAt` is still read, but only to cover the absent -> present
 * transition, where it always changes because an empty query reports 0
 * (`query.js`: `dataUpdatedAt: hasData ? initialDataUpdatedAt ?? Date.now() : 0`).
 *
 * Value is identical to a plain `.data` read: this query has no `select` and no
 * `transform`, so nothing is projected.
 */
export function readFeatureFlag(
  q: {
    readonly data?: { features?: Record<string, boolean> }
    readonly isLoading: boolean
    readonly isPending: boolean
    readonly dataUpdatedAt?: number
  },
  key: string
): boolean {
  // Covers absent -> present. Deliberately not the only subscription.
  void q.dataUpdatedAt
  if (q.isLoading || q.isPending) return false
  // Untracked probe: cannot register whichever branch the proxy takes, because
  // `untrack` sets `Listener = null` and `read()` gates on `Listener && ...`.
  if (untrack(() => q.data) === undefined) return false
  // Data is present, so this tracked read is on the `.latest` branch. It
  // subscribes to the data node and provably cannot suspend.
  return q.data?.features?.[key] === true
}

export function useFeature(key: string): Accessor<boolean> {
  const q = useFeatures()
  return () => readFeatureFlag(q, key)
}
