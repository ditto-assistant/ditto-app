import { useContext, createContext } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { useAuth } from "@/hooks/useAuth"
import { savePromptDraft, getPromptDraft } from "@/api/userDrafts"
import { debounce } from "perfect-debounce"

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

export function PromptStorageProvider({
  children,
}: {
  children: React.ReactNode
}) {
  const value = usePromptStorageData()
  return (
    <PromptStorageContext.Provider value={value}>
      {children}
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
  }, 1500)

  // Query to fetch saved prompt
  const query = useQuery({
    queryKey: ["promptStorage", user?.uid],
    queryFn: async () => {
      if (!user?.uid) throw new Error("No user")
      const result = await getPromptDraft(user.uid)
      if (result instanceof Error) {
        // V3 API returns empty string instead of 404, so this shouldn't happen
        // But handle gracefully just in case
        throw result
      }
      return result
    },
    enabled: !!user,
    staleTime: 60 * 1000, // 60 seconds - prevent refetch while user is typing
    refetchOnMount: false, // Only fetch on initial load, not on remount
    refetchOnReconnect: false, // Don't refetch on reconnect
  })

  // Mutation to save prompt
  const saveMutation = useMutation({
    mutationFn: async ({ prompt }: { prompt: string }) => {
      if (!user?.uid) throw new Error("No user")
      await debounceSave(user.uid, prompt)
      return { prompt }
    },
    onSuccess: (data) => {
      queryClient.setQueryData(["promptStorage", user?.uid], data)
    },
  })

  return {
    promptData: query.data ?? null,
    isLoading: query.isLoading,
    error: query.error as Error | null,
    savePrompt: (prompt: string) => saveMutation.mutate({ prompt }),
  }
}
