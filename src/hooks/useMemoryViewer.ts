import { createSignal } from "solid-js"
import { toast } from "sonner-solid"
import { fetchSingleMemory } from "@/api/getSingleMemory"
import { useAuth } from "@/hooks/useAuth"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"

/**
 * Hook for viewing memories by fetching and opening them in the memory node viewer.
 * Consolidates duplicated memory fetching logic from MemoryResultCard, SeedMemoriesDisplay,
 * and MarkdownRenderer into a single reusable hook.
 */
export function useMemoryViewer() {
  const { user } = useAuth()
  const [loadingIds, setLoadingIds] = createSignal<Set<string>>(new Set())

  const isLoading = (pairID: string) => loadingIds().has(pairID)

  const viewMemory = async (pairID: string) => {
    const currentUser = user()
    if (!currentUser?.uid) {
      toast.error("You must be logged in to view memories")
      return
    }

    setLoadingIds((prev) => new Set(prev).add(pairID))
    try {
      const memoryResult = await fetchSingleMemory(currentUser.uid, pairID)
      if (memoryResult.err) {
        toast.error(memoryResult.err)
        console.error(memoryResult.err)
        return
      }
      if (memoryResult.ok) {
        setPendingMemory(memoryResult.ok)
      }
    } catch (error) {
      console.error("Error fetching memory:", error)
      const errorMessage =
        error instanceof Error ? error.message : "Failed to load memory"
      toast.error(errorMessage)
    } finally {
      setLoadingIds((prev) => {
        const next = new Set(prev)
        next.delete(pairID)
        return next
      })
    }
  }

  return { viewMemory, isLoading }
}
