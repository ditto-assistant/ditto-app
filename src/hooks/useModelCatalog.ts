import { createEffect, on } from "solid-js"
import type { LLMModel } from "@/api/services"
import { useAllServices } from "@/hooks/useAllServices"

/**
 * The full prompt-model catalog the unified `ModelPicker` browses, paged in
 * eagerly so lookups by pinned model name (cost projections, display names)
 * see every model without the user scrolling a picker. Shares the TanStack
 * cache with `ModelPicker`, so mounting both costs nothing extra.
 */
export function useModelCatalog() {
  const {
    promptModels,
    isLoadingPromptModels,
    hasNextPromptModels,
    isFetchingNextPromptModels,
    fetchNextPromptModels,
  } = useAllServices()

  createEffect(
    on(
      [hasNextPromptModels, isFetchingNextPromptModels, isLoadingPromptModels],
      ([hasNext, isFetchingNext, isLoading]) => {
        if (!hasNext || isFetchingNext || isLoading) return
        void fetchNextPromptModels()
      }
    )
  )

  const findByName = (name: string): LLMModel | undefined => {
    if (!name) return undefined
    const models = promptModels()
    return (
      models.find((model) => model.name === name) ??
      models.find((model) => model.openrouterName === name)
    )
  }

  return {
    models: promptModels,
    isLoading: isLoadingPromptModels,
    findByName,
  }
}
