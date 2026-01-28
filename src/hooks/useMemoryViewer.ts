import { createStore } from "solid-js/store"
import { toast } from "sonner-solid"
import { fetchSingleMemory } from "@/api/getSingleMemory"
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
      const memoryResult = await fetchSingleMemory(pairID)
      setPendingMemory(memoryResult)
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
