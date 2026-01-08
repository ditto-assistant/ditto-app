import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import { debounce } from "perfect-debounce"
import { createContext, JSX, useContext } from "solid-js"
import { getPromptDraft, savePromptDraft } from "@/api/userDrafts"
import { useAuth } from "@/hooks/useAuth"

interface PromptData {
  prompt: string
}

interface PromptStorageContextType {
  promptData: PromptData | null
  isLoading: boolean
  error: Error | null
  savePrompt: (prompt: string) => void
}

const PromptStorageContext = createContext<
  PromptStorageContextType | undefined
>(undefined)

export function usePromptStorage() {
  const context = useContext(PromptStorageContext)
  if (context === undefined) {
    throw new Error(
      "usePromptStorage must be used within a PromptStorageProvider"
    )
  }
  return context
}

export function PromptStorageProvider(props: { children: JSX.Element }) {
  const value = usePromptStorageData()
  return (
    <PromptStorageContext.Provider value={value}>
      {props.children}
    </PromptStorageContext.Provider>
  )
}

function usePromptStorageData(): PromptStorageContextType {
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
      return query.data ?? null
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
