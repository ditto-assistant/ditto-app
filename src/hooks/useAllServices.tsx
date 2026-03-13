import { Accessor, createMemo, createSignal } from "solid-js"
import { LLMModel } from "@/api/services"
import { useAutoFetchAllPages } from "@/hooks/utils/queryHelpers"
import { usePromptModelsQuery } from "./useServices"
import { useUser } from "./useUser"

/**
 * Interface for filter values
 */
export interface FilterValues {
  speed: string | null
  pricing: string | null
  imageSupport: boolean
  vendor: string | null
  modelFamily: string | null
}

/**
 * Interface for the return type of useAllServices
 */
export interface AllServicesData {
  // Original data (Accessors from createMemo)
  promptModels: Accessor<LLMModel[]>

  // Grouped data by family (Accessors from createMemo)
  groupedPromptModels: Accessor<Record<string, LLMModel[]>>

  // Filtered data (Accessors from createMemo)
  filteredPromptModels: Accessor<LLMModel[]>

  // Loading states (Accessors from createMemo)
  isLoadingPromptModels: Accessor<boolean>

  // Filter handling (Signal accessors and setters)
  promptFilters: Accessor<FilterValues>
  setPromptFilters: (filters: FilterValues) => void
}

/**
 * Extracts the version number from a model family name
 * For example: "Llama 4" returns 4, "GPT-3.5" returns 3.5
 */
function extractVersionNumber(modelName: string): number {
  const matches = modelName.match(/\d+(\.\d+)?/)
  return matches ? parseFloat(matches[0]) : 0
}

/**
 * Compares two models by their family version in descending order
 */
function compareModelsByFamily<
  T extends { modelFamilyDisplayName?: string; provider: string },
>(a: T, b: T): number {
  const familyA = a.modelFamilyDisplayName || a.provider
  const familyB = b.modelFamilyDisplayName || b.provider

  // Extract version numbers
  const versionA = extractVersionNumber(familyA)
  const versionB = extractVersionNumber(familyB)

  if (versionA === versionB) {
    // If versions are the same, sort alphabetically
    return familyA.localeCompare(familyB)
  }

  // Sort by version in descending order (higher numbers first)
  return versionB - versionA
}

/**
 * Hook that fetches all models data and provides pre-processed data
 * with filtering, grouping and other data manipulations
 */
export function useAllServices(): AllServicesData {
  // We need user data for filtering by subscription tier (unused but kept for future)
  const _userQuery = useUser()
  const promptModels = usePromptModelsQuery()

  // Filter states
  const [promptFilters, setPromptFilters] = createSignal<FilterValues>({
    speed: null,
    pricing: null,
    imageSupport: false,
    vendor: null,
    modelFamily: null,
  })

  // Loading states - use createMemo for reactivity
  const isLoadingPromptModels = createMemo(
    () =>
      promptModels.isLoading ||
      promptModels.isFetchingNextPage ||
      !promptModels.data
  )

  // Get all prompt models by flattening the pages
  // Guard with isLoading to prevent Suspense blocking
  const allPromptModels = createMemo(() => {
    if (promptModels.isLoading || !promptModels.data) return []
    return promptModels.data.pages.flatMap((page) => page?.items ?? [])
  })

  // Automatically fetch all pages when more are available
  useAutoFetchAllPages(promptModels)

  // Group prompt models by model family
  const groupedPromptModels = createMemo(() => {
    const models = allPromptModels()
    if (models.length === 0) return {}

    return models.reduce<Record<string, LLMModel[]>>((acc, model) => {
      // If model has no family, use provider as family
      const family = model.modelFamilyDisplayName || model.provider

      if (!acc[family]) {
        acc[family] = []
      }

      acc[family].push(model)
      return acc
    }, {})
  })

  // Filter prompt models based on active filters
  const filteredPromptModels = createMemo(() => {
    const models = allPromptModels()
    const filters = promptFilters()
    if (models.length === 0) return []

    let filtered = [...models]

    // Filter by price/tier (free/premium)
    if (filters.pricing === "free") {
      filtered = filtered.filter((model) => {
        // Models are free if they have no cost OR if their name contains llama-4
        return (
          (model.costPerMillionInputTokens === 0 &&
            model.costPerMillionOutputTokens === 0) ||
          model.name.toLowerCase().includes("llama-4")
        )
      })
    } else if (filters.pricing === "premium") {
      filtered = filtered.filter((model) => {
        // Models are premium if they have cost AND don't contain llama-4
        return (
          (model.costPerMillionInputTokens > 0 ||
            model.costPerMillionOutputTokens > 0) &&
          !model.name.toLowerCase().includes("llama-4")
        )
      })
    }

    // Filter by image support
    if (filters.imageSupport) {
      filtered = filtered.filter((model) => model.attachableImageCount > 0)
    }

    // Filter by vendor
    if (filters.vendor) {
      filtered = filtered.filter(
        (model) => model.provider.toLowerCase() === filters.vendor
      )
    }

    // Filter by model family
    if (filters.modelFamily) {
      filtered = filtered.filter(
        (model) =>
          (model.modelFamilyDisplayName || model.provider) ===
          filters.modelFamily
      )
    }

    // Filter by speed
    if (filters.speed) {
      const speedMap: Record<string, number[]> = {
        slow: [1, 2],
        medium: [3],
        fast: [4],
        insane: [5, 6, 7, 8, 9, 10],
      }

      filtered = filtered.filter((model) => {
        if (!filters.speed) return true
        return speedMap[filters.speed]?.includes(model.speedLevel) || false
      })
    }

    // Sort models by family version in descending order (newer models first)
    filtered.sort(compareModelsByFamily)

    return filtered
  })

  return {
    // Original data
    promptModels: allPromptModels,

    // Grouped data
    groupedPromptModels,

    // Filtered data
    filteredPromptModels,

    // Loading states
    isLoadingPromptModels,

    // Filter states
    promptFilters,
    setPromptFilters,
  }
}
