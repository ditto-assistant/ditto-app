import { useQuery } from "@tanstack/solid-query"
import { getTopMemorySubjects, TopMemorySubjectsResponse } from "@/api/memories"
import { useAuth } from "./useAuth"

// Query keys for consistent caching
export const subjectGraphKeys = {
  all: ["subject-graph"] as const,
  graph: (userID: string, limit: number) =>
    [...subjectGraphKeys.all, "data", userID, limit] as const,
}

const TEN_MINUTES_MS = 1000 * 60 * 10

interface UseSubjectGraphResult {
  data: TopMemorySubjectsResponse | null
  isLoading: boolean
  isError: boolean
  error: string | null
  refetch: () => void
}

/**
 * Hook to fetch full graph data for the memory network.
 * Returns full Memory objects, pair details with subjects, and top subjects.
 * This returns complete content so users can click on memory nodes and see full data.
 *
 * @param limit - Max subjects to include (default 7, max 15)
 */
export function useSubjectGraph(limit = 7): UseSubjectGraphResult {
  const { user } = useAuth()

  const query = useQuery(() => ({
    queryKey: subjectGraphKeys.graph(user()?.uid ?? "", limit),
    queryFn: async (): Promise<TopMemorySubjectsResponse> => {
      if (!user()?.uid) {
        return { memories: [], details: {}, subjects: [] }
      }

      const result = await getTopMemorySubjects(user()!.uid, { limit })

      if (result.err) {
        throw new Error(result.err)
      }

      return result.ok ?? { memories: [], details: {}, subjects: [] }
    },
    enabled: !!user()?.uid,
    staleTime: TEN_MINUTES_MS,
    gcTime: TEN_MINUTES_MS,
  }))

  return {
    get data() {
      return query.data ?? null
    },
    get isLoading() {
      return query.isLoading
    },
    get isError() {
      return query.isError
    },
    get error() {
      return query.error?.message ?? null
    },
    refetch: query.refetch,
  }
}
