import { queryData } from "@/lib/queryData"
import { createMemo } from "solid-js"
import { useQuery } from "@tanstack/solid-query"
import {
  DAILY_ON_DEMAND_INSIGHT_LIMIT,
  type InsightRateLimitStatus,
  insightRateLimitStatus,
  listInsights,
} from "@/api/insights"
import { useAuth } from "@/hooks/useAuth"

// How many of the newest reports to sample when accounting for the daily cap.
// We only need the most recent on-demand reports within the trailing 24h, but
// automatic import reports can interleave, so over-fetch past the cap to keep
// the count accurate. The backend's 429 is the authoritative backstop.
const SAMPLE_SIZE = DAILY_ON_DEMAND_INSIGHT_LIMIT * 3

const EMPTY_STATUS: InsightRateLimitStatus = {
  used: 0,
  remaining: DAILY_ON_DEMAND_INSIGHT_LIMIT,
  limited: false,
}

/**
 * useInsightRateLimit reports how close the user is to the daily on-demand
 * insight generation cap, so the UI can disable Generate and explain when it
 * frees up. Computed client-side from the report list (a best-effort mirror of
 * the backend cap); the backend's HTTP 429 remains the real enforcement.
 *
 * Shares the `["insight-history", uid]` invalidation contract: `generate` in
 * useInsightReport invalidates `["insight-rate-limit", uid]` after a new report
 * lands so the remaining count stays current.
 */
export function useInsightRateLimit() {
  const { user } = useAuth()

  const query = useQuery(() => ({
    queryKey: ["insight-rate-limit", user()?.uid],
    queryFn: async (): Promise<InsightRateLimitStatus> => {
      const res = await listInsights({ limit: SAMPLE_SIZE, offset: 0 })
      if (res.err) throw res.err
      return insightRateLimitStatus(res.ok ?? [])
    },
    enabled: !!user()?.uid,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  }))

  // Fall back to "not limited" while loading or on error — never block
  // generation on a failed accounting fetch; the backend still enforces. The
  // pending guard also keeps reading status() from suspending the tree.
  const status = createMemo<InsightRateLimitStatus>(() =>
    query.isPending ? EMPTY_STATUS : (queryData(query) ?? EMPTY_STATUS)
  )

  return {
    status,
    isLoading: () => query.isPending,
  }
}
