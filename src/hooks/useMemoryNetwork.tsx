import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  Accessor,
  createContext,
  createEffect,
  createRoot,
  createSignal,
  JSX,
  Setter,
  useContext,
} from "solid-js"
import { toast } from "sonner-solid"
import { Memory } from "@/api/getMemories"
import { ComprehensivePairDetails, getComprehensivePairDetails } from "@/api/kg"
import { getMemoryById } from "@/api/memories"
import { withScrollPreservation } from "@/lib/scroll-preservation"
import { useAuth } from "@/hooks/useAuth"
import { ModalId, useModal } from "./useModal"

const FIVE_MINUTES_MS = 5 * 60 * 1000

// Query keys for memory network cache management (inlined, no centralized factory needed)
export const MEMORY_NETWORK_KEYS = {
  all: ["memoryNetwork"] as const,
  memories: (memoryId: string) =>
    ["memoryNetwork", "memories", memoryId] as const,
  pairDetails: (pairIds: string[]) =>
    ["memoryNetwork", "pairDetails", ...pairIds.sort()] as const,
}

/** Collect all pair IDs from root + children tree via DFS */
export function collectPairIds(root: Memory, children: Memory[]): string[] {
  const ids = new Set<string>()
  ids.add(root.id)
  const dfs = (m: Memory) => {
    ids.add(m.id)
    if (m.children) m.children.forEach(dfs)
  }
  children.forEach(dfs)
  return Array.from(ids)
}

interface MemoryNetworkContextType {
  // Read-only accessors derived from queries
  memories: Accessor<Memory[]>
  pairDetails: Accessor<Record<string, ComprehensivePairDetails>>
  loading: Accessor<boolean>
  currentRootMemory: Accessor<Memory | null>

  // Sidebar state (for widescreen mode)
  // DesktopLayout reads this to show/hide sidebar
  // showMemoryNetwork sets it to true, collapse button sets it to false
  sidebarOpen: Accessor<boolean>
  setSidebarOpen: Setter<boolean>

  // Actions
  setCurrentRootMemory: Setter<Memory | null>
  fetchMemories: (memory: Memory) => Promise<void>
  deleteMemory: (memoryId: string) => void

  // Query utilities
  refetch: () => void
}

const MemoryNetworkContext = createContext<
  MemoryNetworkContextType | undefined
>(undefined)

export function MemoryNetworkProvider(props: { children: JSX.Element }) {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  const [currentRootMemory, setCurrentRootMemory] = createSignal<Memory | null>(
    null
  )

  // Sidebar open state for widescreen mode. The desktop right rail is a
  // contextual previewer/file browser, so it starts closed.
  const [sidebarOpen, setSidebarOpen] = createSignal(false)

  // Primary query: Fetch memories for a given root memory
  const memoriesQuery = useQuery<
    { memories: Memory[]; pairIds: string[] },
    Error
  >(() => ({
    queryKey: MEMORY_NETWORK_KEYS.memories(currentRootMemory()?.id ?? ""),
    queryFn: async () => {
      const rootMemory = currentRootMemory()
      if (!rootMemory || !user()?.uid) {
        return { memories: [] as Memory[], pairIds: [] as string[] }
      }
      const memoriesResponse = await getMemoryById(rootMemory.id, {
        stripImages: false,
      })
      const fetched = memoriesResponse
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
    queryKey: MEMORY_NETWORK_KEYS.pairDetails(
      memoriesQuery.data?.pairIds ?? []
    ),
    queryFn: async () => {
      const pairIds = memoriesQuery.data?.pairIds
      if (!pairIds || pairIds.length === 0 || !user()?.uid) {
        return {} as Record<string, ComprehensivePairDetails>
      }

      const detailsResp = await getComprehensivePairDetails({
        pairIDs: pairIds,
      })
      if (detailsResp.err) throw detailsResp.err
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

  // Derived state from queries
  const memories = () =>
    memoriesQuery.isPending ? [] : (memoriesQuery.data?.memories ?? [])
  const pairDetails = () =>
    pairDetailsQuery.isPending ? {} : (pairDetailsQuery.data ?? {})

  // Loading state derived from queries
  const loading = () => {
    // Only show loading if we have a root memory set (otherwise we're idle)
    if (!currentRootMemory()) return false
    return memoriesQuery.isPending || pairDetailsQuery.isPending
  }

  // fetchMemories sets the root memory and returns a Promise that resolves when queries complete
  // This maintains backward compatibility with consumers like DesktopLayout that use .catch()
  // Uses reactive tracking instead of polling for efficiency (see solid-query patterns)
  const fetchMemories = (memory: Memory): Promise<void> => {
    setCurrentRootMemory(memory)

    return new Promise((resolve, reject) => {
      // Use createRoot to create a disposable reactive scope
      // The effect inside will re-run when query states change
      createRoot((dispose) => {
        createEffect(() => {
          // Track query states reactively - effect re-runs when these change
          const memPending = memoriesQuery.isPending
          const pairPending = pairDetailsQuery.isPending
          const memError = memoriesQuery.error
          const pairError = pairDetailsQuery.error

          // Only act when queries are no longer pending
          if (!memPending && !pairPending) {
            // Check for errors first
            if (memError) {
              dispose()
              reject(memError)
              return
            }
            if (pairError) {
              dispose()
              reject(pairError)
              return
            }

            // All complete and no errors
            dispose()
            resolve()
          }
        })
      })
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
      queryKey: MEMORY_NETWORK_KEYS.all,
    })
  }

  // Refetch function for manual cache invalidation
  const refetch = () => {
    queryClient.invalidateQueries({
      queryKey: MEMORY_NETWORK_KEYS.all,
    })
  }

  return (
    <MemoryNetworkContext.Provider
      value={{
        memories,
        pairDetails,
        loading,
        currentRootMemory,
        sidebarOpen,
        setSidebarOpen,
        setCurrentRootMemory,
        fetchMemories,
        deleteMemory,
        refetch,
      }}
    >
      {props.children}
    </MemoryNetworkContext.Provider>
  )
}

export function createMemoryNetwork(options?: { optional?: boolean }) {
  const context = useContext(MemoryNetworkContext)
  if (context === undefined) {
    if (options?.optional) {
      // Return a no-op version for use outside the provider (e.g., portals, modals)
      return {
        memories: () => [] as Memory[],
        pairDetails: () => ({}) as Record<string, ComprehensivePairDetails>,
        loading: () => false,
        currentRootMemory: () => null as Memory | null,
        sidebarOpen: () => false,
        setSidebarOpen: (() => {}) as Setter<boolean>,
        setCurrentRootMemory: (() => {}) as Setter<Memory | null>,
        fetchMemories: async (_memory: Memory) => {},
        deleteMemory: (_memoryId: string) => {},
        refetch: () => {},
        showMemoryNetwork: (_message: Memory) => {},
        closeMemoryNetwork: () => {},
      }
    }
    throw new Error(
      "createMemoryNetwork must be used within a MemoryNetworkProvider"
    )
  }
  const { createOpenHandler, createCloseHandler } = useModal()
  const openModal = createOpenHandler(ModalId.memories)
  const closeModal = createCloseHandler(ModalId.memories)

  const showMemoryNetwork = (message: Memory) => {
    try {
      // Check if we're in widescreen mode at click time (one-shot check, NOT reactive)
      const isWidescreen = window.matchMedia("(min-width: 1280px)").matches

      // Set the root memory to display
      context.setCurrentRootMemory(message)

      if (isWidescreen) {
        // Open sidebar in widescreen mode with scroll preservation
        // No-op if already open (SolidJS signals don't trigger when value unchanged)
        withScrollPreservation(() => context.setSidebarOpen(true))
      } else {
        // Open modal in mobile/tablet mode
        openModal()
      }

      // Trigger the data fetch
      context.fetchMemories(message)
    } catch (error: unknown) {
      console.error("Error showing memory network:", error)
      toast.error(
        `Failed to show memory network: ${error instanceof Error ? error.message : "Unknown error"}`
      )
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
