import { createMemo, createSignal } from "solid-js"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import {
  DAILY_ON_DEMAND_INSIGHT_LIMIT,
  generateInsight,
  getLatestInsight,
  InsightReport,
  InsightScopeInput,
} from "@/api/insights"
import { useAuth } from "@/hooks/useAuth"
import { hasErrorStatus } from "@/types/errors"

// While polling for a freshly-imported report (generated asynchronously by the
// import worker), check this often and give up after this long.
const POLL_INTERVAL_MS = 5000
const POLL_TIMEOUT_MS = 3 * 60 * 1000

function insightQueryKey(uid: string | undefined) {
  return ["insight-latest", uid]
}

/**
 * useInsightReport exposes the user's latest memory insight report plus an
 * on-demand generate action.
 *
 * Pass `poll: true` (e.g. on the import-completion screen) to keep refetching
 * until a report appears — the import worker produces it a little after the
 * commit finishes. A 404 ("no report yet") is surfaced as `null`, not an error.
 */
export function useInsightReport(options: { poll?: boolean } = {}) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [generating, setGenerating] = createSignal(false)
  const startedAt = Date.now()

  const query = useQuery(() => ({
    queryKey: insightQueryKey(user()?.uid),
    queryFn: async (): Promise<InsightReport | null> => {
      const res = await getLatestInsight()
      if (res.err) {
        if (hasErrorStatus(res.err, 404)) return null
        throw res.err
      }
      return res.ok ?? null
    },
    enabled: !!user()?.uid,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    refetchInterval: options.poll
      ? (q: { state: { data?: InsightReport | null } }) => {
          if (q.state.data) return false // got it
          if (Date.now() - startedAt > POLL_TIMEOUT_MS) return false
          return POLL_INTERVAL_MS
        }
      : false,
  }))

  /**
   * Generate a report on demand. Pass a `scope` to restrict it to a time window
   * and/or subject group; omit it for a whole-graph digest. The freshly stored
   * report becomes the latest, so we prime that cache and refresh the browsable
   * history list.
   */
  const generate = async (
    scope?: InsightScopeInput
  ): Promise<InsightReport | null> => {
    // Capture the user id up front: the cache writes below happen after the
    // await, and reading user()?.uid then could target a different account if
    // identity changes mid-flight (e.g. sign-out/sign-in).
    const uid = user()?.uid
    if (!uid) return null
    if (generating()) return null
    setGenerating(true)
    try {
      const res = await generateInsight(scope)
      if (res.err) {
        if (hasErrorStatus(res.err, 429)) {
          toast.error(
            `Daily insight limit reached (${DAILY_ON_DEMAND_INSIGHT_LIMIT} per day). Try again later.`
          )
          // Refresh the rate-limit accounting so the button reflects the cap.
          queryClient.invalidateQueries({
            queryKey: ["insight-rate-limit", uid],
          })
        } else if (hasErrorStatus(res.err, 422)) {
          toast.error("Not enough memory yet to generate insights.")
        } else if (hasErrorStatus(res.err, 400)) {
          toast.error("That insight scope isn't valid — adjust it and retry.")
        } else {
          toast.error(`Couldn't generate insights: ${res.err.message}`)
        }
        return null
      }
      queryClient.setQueryData(insightQueryKey(uid), res.ok)
      queryClient.invalidateQueries({
        queryKey: ["insight-history", uid],
      })
      // A fresh report consumes a slot — re-account for the daily cap.
      queryClient.invalidateQueries({
        queryKey: ["insight-rate-limit", uid],
      })
      return res.ok
    } finally {
      setGenerating(false)
    }
  }

  // Guard .data behind an isLoading check so reading `report()` inside a
  // Suspense boundary can't suspend the surrounding tree while the fetch is in
  // flight.
  const report = createMemo(() =>
    query.isLoading ? null : (query.data ?? null)
  )

  return {
    report,
    isLoading: () => query.isLoading,
    isFetching: () => query.isFetching,
    error: () => query.error,
    generating,
    generate,
    refetch: () => query.refetch(),
  }
}
