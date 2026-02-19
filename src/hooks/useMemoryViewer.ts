import { createStore } from "solid-js/store"
import { toast } from "sonner-solid"
import { getMemoryById } from "@/api/memories"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"

/**
 * Hook for viewing memories by fetching and opening them in the memory node viewer.
 * Consolidates duplicated memory fetching logic from MemoryResultCard, SeedMemoriesDisplay,
 * and MarkdownRenderer into a single reusable hook.
 */
export function useMemoryViewer() {
  const [loadingIds, setLoadingIds] = createStore<Record<string, boolean>>({})
  const isLoading = (pairID: string) => loadingIds[pairID] ?? false
  const viewMemory = async (pairID: string) => {
    setLoadingIds(pairID, true)
    try {
      // Use V3 endpoint — same API as the memory network, returns content with migration applied
      const memories = await getMemoryById(pairID)
      // Find the requested memory by ID; fall back to first result
      const memory = memories.find((m) => m.id === pairID) ?? memories[0]
      if (memory) {
        setPendingMemory(memory)
      } else {
        toast.error("Memory not found")
      }
    } catch (error) {
      const errorMessage = `Failed to load memory: ${error}`
      console.error(errorMessage)
      toast.error(errorMessage)
    } finally {
      setLoadingIds(pairID, false)
    }
  }

  return { viewMemory, isLoading }
}
