import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  Accessor,
  createContext,
  createEffect,
  createSignal,
  JSX,
  useContext,
} from "solid-js"
import { toast } from "sonner-solid"
import { Memory } from "@/api/getMemories"
import { ComprehensivePairDetails, getComprehensivePairDetails } from "@/api/kg"
import { getMemoryById } from "@/api/memories"
import { queryKeys } from "@/lib/queryKeys"
import { useAuth } from "./useAuth"
import { useModal } from "./useModal"

const FIVE_MINUTES_MS = 5 * 60 * 1000

interface MemoryNetworkContextType {
  // Read-only accessors derived from queries
  memories: Accessor<Memory[]>
  pairDetails: Accessor<Record<string, ComprehensivePairDetails>>
  loading: Accessor<boolean>
  currentRootMemory: Accessor<Memory | null>

  // Actions
  setCurrentRootMemory: (memory: Memory | null) => void
  fetchMemories: (memory: Memory) => Promise<void> // Kept async for backward compatibility
  deleteMemory: (memoryId: string) => void

  // Query utilities (optional - for advanced use cases)
  refetch: () => void

  // Legacy setters kept for backward compatibility with DesktopLayout
  setLoading: (loading: boolean) => void
}

const MemoryNetworkContext = createContext<
  MemoryNetworkContextType | undefined
>(undefined)

export function MemoryNetworkProvider(props: { children: JSX.Element }) {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  // Manual loading override for external control (DesktopLayout uses this)
  const [loadingOverride, setLoadingOverride] = createSignal<boolean | null>(
    null
  )

  const [currentRootMemory, setCurrentRootMemory] = createSignal<Memory | null>(
    null
  )

  function collectPairIds(root: Memory, children: Memory[]): string[] {
    const ids = new Set<string>()
    ids.add(root.id)
    const dfs = (m: Memory) => {
      ids.add(m.id)
      if (m.children) m.children.forEach(dfs)
    }
    children.forEach(dfs)
    return Array.from(ids)
  }

  // Primary query: Fetch memories for a given root memory
  const memoriesQuery = useQuery<
    { memories: Memory[]; pairIds: string[] },
    Error
  >(() => ({
    queryKey: queryKeys.memoryNetwork.memories(currentRootMemory()?.id ?? ""),
    queryFn: async () => {
      const rootMemory = currentRootMemory()
      if (!rootMemory || !user()?.uid) {
        return { memories: [] as Memory[], pairIds: [] as string[] }
      }

      const memoriesResponse = await getMemoryById(user()!.uid, rootMemory.id, {
        stripImages: false,
      })
      if (memoriesResponse.err) throw new Error(memoriesResponse.err)

      const fetched = memoriesResponse.ok || []
      const allPairIds = collectPairIds(rootMemory, fetched)

      return { memories: fetched, pairIds: allPairIds }
    },
    enabled: !!currentRootMemory()?.id && !!user()?.uid,
    staleTime: FIVE_MINUTES_MS,
  }))

  // Dependent query: Fetch pair details after memories load
  const pairDetailsQuery = useQuery<
    Record<string, ComprehensivePairDetails>,
    Error
  >(() => ({
    queryKey: queryKeys.memoryNetwork.pairDetails(
      memoriesQuery.data?.pairIds ?? []
    ),
    queryFn: async () => {
      const pairIds = memoriesQuery.data?.pairIds
      if (!pairIds || pairIds.length === 0 || !user()?.uid) {
        return {} as Record<string, ComprehensivePairDetails>
      }

      const detailsResp = await getComprehensivePairDetails({
        userID: user()!.uid,
        pairIDs: pairIds,
      })
      if (detailsResp.err) throw new Error(detailsResp.err)
      return detailsResp.ok || {}
    },
    enabled: !!memoriesQuery.data?.pairIds?.length && !!user()?.uid,
    staleTime: FIVE_MINUTES_MS,
  }))

  // Error handling via effect
  createEffect(() => {
    const memError = memoriesQuery.error
    const pairError = pairDetailsQuery.error

    if (memError) {
      console.error("Error fetching memories:", memError)
      toast.error(`Failed to load memory network: ${memError.message}`)
    }
    if (pairError) {
      console.error("Error fetching pair details:", pairError)
      toast.error(`Failed to load pair details: ${pairError.message}`)
    }
  })

  // Clear loading override when queries finish
  createEffect(() => {
    const isQueryLoading = memoriesQuery.isPending || pairDetailsQuery.isPending
    if (!isQueryLoading && loadingOverride() !== null) {
      setLoadingOverride(null)
    }
  })

  // Derived state from queries
  const memories = () => memoriesQuery.data?.memories ?? []
  const pairDetails = () => pairDetailsQuery.data ?? {}

  // Loading combines query states with manual override
  const loading = () => {
    const override = loadingOverride()
    if (override !== null) return override
    // Only show loading if we have a root memory set (otherwise we're idle)
    if (!currentRootMemory()) return false
    return memoriesQuery.isPending || pairDetailsQuery.isPending
  }

  // fetchMemories sets the root memory and returns a Promise that resolves when queries complete
  // This maintains backward compatibility with consumers like DesktopLayout that use .catch()
  const fetchMemories = async (memory: Memory): Promise<void> => {
    setCurrentRootMemory(memory)

    // Wait for both queries to complete by polling their status
    // This is necessary because solid-query's queries are reactive
    return new Promise((resolve, reject) => {
      const checkComplete = () => {
        // If we're still loading, check again
        if (memoriesQuery.isPending || pairDetailsQuery.isPending) {
          setTimeout(checkComplete, 50)
          return
        }

        // Check for errors
        if (memoriesQuery.error) {
          reject(memoriesQuery.error)
          return
        }
        if (pairDetailsQuery.error) {
          reject(pairDetailsQuery.error)
          return
        }

        // All complete and no errors
        resolve()
      }

      // Start checking after a brief delay to let queries initialize
      setTimeout(checkComplete, 10)
    })
  }

  // Delete memory with cache invalidation
  const deleteMemory = (memoryId: string) => {
    if (currentRootMemory()?.id === memoryId) {
      // Clear root memory - this will disable queries
      setCurrentRootMemory(null)
    }

    // Invalidate the memory network cache to force refetch
    queryClient.invalidateQueries({
      queryKey: queryKeys.memoryNetwork.all,
    })
  }

  // Refetch function for manual cache invalidation
  const refetch = () => {
    queryClient.invalidateQueries({
      queryKey: queryKeys.memoryNetwork.all,
    })
  }

  // setLoading for backward compatibility with DesktopLayout
  const setLoading = (value: boolean) => {
    setLoadingOverride(value)
  }

  return (
    <MemoryNetworkContext.Provider
      value={{
        memories,
        pairDetails,
        loading,
        currentRootMemory,
        setCurrentRootMemory,
        fetchMemories,
        deleteMemory,
        refetch,
        setLoading,
      }}
    >
      {props.children}
    </MemoryNetworkContext.Provider>
  )
}

export function createMemoryNetwork() {
  const context = useContext(MemoryNetworkContext)
  if (context === undefined) {
    throw new Error(
      "createMemoryNetwork must be used within a MemoryNetworkProvider"
    )
  }
  const { createOpenHandler, createCloseHandler } = useModal()
  const openModal = createOpenHandler("memoryNetwork")
  const closeModal = createCloseHandler("memoryNetwork")

  const showMemoryNetwork = (message: Memory) => {
    try {
      // Check if we're in widescreen mode at click time (one-shot check, NOT reactive)
      // Uses matchMedia to avoid scrollbar width inconsistencies with window.innerWidth
      const isWidescreen = window.matchMedia("(min-width: 1280px)").matches

      // Set loading and set root memory immediately
      context.setLoading(true)
      context.setCurrentRootMemory(message)

      // Only open modal if not in widescreen mode (widescreen shows sidebar instead)
      if (!isWidescreen) {
        openModal()
      }

      // fetchMemories now just triggers the query by setting the root memory
      // The query will handle the actual fetching
      context.fetchMemories(message)
    } catch (error: unknown) {
      console.error("Error showing memory network:", error)
      toast.error(
        `Failed to show memory network: ${error instanceof Error ? error.message : "Unknown error"}`
      )
      // Ensure loading is stopped on error
      context.setLoading(false)
    }
  }

  return {
    ...context,
    showMemoryNetwork,
    closeMemoryNetwork: closeModal,
  }
}

// Export as useMemoryNetwork for backward compatibility
export const useMemoryNetwork = createMemoryNetwork
