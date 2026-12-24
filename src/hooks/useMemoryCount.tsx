import { queryData } from "@/lib/queryData"
import { useQueryClient } from "@tanstack/solid-query"
import { createEffect } from "solid-js"
import { ConversationCountResponseSchema } from "@/api/userContent"
import { onMemoryUpdated } from "@/lib/memoryEvents"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"

interface MemoryCountData {
  count: number
  loading: boolean
  error: string | null
  refetch: () => void
}

export const memoryCountBaseQueryKey = (kgID: string) =>
  ["memory-count", kgID] as const

export const memoryCountQueryKey = (kgID: string, userId: string) =>
  [...memoryCountBaseQueryKey(kgID), userId] as const

/**
 * Hook to fetch and track memory count with real-time updates.
 * Call directly in components that display memory count.
 * Query only executes when component mounts.
 * Includes event listener for real-time invalidation.
 */
export function useMemoryCount(): MemoryCountData {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  // Resolved kg_id (not the bare alias): a transferred/company graph keeps the
  // ORIGINAL owner's kg_id, and the backend conversation-count is owner/ACL-aware
  // when given a full kg_id (see backend #1778). "" for main → self-scoped, as before.
  const activeKgID = useActiveGraphKgID()

  const query = useDittoQuery({
    // Function-form key so a graph switch re-keys (and refetches) the count.
    queryKey: () => memoryCountBaseQueryKey(activeKgID() ?? "__unresolved__"),
    url: (userId) => {
      const kg = activeKgID()
      const suffix = kg && kg !== "main" ? `?kg=${encodeURIComponent(kg)}` : ""
      return `/api/v2/users/${userId}/conversation-count${suffix}`
    },
    schema: ConversationCountResponseSchema,
    enabled: () => activeKgID() !== undefined,
    staleTime: 5 * 1000, // 5 seconds (persisted to IndexedDB)
    refetchOnWindowFocus: false, // Don't refetch if data is cached
    refetchOnMount: true, // Always refetch on mount to avoid stale IndexedDB data
  })

  // Handle real-time updates by invalidating the query
  // Set up event listeners for real-time updates
  createEffect(
    () => user()?.uid,
    (uid) => {
      const handleMemoryUpdate = () => {
        // Prefix match invalidates every graph variant of the count, since the key
        // now carries the active-graph alias before the userId.
        queryClient.invalidateQueries({ queryKey: ["memory-count"] })
      }

      if (uid) {
        return onMemoryUpdated(handleMemoryUpdate)
      }
    }
  )

  // Use getters to maintain SolidJS reactivity
  return {
    get count() {
      if (query.isPending) return 0
      return queryData(query)?.count ?? 0
    },
    get loading() {
      return query.isPending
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
