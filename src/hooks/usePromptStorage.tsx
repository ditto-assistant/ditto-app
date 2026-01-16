import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import { debounce } from "perfect-debounce"
import { getPromptDraft, savePromptDraft } from "@/api/userDrafts"
import { useAuth } from "@/hooks/useAuth"

interface PromptData {
  prompt: string
}

export interface PromptStorageData {
  promptData: PromptData | undefined
  isLoading: boolean
  error: Error | null
  savePrompt: (prompt: string) => void
}

/**
 * Hook to manage prompt draft storage with debounced saves.
 * Call directly in ComposeContext or SendMessage.
 * Query only executes when component mounts.
 */
export function usePromptStorage(): PromptStorageData {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const debounceSave = debounce(async (userId: string, prompt: string) => {
    const result = await savePromptDraft(userId, prompt)
    if (result instanceof Error) {
      console.error("Error saving draft:", result)
    }
  }, 300)

  // Query to fetch saved prompt
  const query = useQuery(() => ({
    queryKey: ["promptStorage", user()?.uid],
    queryFn: async () => {
      if (!user()?.uid) throw new Error("No user")
      const result = await getPromptDraft(user()!.uid)
      if (result instanceof Error) {
        // V3 API returns empty string instead of 404, so this shouldn't happen
        // But handle gracefully just in case
        throw result
      }
      return result
    },
    enabled: !!user(),
    staleTime: 60 * 1000, // 60 seconds - prevent refetch while user is typing
    refetchOnMount: false, // Only fetch on initial load, not on remount
    refetchOnReconnect: false, // Don't refetch on reconnect
  }))

  // Mutation to save prompt
  const saveMutation = useMutation(() => ({
    mutationFn: async ({ prompt }: { prompt: string }) => {
      if (!user()?.uid) throw new Error("No user")
      await debounceSave(user()!.uid, prompt)
      return { prompt }
    },
    onSuccess: (data) => {
      queryClient.setQueryData(["promptStorage", user()?.uid], data)
    },
  }))

  // Use getters to maintain SolidJS reactivity
  return {
    get promptData() {
      // Return undefined when not loaded (don't coerce to null)
      // ComposeContext checks `data !== undefined` to know when query has loaded
      return query.data
    },
    get isLoading() {
      return query.isLoading
    },
    get error() {
      return query.error as Error | null
    },
    savePrompt: (prompt: string) => saveMutation.mutate({ prompt }),
  }
}
