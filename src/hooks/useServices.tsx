import { getPromptModels } from "@/api/services"
import { useAuth } from "@/hooks/useAuth"
import { createPaginatedQuery } from "@/hooks/utils/queryHelpers"

/**
 * Hook to fetch prompt models with pagination support.
 * Call directly in components that need model data.
 * Query only executes when component mounts (not at app startup).
 */
export function usePromptModelsQuery() {
  const { user } = useAuth()
  return createPaginatedQuery(
    "promptModels",
    getPromptModels,
    () => user()?.uid
  )
}

// Re-export type for consumers
export type PromptModelsQuery = ReturnType<typeof usePromptModelsQuery>
