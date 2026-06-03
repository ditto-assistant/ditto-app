import { createSignal } from "solid-js"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import {
  generateInsight,
  getLatestInsight,
  InsightReport,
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

  const generate = async (): Promise<InsightReport | null> => {
    if (generating()) return null
    setGenerating(true)
    try {
      const res = await generateInsight()
      if (res.err) {
        if (hasErrorStatus(res.err, 422)) {
          toast.error("Not enough memory yet to generate insights.")
        } else {
          toast.error(`Couldn't generate insights: ${res.err.message}`)
        }
        return null
      }
      queryClient.setQueryData(insightQueryKey(user()?.uid), res.ok)
      return res.ok
    } finally {
      setGenerating(false)
    }
  }

  return {
    report: () => query.data ?? null,
    isLoading: () => query.isLoading,
    isFetching: () => query.isFetching,
    error: () => query.error,
    generating,
    generate,
    refetch: () => query.refetch(),
  }
}
