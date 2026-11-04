import {
  type Accessor,
  createContext,
  createMemo,
  createSignal,
  onCleanup,
  useContext,
} from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { type FeaturesResponse, FeaturesResponseSchema } from "@/api/features"
import { useAuth } from "@/hooks/useAuth"

// useFeatures fetches the caller's resolved feature-flag map. uid-scoped (via
// useDittoQuery) so it re-keys cleanly on logout/login as a different account.
// Short staleTime so an admin toggle / override propagates quickly.
const FEATURES_STALE_TIME = 30 * 1000

export function useFeatures() {
  return useDittoQuery({
    queryKey: "features",
    url: "/api/v5/features",
    schema: FeaturesResponseSchema,
    fallback: { features: {} as Record<string, boolean> },
    staleTime: FEATURES_STALE_TIME,
  })
}

// A feed can contain many flag-consuming cards. They may share the feed's
// query observer while each accessor keeps its own uid-scoped cache listener.
export const FeaturesQueryContext = createContext<ReturnType<
  typeof useFeatures
> | null>(null)

/**
 * Whether the flags this component sees are a current answer: fetched since
 * it mounted, or still fresh enough that no refetch will run. A map restored
 * from the persisted cache is last session's answer, and an idle query holding
 * it reads as settled, so a one-time decision taken on `!isPending` alone can
 * latch a stale flag. Fail-safe both ways: stale data waits for its mount
 * refetch, and fresh data (which gets no refetch) is accepted at once instead
 * of waiting forever.
 *
 * It is a point-in-time answer for a decision taken once (the onboarding gate
 * and step list latch on its first `true`): it does not turn back to `false`
 * as the clock passes staleTime, and nothing should rely on that.
 */
export function useFeaturesCurrent(): Accessor<boolean> {
  const q = useFeatures()
  const client = useQueryClient()
  const { user: authUser } = useAuth()
  const mountedAt = Date.now()
  // dataUpdatedAt is a plain cache read; a write to this uid's flags (a
  // refetch or a setQueryData) must re-evaluate it, as useFeature does.
  const [revision, setRevision] = createSignal(0, { ownedWrite: true })
  onCleanup(
    client.getQueryCache().subscribe((event) => {
      if (
        event.type !== "updated" &&
        event.type !== "added" &&
        event.type !== "removed"
      )
        return
      const eventKey = event.query?.queryKey
      if (!Array.isArray(eventKey)) return
      if (eventKey[0] !== FEATURES_QUERY_KEY) return
      if (eventKey[1] !== authUser()?.uid) return
      setRevision((n) => n + 1)
    })
  )
  return () => {
    void revision()
    const uid = authUser()?.uid
    return featuresAnswerCurrent({
      busy: q.isPending || q.isFetching || !uid,
      updatedAt: uid
        ? (client.getQueryState(featuresQueryKey(uid))?.dataUpdatedAt ?? 0)
        : 0,
      mountedAt,
      now: Date.now(),
    })
  }
}

/** useFeaturesCurrent's rule, without the query plumbing. */
export function featuresAnswerCurrent(input: {
  busy: boolean
  updatedAt: number
  mountedAt: number
  now: number
}): boolean {
  if (input.busy) return false
  return (
    input.updatedAt >= input.mountedAt ||
    input.now - input.updatedAt < FEATURES_STALE_TIME
  )
}

/**
 * Whether the flags have really answered. `useFeatures` resolves to an empty
 * map when the request fails (its fallback), and that still reads as success,
 * so "the flag is off" and "the flags never loaded" look the same to
 * `useFeature`. The backend's answer always carries at least one flag that is
 * on for everyone, so an empty map means the request did not get through.
 * Read `data` only after `isSuccess`: before that it would suspend.
 */
export const featuresLoaded = (query: {
  isSuccess: boolean
  data?: FeaturesResponse
}): boolean =>
  query.isSuccess && Object.keys(query.data?.features ?? {}).length > 0

/** Explicit access UI needs to distinguish a disabled flag from a fetch failure. */
export function useFeatureAccess() {
  return useDittoQuery({
    queryKey: FEATURE_ACCESS_QUERY_KEY,
    url: "/api/v5/features",
    schema: FeaturesResponseSchema,
    staleTime: 30 * 1000,
    retry: false,
  })
}

export const FEATURES_QUERY_KEY = "features"
export const FEATURE_ACCESS_QUERY_KEY = "feature-access"

/**
 * The EXACT cache key for a uid's feature map, mirroring `useDittoQuery`'s own
 * derivation (`useDittoQuery.ts`: `queryKey = requiresAuth ? [...baseKey, userId]
 * : baseKey`). Exported so a cache reader cannot drift from the writer.
 *
 * A prefix lookup is NOT a substitute. `getQueryCache().findAll({ queryKey:
 * ["features"] })` matches every uid's entry and returns them in cache
 * insertion order, so after an account switch `[0]` can be the PREVIOUS user's
 * map — reporting another account's flags as the current user's. That is a
 * correctness bug, not a staleness nuance, and it is why this key is built from
 * the live uid on every read.
 */
export function featuresQueryKey(uid: string | undefined): readonly unknown[] {
  return [FEATURES_QUERY_KEY, uid]
}

/**
 * Reactive single-flag accessor. FAIL-CLOSED: returns false while the query is
 * pending or the user is unknown, so a gated surface is never flashed to
 * someone who may not have it.
 *
 * Reads the flag from the query CACHE at the exact uid-scoped key, and takes
 * its notification from the same place. Two properties follow:
 *
 *  - It cannot register a Suspense boundary. It never reads the query proxy's
 *    `.data`, so `read()` is never called and Solid's registering computed is
 *    never created. (A tracked `.data` read is what evicts the shell: a reset
 *    clears `data` while `status` still says success, the proxy takes its
 *    suspending branch, and registration IS the fallback.)
 *  - Reactivity does not depend on timestamp uniqueness. The cache emits on
 *    every write to the key, including two inside one millisecond and writes
 *    carrying an explicit `updatedAt`.
 *
 * Value equality with `.data` holds because this query has no `select` and no
 * `transform` — `useDittoQuery` applies transforms inside `queryFn` before
 * storing — so the cache holds exactly what `.data` would return.
 */
export function useFeature(key: string): Accessor<boolean> {
  const shared = useContext(FeaturesQueryContext)
  const q = shared ?? useFeatures()
  const client = useQueryClient()
  const { user: authUser } = useAuth()
  // A new standalone observer normally refetches stale flags on mount. A
  // shared observer must preserve that trigger without adding an observer per
  // card. Inspect the cache at mount time, and let an existing fetch finish.
  if (shared) {
    let mounted = true
    onCleanup(() => {
      mounted = false
    })
    queueMicrotask(() => {
      if (!mounted) return
      const uid = authUser()?.uid
      if (!uid) return
      const query = client.getQueryCache().find({
        queryKey: featuresQueryKey(uid),
        exact: true,
      })
      if (
        query?.state.fetchStatus === "idle" &&
        query.isStaleByTime(FEATURES_STALE_TIME)
      ) {
        void q.refetch({ cancelRefetch: false })
      }
    })
  }
  const [revision, setRevision] = createSignal(0, {
    // Bumped from query-cache events, which query-core can emit while a
    // query compute builds its cache entry, i.e. inside an owned scope.
    ownedWrite: true,
  })

  // Notification is bound to the same identity as the value: the current uid's
  // entry only. A write to another account's entry is not this flag changing.
  onCleanup(
    client.getQueryCache().subscribe((event) => {
      // Mounting a flag consumer changes observer bookkeeping, not flag data.
      // Forwarding those events can rebuild a parent list that mounts another
      // flag consumer, creating an unbounded mount/unmount feedback loop.
      if (
        event.type !== "updated" &&
        event.type !== "added" &&
        event.type !== "removed"
      )
        return
      const eventKey = event.query?.queryKey
      if (!Array.isArray(eventKey)) return
      if (eventKey[0] !== FEATURES_QUERY_KEY) return
      if (eventKey[1] !== authUser()?.uid) return
      setRevision((n) => n + 1)
    })
  )

  // Expose the resolved boolean, not the cache revision. Writes to unrelated
  // flags and same-value refetches must not recreate consumer subtrees either.
  return createMemo(() => {
    void revision()
    // Plain store reads: tracked, never suspending.
    if (q.isPending) return false
    // Tracked read of the uid, so an account switch re-runs this accessor and
    // re-reads at the new key rather than serving the old account's map.
    const uid = authUser()?.uid
    if (!uid) return false
    const data = client.getQueryData<FeaturesResponse>(featuresQueryKey(uid))
    return data?.features?.[key] === true
  })
}
