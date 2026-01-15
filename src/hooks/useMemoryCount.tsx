import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { createEffect } from "solid-js"
import {
  ConversationCountResponse,
  getConversationCount,
} from "@/api/userContent"
import { onMemoryUpdated } from "@/lib/memoryEvents"
import { useAuth } from "./useAuth"

export interface MemoryCountData {
  count: number
  loading: boolean
  error: string | null
  refetch: () => void
}

/**
 * Hook to fetch and track memory count with real-time updates.
 * Call directly in components that display memory count.
 * Query only executes when component mounts.
 * Includes event listener for real-time invalidation.
 */
export function useMemoryCount(): MemoryCountData {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  const query = useQuery<ConversationCountResponse, Error>(() => ({
    queryKey: ["memory-count", user()?.uid],
    queryFn: async (): Promise<ConversationCountResponse> => {
      if (!user()?.uid) {
        throw new Error("User not authenticated")
      }

      const result = await getConversationCount()
      if (result instanceof Error) {
        throw result
      }
      return result
    },
    enabled: !!user()?.uid,
    staleTime: 5 * 1000, // 5 seconds (persisted to IndexedDB)
    refetchOnWindowFocus: false, // Don't refetch if data is cached
    refetchOnMount: false,
  }))

  // Handle real-time updates by invalidating the query
  // Set up event listeners for real-time updates
  createEffect(() => {
    const handleMemoryUpdate = () => {
      queryClient.invalidateQueries({ queryKey: ["memory-count", user()?.uid] })
    }

    if (user()?.uid) {
      return onMemoryUpdated(handleMemoryUpdate)
    }
  })

  // Use getters to maintain SolidJS reactivity
  return {
    get count() {
      return query.data?.count ?? 0
    },
    get loading() {
      return query.isLoading
    },
    get error() {
      return query.error?.message ?? null
    },
    refetch: () =>
      queryClient.invalidateQueries({
        queryKey: ["memory-count", user()?.uid],
      }),
  }
}

// Backward compatibility alias (deprecated)
export const createMemoryCount = useMemoryCount
