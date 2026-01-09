import {
  Accessor,
  createContext,
  createSignal,
  JSX,
  useContext,
} from "solid-js"
import { toast } from "sonner-solid"
import { Memory } from "@/api/getMemories"
import {
  ComprehensivePairDetails,
  getComprehensivePairDetailsV1,
} from "@/api/kg"
import { getMemoryById } from "@/api/memories"
import { waitForAuthReady } from "@/lib/fetch"
import { useModal } from "./useModal"

// Recursively filter out a memory by ID from a memories array
const filterMemoryById = (memories: Memory[], idToRemove: string): Memory[] => {
  return memories
    .filter((memory) => memory.id !== idToRemove)
    .map((memory) => {
      if (memory.children && memory.children.length > 0) {
        return {
          ...memory,
          children: filterMemoryById(memory.children, idToRemove),
        }
      }
      return memory
    })
}

interface MemoryNetworkContextType {
  memories: Accessor<Memory[]>
  setMemories: (memories: Memory[] | ((prev: Memory[]) => Memory[])) => void
  currentRootMemory: Accessor<Memory | null>
  setCurrentRootMemory: (memory: Memory | null) => void
  loading: Accessor<boolean>
  setLoading: (loading: boolean) => void
  fetchMemories: (memory: Memory) => Promise<void>
  deleteMemory: (memoryId: string) => void
  pairDetails: Accessor<Record<string, ComprehensivePairDetails>>
}

const MemoryNetworkContext = createContext<
  MemoryNetworkContextType | undefined
>(undefined)

export function MemoryNetworkProvider(props: { children: JSX.Element }) {
  const [memories, setMemories] = createSignal<Memory[]>([])
  const [loading, setLoading] = createSignal(false)
  const [currentRootMemory, setCurrentRootMemory] = createSignal<Memory | null>(
    null
  )
  const [pairDetails, setPairDetails] = createSignal<
    Record<string, ComprehensivePairDetails>
  >({})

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

  return (
    <MemoryNetworkContext.Provider
      value={{
        memories,
        setMemories,
        currentRootMemory,
        setCurrentRootMemory,
        loading,
        setLoading,
        pairDetails,
        deleteMemory: (memoryId: string) => {
          setMemories((prevMemories) =>
            filterMemoryById(prevMemories, memoryId)
          )
          if (currentRootMemory()?.id === memoryId) {
            setCurrentRootMemory(null)
            setMemories([])
            setPairDetails({})
          }
        },
        fetchMemories: async (memory) => {
          try {
            // Don't set loading here - it's already set by showMemoryNetwork
            setCurrentRootMemory(memory)

            const user = await waitForAuthReady()
            if (!user) throw new Error("User not authenticated")

            // Use the V3 GET endpoint for pairID lookup (browser cacheable)
            const memoriesResponse = await getMemoryById(user.uid, memory.id, {
              stripImages: false,
            })
            if (memoriesResponse.err) throw new Error(memoriesResponse.err)

            const fetched = memoriesResponse.ok || []
            setMemories(fetched)

            const allPairIds = collectPairIds(memory, fetched)
            if (allPairIds.length > 0) {
              const detailsResp = await getComprehensivePairDetailsV1({
                userID: user.uid,
                pairIDs: allPairIds,
              })
              if (detailsResp.err) throw new Error(detailsResp.err)
              setPairDetails(detailsResp.ok || {})
            } else {
              setPairDetails({})
            }
          } catch (error: unknown) {
            console.error("Error fetching memories:", error)
            toast.error(
              `Failed to load memory network: ${error instanceof Error ? error.message : "Unknown error"}`
            )
            setMemories([])
            setPairDetails({})
          } finally {
            setLoading(false)
          }
        },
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

  const showMemoryNetwork = async (message: Memory) => {
    try {
      // Check if we're in widescreen mode using matchMedia (same as useMediaQuery)
      // This avoids scrollbar width inconsistencies with window.innerWidth
      const isWidescreen = window.matchMedia("(min-width: 1280px)").matches

      // Set loading and set root memory immediately
      context.setLoading(true)
      context.setCurrentRootMemory(message)

      // Only open modal if not in widescreen mode (widescreen shows sidebar instead)
      if (!isWidescreen) {
        openModal()
      }

      // Fetch data in background
      await context.fetchMemories(message)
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
