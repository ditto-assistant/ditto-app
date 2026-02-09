import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { createEffect } from "solid-js"
import { getTopMemorySubjects, TopMemorySubjectsResponse } from "@/api/memories"
import { onMemoryUpdated } from "@/lib/memoryEvents"
import { useAuth } from "./useAuth"

// Query keys for consistent caching
export const subjectGraphKeys = {
  all: ["subject-graph"] as const,
  graph: (userID: string, limit: number) =>
    [...subjectGraphKeys.all, "data", userID, limit] as const,
}

const FIVE_MINUTES_MS = 1000 * 60 * 5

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
  const queryClient = useQueryClient()

  const query = useQuery(() => ({
    queryKey: subjectGraphKeys.graph(user()?.uid ?? "", limit),
    queryFn: async () => {
      return await getTopMemorySubjects({ limit })
    },
    enabled: !!user()?.uid,
    staleTime: FIVE_MINUTES_MS,
    gcTime: FIVE_MINUTES_MS,
    refetchOnMount: true,
  }))

  // Clear and refetch graph data when memories are created or deleted
  createEffect(() => {
    const handleMemoryUpdate = () => {
      // Remove cached data immediately so stale graph doesn't persist,
      // then invalidate to trigger a fresh refetch
      queryClient.removeQueries({
        queryKey: subjectGraphKeys.all,
      })
      queryClient.invalidateQueries({
        queryKey: subjectGraphKeys.all,
      })
    }

    if (user()?.uid) {
      return onMemoryUpdated(handleMemoryUpdate)
    }
  })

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
