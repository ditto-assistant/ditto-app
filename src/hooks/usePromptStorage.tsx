import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { debounce } from "perfect-debounce"
import { Accessor } from "solid-js"
import {
  agentDraftsEnabled,
  savePromptDraft,
  UserDraftSchema,
} from "@/api/userDrafts"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"

interface PromptStorageData {
  promptData: { prompt: string } | undefined
  isLoading: boolean
  error: Error | null
  savePrompt: (prompt: string) => void
}

/**
 * Hook to manage prompt draft storage with debounced saves.
 * Call directly in ComposeContext or SendMessage.
 * Query only executes when component mounts.
 */
export function usePromptStorage(
  agentId: Accessor<string> = () => "main"
): PromptStorageData {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const debounceSave = debounce(async (prompt: string) => {
    const result = await savePromptDraft(prompt, agentId())
    if (result.err) {
      if (import.meta.env.DEV) {
        console.warn("Error saving draft:", result.err)
      }
    }
  }, 300)

  // Query to fetch saved prompt using useDittoQuery
  const query = useDittoQuery({
    queryKey: ["promptStorage", agentId()],
    url: (userId) =>
      agentId() === "main"
        ? `/api/v3/users/${userId}/drafts`
        : `/api/v5/agents/${encodeURIComponent(agentId())}/draft`,
    schema: UserDraftSchema,
    enabled: () => agentId() === "main" || agentDraftsEnabled(),
    fallback: {
      agentID: agentId(),
      prompt: "",
      metadata: {},
      updatedAt: "",
    },
    staleTime: 60 * 1000, // 60 seconds - prevent refetch while user is typing
    refetchOnMount: false, // Only fetch on initial load, not on remount
    retry: false,
  })

  // Mutation to save prompt
  const saveMutation = useMutation(() => ({
    mutationFn: async ({ prompt }: { prompt: string }) => {
      await debounceSave(prompt)
      return { agentID: agentId(), prompt, metadata: {}, updatedAt: "" }
    },
    onSuccess: (data) => {
      queryClient.setQueryData(["promptStorage", agentId(), user()?.uid], data)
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
