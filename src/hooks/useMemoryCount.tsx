import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { createContext, createEffect, useContext } from "solid-js"
import {
  ConversationCountResponse,
  getConversationCount,
} from "@/api/userContent"
import { onMemoryUpdated } from "@/lib/memoryEvents"
import { useAuth } from "./useAuth"

const ONE_HOUR_MS = 1000 * 60 * 60

interface MemoryCountContextValue {
  count: number
  loading: boolean
  error: string | null
  refetch: () => void
}

const MemoryCountContext = createContext<MemoryCountContextValue | undefined>(
  undefined
)

export function createMemoryCount(): MemoryCountContextValue {
  const context = useContext(MemoryCountContext)
  if (context === undefined) {
    throw new Error(
      "createMemoryCount must be used within a MemoryCountProvider"
    )
  }
  return context
}

interface MemoryCountProviderProps {
  children: import("solid-js").JSX.Element
}

export function MemoryCountProvider(props: MemoryCountProviderProps) {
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
    staleTime: ONE_HOUR_MS, // 1 hour cache (persisted to IndexedDB)
    gcTime: ONE_HOUR_MS,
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

  // Use getters to maintain reactivity - solid-query properties are reactive
  const contextValue: MemoryCountContextValue = {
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

  return (
    <MemoryCountContext.Provider value={contextValue}>
      {props.children}
    </MemoryCountContext.Provider>
  )
}
