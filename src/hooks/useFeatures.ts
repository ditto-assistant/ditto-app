import {
  type Accessor,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  untrack,
  useContext,
} from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { useDittoQuery } from "@/lib/useDittoQuery"
import type { RolloutVariant } from "@/api/featureRollouts"
import { type FeaturesResponse, FeaturesResponseSchema } from "@/api/features"
import { useAuth } from "@/hooks/useAuth"

// A single observer per authenticated app tree. Restored data can paint
// immediately while a new session verifies the complete map.
const FEATURES_STALE_TIME = 30 * 60 * 1000
const flagsSchema = FeaturesResponseSchema.refine(
  (data) => Object.keys(data.features).length > 0
)

function useFlagsQuery(session: boolean) {
  return useDittoQuery({
    queryKey: "features",
    url: "/api/v5/features",
    schema: flagsSchema,
    // Auth may hydrate after the provider mounts. Revalidate on enable or
    // account change even if IndexedDB restored a recent map.
    staleTime: session ? 0 : FEATURES_STALE_TIME,
    retry: false,
    refetchOnMount: session ? "always" : true,
    refetchOnWindowFocus: (query) =>
      Date.now() - query.state.dataUpdatedAt >= FEATURES_STALE_TIME,
  })
}

function useFlagCache() {
  const client = useQueryClient()
  const { user } = useAuth()
  const [revision, bump] = createSignal(0, { ownedWrite: true })
  onCleanup(
    client.getQueryCache().subscribe((event) => {
      if (
        event.type !== "added" &&
        event.type !== "updated" &&
        event.type !== "removed"
      )
        return
      const key = event.query.queryKey
      if (key[0] === FEATURES_QUERY_KEY && key[1] === untrack(user)?.uid)
        bump((n) => n + 1)
    })
  )
  // Read plain query state so pending/reset data never registers Suspense.
  // Multiple writes can share a timestamp.
  return createMemo(() => {
    void revision()
    const uid = user()?.uid
    const state = uid
      ? client.getQueryState<FeaturesResponse>(featuresQueryKey(uid))
      : undefined
    return { uid, state }
  })
}

export function useFeatureSession() {
  const query = useFlagsQuery(true)
  const cache = useFlagCache()
  const answer = useAnswer(query, cache, true)
  const flags = createMemo(() => cache().state?.data?.features)
  const rollouts = createMemo(() => cache().state?.data?.rollouts)
  return { query, answer, flags, rollouts }
}

export const FeatureSessionContext = createContext<ReturnType<
  typeof useFeatureSession
> | null>(null)

export function useFeatures() {
  return useContext(FeatureSessionContext)?.query ?? useFlagsQuery(false)
}

/**
 * Delays before each automatic re-read of a failed flags request. Bounded: after the last one a caller sees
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
 *   waiting for its mount refetch; or a failed request while it
 *   is re-read with `FEATURES_RETRY_DELAYS_MS`.
 * - `"unreadable"`: every re-read of the failed request has failed too.
 *
 * DITTO-3012: a failed request must never latch onboarding into the
 * legacy welcome. Cached UI flags can remain visible during a failed
 * refresh, but a decision taken once requires a successful response.
 *
 * Point-in-time: it does not turn back to `"waiting"` as the clock passes
 * staleTime, and nothing should rely on that. Re-reads are bounded per
 * account per mount and stop when the component unmounts.
 */
export type FeaturesAnswer = "current" | "waiting" | "unreadable"

export function useFeaturesAnswer(): Accessor<FeaturesAnswer> {
  return (
    useContext(FeatureSessionContext)?.answer ??
    useAnswer(useFlagsQuery(false), useFlagCache())
  )
}

function useAnswer(
  q: ReturnType<typeof useFlagsQuery>,
  cache: ReturnType<typeof useFlagCache>,
  session = false
): Accessor<FeaturesAnswer> {
  const client = useQueryClient()
  const mountedAt = Date.now()
  const entry = () => {
    const { uid, state } = cache()
    return {
      uid,
      state,
      busy:
        q.isPending ||
        q.isFetching ||
        !uid ||
        state?.fetchStatus === "fetching",
    }
  }
  const valid = (state: ReturnType<typeof cache>["state"]) =>
    state?.status === "success" && hasFlags(state.data)

  // Re-reads spent per account, and the accounts that have spent them all.
  // Per account, so switching away and back neither re-arms a spent budget
  // nor leaves a re-armed one marked exhausted.
  const spentFor = new Map<string, number>()
  const [exhausted, setExhausted] = createSignal<ReadonlySet<string>>(new Set())
  // `<uid>:<settled answers>` while this account's request has settled on
  // an error, so each failed re-read is a new value; null otherwise. A
  // memo, because a Solid 2 effect has no equality check: fed straight from
  // `entry`, every cache event would restart the pending re-read's timer.
  const failedAnswer = createMemo((): string | null => {
    const { uid, busy, state } = entry()
    if (!uid || busy || !state || valid(state)) return null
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
      // Do not use a restored success for one-shot decisions while the
      // session observer is still starting its background refresh.
      busy:
        busy ||
        (session && valid(state) && (state?.dataUpdatedAt ?? 0) < mountedAt),
      empty: !valid(state),
      exhausted: !!uid && exhausted().has(uid),
      updatedAt: state?.dataUpdatedAt ?? 0,
      mountedAt,
      now: Date.now(),
    })
  }
}

/**
 * Whether the flags are a current, real answer (`useFeaturesAnswer` is
 * `"current"`). It stays false while a failed request stands, so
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
  /** A transport failure or an invalid empty map. */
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

/** Read data only after success. Pending query data can suspend. */
export const featuresLoaded = (query: {
  isSuccess: boolean
  data?: FeaturesResponse
}): boolean => query.isSuccess && hasFlags(query.data)

/** Explicit access UI needs to distinguish a disabled flag from a fetch failure. */
export function useFeatureAccess() {
  return (
    useContext(FeatureSessionContext)?.query ??
    useDittoQuery({
      queryKey: FEATURE_ACCESS_QUERY_KEY,
      url: "/api/v5/features",
      schema: FeaturesResponseSchema,
      staleTime: 30 * 1000,
      retry: false,
    })
  )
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

// Isolated surfaces outside App keep their own provider lifecycle.
function useFlagMap(passive: boolean) {
  const session = useContext(FeatureSessionContext)
  if (session) return session.flags
  if (!passive) useFlagsQuery(false)
  const cache = useFlagCache()
  return () => cache().state?.data?.features
}

/** A tuple of independent reactive booleans from one bulk query. */
export function useFeatureFlags<const T extends readonly string[]>(keys: T) {
  const flags = useFlagMap(false)
  return keys.map((key) => createMemo(() => flags()?.[key] === true)) as {
    [K in keyof T]: Accessor<boolean>
  }
}

export function useFeature(key: string): Accessor<boolean> {
  return useFeatureFlags([key])[0]
}

export function useCachedFeature(key: string): Accessor<boolean> {
  const featureOn = useCachedFeatureLookup()
  return createMemo(() => featureOn(key))
}

/** Reads any flag from the cache, for a surface that checks several. */
export function useCachedFeatureLookup(): (key: string) => boolean {
  try {
    const flags = useFlagMap(true)
    return (key) => flags()?.[key] === true
  } catch {
    // Lightweight surfaces without auth or a query client fail closed.
    return () => false
  }
}

/**
 * The signed-in account's half of a flag's percentage rollout, or `undefined`
 * when no percentage decides that flag for it. For `useFlagExposure`.
 */
export function useCachedRolloutHalf(
  key: string
): Accessor<RolloutVariant | undefined> {
  const session = useContext(FeatureSessionContext)
  if (session) return createMemo(() => session.rollouts()?.[key])
  const cache = useFlagCache()
  return createMemo(() => cache().state?.data?.rollouts?.[key])
}
