import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { debounce } from "perfect-debounce"
import { z } from "zod"
import { savePromptDraft } from "@/api/userDrafts"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"

interface PromptStorageData {
  promptData: { prompt: string } | undefined
  isLoading: boolean
  error: Error | null
  savePrompt: (prompt: string) => void
}

const UserDraftSchema = z.object({ prompt: z.string() })

/**
 * Hook to manage prompt draft storage with debounced saves.
 * Call directly in ComposeContext or SendMessage.
 * Query only executes when component mounts.
 */
export function usePromptStorage(): PromptStorageData {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const debounceSave = debounce(async (prompt: string) => {
    const result = await savePromptDraft(prompt)
    if (result.err) {
      console.error("Error saving draft:", result.err)
    }
  }, 300)

  // Query to fetch saved prompt using useDittoQuery
  const query = useDittoQuery({
    queryKey: "promptStorage",
    url: (userId) => `/api/v3/users/${userId}/drafts`,
    schema: UserDraftSchema,
    staleTime: 60 * 1000, // 60 seconds - prevent refetch while user is typing
    refetchOnMount: false, // Only fetch on initial load, not on remount
  })

  // Mutation to save prompt
  const saveMutation = useMutation(() => ({
    mutationFn: async ({ prompt }: { prompt: string }) => {
      await debounceSave(prompt)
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
      if (query.isLoading || query.isPending) return undefined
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
