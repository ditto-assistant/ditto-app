import { useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createEffect } from "solid-js"
import { ConversationCountResponseSchema } from "@/api/userContent"
import { onMemoryUpdated } from "@/lib/memoryEvents"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { useAuth } from "@/hooks/useAuth"

interface MemoryCountData {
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
export function useMemoryCount(
  agentId: Accessor<string | null | undefined> = () => undefined
): MemoryCountData {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  const query = useDittoQuery({
    queryKey: () => ["memory-count", agentId()?.trim() || "all"],
    url: (userId) => {
      const params = new URLSearchParams()
      const scopedAgentId = agentId()?.trim()
      if (scopedAgentId) params.set("agentId", scopedAgentId)
      const qs = params.toString()
      return `/api/v2/users/${userId}/conversation-count${qs ? `?${qs}` : ""}`
    },
    schema: ConversationCountResponseSchema,
    staleTime: 5 * 1000, // 5 seconds (persisted to IndexedDB)
    refetchOnWindowFocus: false, // Don't refetch if data is cached
    refetchOnMount: true, // Always refetch on mount to avoid stale IndexedDB data
  })

  // Handle real-time updates by invalidating the query
  // Set up event listeners for real-time updates
  createEffect(() => {
    const handleMemoryUpdate = () => {
      queryClient.invalidateQueries({ queryKey: ["memory-count"] })
    }

    if (user()?.uid) {
      return onMemoryUpdated(handleMemoryUpdate)
    }
  })

  // Use getters to maintain SolidJS reactivity
  return {
    get count() {
      if (query.isLoading || query.isPending) return 0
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
        queryKey: ["memory-count"],
      }),
  }
}
