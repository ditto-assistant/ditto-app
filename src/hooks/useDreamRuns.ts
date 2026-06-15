import { useQuery } from "@tanstack/solid-query"
import {
  type DreamRunProposals,
  type DreamRuns,
  getDreamRunProposals,
  getDreamRuns,
} from "@/api/dream"
import { useAuth } from "@/hooks/useAuth"

const EMPTY_RUNS: DreamRuns = { runs: [] }

/** The user's dreams (current + past), newest first. */
export function useDreamRuns(enabled: () => boolean) {
  const { user } = useAuth()
  const query = useQuery(() => ({
    queryKey: ["dream-runs", user()?.uid],
    queryFn: async (): Promise<DreamRuns> => {
      const res = await getDreamRuns()
      if (res.err) throw res.err
      return res.ok
    },
    enabled: !!user()?.uid && enabled(),
    staleTime: 10_000,
    refetchOnWindowFocus: true,
  }))
  return {
    runs: (): DreamRuns => query.data ?? EMPTY_RUNS,
    isLoading: () => query.isLoading,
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
