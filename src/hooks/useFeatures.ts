import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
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

/**
 * Delays before each automatic re-read of a flags request that failed (an
 * empty map, see `featuresLoaded`). Bounded: after the last one a caller sees
 * `"unreadable"` instead of waiting on a timer forever.
 */
export const FEATURES_RETRY_DELAYS_MS = [1_000, 3_000, 9_000] as const

/**
 * Where the flags this component sees stand, for a decision taken once:
 *
 * - `"current"`: a real answer, fetched since this component mounted or
 *   still fresh enough that no refetch will run.
 * - `"waiting"`: loading or refetching; a map restored from the persisted
 *   cache (last session's answer, which an idle query reads as settled)
 *   waiting for its mount refetch; or a failed request's empty map while it
 *   is re-read with `FEATURES_RETRY_DELAYS_MS`.
 * - `"unreadable"`: every re-read of the failed request has failed too.
 *
 * The empty map matters because `useFeatures` caches its fallback on any
 * error as a successful answer, stamped now. Read as current, it said every
 * flag was off, and the onboarding gate latched a fresh account into the
 * legacy welcome (and out of chat setup for good) on one failed request
 * (DITTO-3012).
 *
 * Point-in-time: it does not turn back to `"waiting"` as the clock passes
 * staleTime, and nothing should rely on that. Re-reads are bounded per
 * account per mount and stop when the component unmounts.
 */
export type FeaturesAnswer = "current" | "waiting" | "unreadable"

export function useFeaturesAnswer(): Accessor<FeaturesAnswer> {
  const q = useFeatures()
  const client = useQueryClient()
  const { user: authUser } = useAuth()
  const mountedAt = Date.now()
  // The cache entry is a plain read; a write to this uid's flags (a refetch
  // or a setQueryData) must re-evaluate it, as useFeature does.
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
  const entry = () => {
    void revision()
    const uid = authUser()?.uid
    return {
      uid,
      busy: q.isPending || q.isFetching || !uid,
      state: uid
        ? client.getQueryState<FeaturesResponse>(featuresQueryKey(uid))
        : undefined,
    }
  }

  // Re-reads spent per account, and the accounts that have spent them all.
  // Per account, so switching away and back neither re-arms a spent budget
  // nor leaves a re-armed one marked exhausted.
  const spentFor = new Map<string, number>()
  const [exhausted, setExhausted] = createSignal<ReadonlySet<string>>(new Set())
  // `<uid>:<settled answers>` while this account's request has settled on
  // the empty map, so each failed re-read is a new value; null otherwise. A
  // memo, because a Solid 2 effect has no equality check: fed straight from
  // `entry`, every cache event would restart the pending re-read's timer.
  const failedAnswer = createMemo((): string | null => {
    const { uid, busy, state } = entry()
    if (!uid || busy || !state || hasFlags(state.data)) return null
    return `${uid}:${state.dataUpdateCount + state.errorUpdateCount}`
  })
  createEffect(failedAnswer, (key) => {
    if (!key) return
    const uid = key.slice(0, key.lastIndexOf(":"))
    const spent = spentFor.get(uid) ?? 0
    if (spent >= FEATURES_RETRY_DELAYS_MS.length) {
      setExhausted((prev) => (prev.has(uid) ? prev : new Set(prev).add(uid)))
      return
    }
    // Spent only when it fires: a re-read cancelled by a switch or an
    // unmount never ran.
    const timer = setTimeout(() => {
      spentFor.set(uid, spent + 1)
      // Join a fetch already running (another component's mount) rather
      // than cancel it.
      void client.refetchQueries(
        { queryKey: featuresQueryKey(uid), exact: true },
        { cancelRefetch: false }
      )
    }, FEATURES_RETRY_DELAYS_MS[spent])
    return () => clearTimeout(timer)
  })

  return () => {
    const { uid, busy, state } = entry()
    return featuresAnswer({
      busy,
      empty: !hasFlags(state?.data),
      exhausted: !!uid && exhausted().has(uid),
      updatedAt: state?.dataUpdatedAt ?? 0,
      mountedAt,
      now: Date.now(),
    })
  }
}

/**
 * Whether the flags are a current, real answer (`useFeaturesAnswer` is
 * `"current"`). It stays false while a failed request's empty map stands, so
 * a decision that waits on it never takes "the flags never loaded" for "the
 * flag is off".
 */
export function useFeaturesCurrent(): Accessor<boolean> {
  const answer = useFeaturesAnswer()
  return () => answer() === "current"
}

/** useFeaturesAnswer's rule, without the query plumbing. */
export function featuresAnswer(input: {
  busy: boolean
  /** The cached map holds no flags: the request failed (see featuresLoaded). */
  empty: boolean
  /** Every automatic re-read of that failed request has been spent. */
  exhausted: boolean
  updatedAt: number
  mountedAt: number
  now: number
}): FeaturesAnswer {
  if (input.busy) return "waiting"
  if (input.empty) return input.exhausted ? "unreadable" : "waiting"
  return input.updatedAt >= input.mountedAt ||
    input.now - input.updatedAt < FEATURES_STALE_TIME
    ? "current"
    : "waiting"
}

/** A real flags answer: the backend's map always holds at least one flag. */
const hasFlags = (data: FeaturesResponse | undefined): boolean =>
  Object.keys(data?.features ?? {}).length > 0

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
}): boolean => query.isSuccess && hasFlags(query.data)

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
  const q = useFeatures()
  const client = useQueryClient()
  const { user: authUser } = useAuth()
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

/**
 * Passive, fail-closed feature-flag reader that observes the uid-scoped query
 * cache populated by `useFeatures()` without starting a query or requiring a
 * `QueryClientProvider` (returns `false` when no provider or cache entry exists).
 */
export function useCachedFeature(key: string): Accessor<boolean> {
  let authUser: ReturnType<typeof useAuth>["user"]
  let client: ReturnType<typeof useQueryClient> | undefined
  try {
    authUser = useAuth().user
    client = useQueryClient()
  } catch {
    return () => false
  }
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
  return createMemo(() => {
    void revision()
    const uid = authUser()?.uid
    if (!uid || !client) return false
    const data = client.getQueryData<FeaturesResponse>(featuresQueryKey(uid))
    return data?.features?.[key] === true
  })
}
