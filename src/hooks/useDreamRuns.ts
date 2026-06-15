import { useQuery } from "@tanstack/solid-query"
import {
  type DreamRunProposals,
  type DreamRuns,
  getDreamRunProposals,
  getDreamRuns,
} from "@/api/dream"
import { useAuth } from "@/hooks/useAuth"

const EMPTY_RUNS: DreamRuns = { runs: [] }

/**
 * A page of the user's dreams (current + past), newest first. Pass `page`
 * accessors to paginate; both default to a single un-paged request. The page
 * size and offset are part of the query key so paging refetches, and previous
 * page data is kept on screen while the next page loads (no flash of empty).
 */
export function useDreamRuns(
  enabled: () => boolean,
  page?: { limit: () => number; offset: () => number }
) {
  const { user } = useAuth()
  const limit = () => page?.limit()
  const offset = () => page?.offset()
  const query = useQuery(() => ({
    queryKey: ["dream-runs", user()?.uid, limit() ?? null, offset() ?? null],
    queryFn: async (): Promise<DreamRuns> => {
      const res = await getDreamRuns({ limit: limit(), offset: offset() })
      if (res.err) throw res.err
      return res.ok
    },
    enabled: !!user()?.uid && enabled(),
    staleTime: 10_000,
    refetchOnWindowFocus: true,
    placeholderData: (prev: DreamRuns | undefined) => prev,
  }))
  return {
    runs: (): DreamRuns => query.data ?? EMPTY_RUNS,
    isLoading: () => query.isLoading,
    isFetching: () => query.isFetching,
  }
}

/** One dream's suggestions + outcomes; fetched lazily when a run is expanded. */
export function useDreamRunProposals(runId: () => string | null) {
  const { user } = useAuth()
  const query = useQuery(() => ({
    queryKey: ["dream-run-proposals", user()?.uid, runId()],
    queryFn: async (): Promise<DreamRunProposals> => {
      const res = await getDreamRunProposals(runId() as string)
      if (res.err) throw res.err
      return res.ok
    },
    enabled: !!user()?.uid && !!runId(),
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  }))
  return {
    data: () => query.data,
    isLoading: () => query.isLoading,
  }
}
