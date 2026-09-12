import { type Accessor, createSignal, onCleanup, untrack } from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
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
    readonly dataUpdatedAt: number
  },
  key: string
): boolean {
  // Reactivity comes from the caller's subscription, not from here; see
  // `useFeature`. `dataUpdatedAt` is read so that a caller WITHOUT one still
  // re-runs on the common transitions, but it is explicitly not relied on as
  // the sole dependency: it is `Date.now()` on success, so two updates inside
  // one millisecond share a value, and `setQueryData` accepts an explicit
  // `updatedAt` that can repeat.
  void q.dataUpdatedAt
  if (q.isLoading || q.isPending) return false
  // ALWAYS UNTRACKED, and it has to be. `read()` creates its registering
  // `createComputed` whenever `Listener && !Listener.user && c`, BEFORE and
  // independently of the `if (pr)` test inside it. That computed is standing:
  // it re-runs on the resource's track signal and increments the boundary the
  // next time a promise is in flight. So a tracked read arms registration
  // permanently, and gating on the CURRENT fetch state does not help — two
  // earlier revisions of this function tried exactly that (`state.data !==
  // undefined`, then `fetchStatus === "idle"`) and both re-broke the scenario.
  // `untrack` sets `Listener = null`, which is the only thing that stops the
  // computed being created at all.
  return untrack(() => q.data)?.features?.[key] === true
}

/**
 * Reactive single-flag accessor.
 *
 * Reads the flag from the query CACHE and takes its notification from the same
 * place, which is what makes this both non-registering and correctly reactive:
 *
 *  - value: `queryCache.findAll({ queryKey: ["features"] })[0].state.data`.
 *    Never touches the resource, so `read()` is never called and no Suspense
 *    boundary can be registered — not even the standing `createComputed` that
 *    a tracked `.data` read arms. A prefix key is used so the uid-scoped tail
 *    that `useDittoQuery` appends does not have to be reconstructed here.
 *  - notification: a cache subscription. The cache emits on EVERY write to the
 *    key, including two inside one millisecond and writes carrying an explicit
 *    `updatedAt`, so reactivity does not depend on timestamp uniqueness.
 *
 * Value equality with `.data` holds because this query has no `select` and no
 * `transform` — `useDittoQuery` applies transforms inside `queryFn` before
 * storing — so the cache holds exactly what `.data` would return.
 *
 * Subscribing to the cache while READING the store was tried and is wrong: the
 * cache event fires before solid-query's store has settled, so the read
 * returned the previous value and nothing re-ran afterwards. Notification and
 * value must come from the same source.
 */
export function useFeature(key: string): Accessor<boolean> {
  const q = useFeatures()
  const client = useQueryClient()
  const [revision, setRevision] = createSignal(0)
  onCleanup(
    client.getQueryCache().subscribe((event) => {
      const head = (
        event.query?.queryKey as readonly unknown[] | undefined
      )?.[0]
      if (head === "features") setRevision((n) => n + 1)
    })
  )
  return () => {
    void revision()
    // Guards stay: plain store reads, tracked, never suspending. They keep the
    // fail-closed behaviour while the query is genuinely pending.
    if (q.isLoading || q.isPending) return false
    const entry = client.getQueryCache().findAll({ queryKey: ["features"] })[0]
    const data = entry?.state.data as
      | { features?: Record<string, boolean> }
      | undefined
    return data?.features?.[key] === true
  }
}
