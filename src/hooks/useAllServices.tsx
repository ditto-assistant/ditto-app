import { Accessor, createMemo, createSignal } from "solid-js"
import { LLMModel } from "@/api/services"
import { openRouterModelToLLMModel } from "@/lib/openrouter-models"
import { useOpenRouterModels } from "./useOpenRouterModels"
import { useModelsV4 } from "./useModelsV4"

/**
 * Interface for filter values
 */
export interface FilterValues {
  search: string
  speed: string | null
  pricing: string | null
  imageSupport: boolean
  vendor: string | null
  modelFamily: string | null
}

/**
 * Interface for the return type of useAllServices
 */
interface AllServicesData {
  // Original data (Accessors from createMemo)
  promptModels: Accessor<LLMModel[]>

  // Grouped data by family (Accessors from createMemo)
  groupedPromptModels: Accessor<Record<string, LLMModel[]>>

  // Filtered data (Accessors from createMemo)
  filteredPromptModels: Accessor<LLMModel[]>

  // Loading states (Accessors from createMemo)
  isLoadingPromptModels: Accessor<boolean>

  // Error state and manual refetch — surfaced so the UI can recover from
  // transient fetch failures rather than displaying an empty picker.
  isErrorPromptModels: Accessor<boolean>
  refetchPromptModels: () => void

  // Filter handling (Signal accessors and setters)
  promptFilters: Accessor<FilterValues>
  setPromptFilters: (filters: FilterValues) => void
}

/**
 * Compares two models by their family version in descending order
 */
function compareModelsByFamily<
  T extends { modelFamilyDisplayName?: string; provider: string },
>(a: T, b: T): number {
  const familyA = a.modelFamilyDisplayName || a.provider
  const familyB = b.modelFamilyDisplayName || b.provider

  const versionA = extractVersionNumber(familyA)
  const versionB = extractVersionNumber(familyB)

  if (versionA === versionB) {
    return familyA.localeCompare(familyB)
  }

  return versionB - versionA
}

function extractVersionNumber(modelName: string): number {
  const matches = modelName.match(/\d+(\.\d+)?/)
  return matches ? parseFloat(matches[0]) : 0
}

/**
 * Hook that fetches all models data from the v4 API and provides
 * pre-processed data with filtering, grouping and other data manipulations.
 *
 * Uses the v4 models endpoint which returns all models in a single call,
 * pre-grouped by family — no pagination needed.
 */
export function useAllServices(): AllServicesData {
  const modelsQuery = useModelsV4()
  const openRouterModelsQuery = useOpenRouterModels()

  // Filter states
  const [promptFilters, setPromptFilters] = createSignal<FilterValues>({
    search: "",
    speed: null,
    pricing: null,
    imageSupport: false,
    vendor: null,
    modelFamily: null,
  })

  // Only true while genuinely fetching — `!data` would stay true after a
  // failed fetch and trap the UI in a perpetual spinner.
  const isLoadingPromptModels = createMemo(() => modelsQuery.isLoading)

  const isErrorPromptModels = createMemo(
    () => modelsQuery.isError && !modelsQuery.data
  )

  const refetchPromptModels = () => {
    modelsQuery.refetch()
  }

  // Flatten all families into a flat model list
  const allPromptModels = createMemo(() => {
    if (modelsQuery.isLoading || !modelsQuery.data) return []
    const catalogModels = modelsQuery.data.families.flatMap((f) => f.flavors)
    const openRouterModels = (openRouterModelsQuery.data?.models ?? []).map(
      openRouterModelToLLMModel
    )
    return mergePromptModels(catalogModels, openRouterModels)
  })

  // Group prompt models by family — derived from API's pre-grouped response
  const groupedPromptModels = createMemo(() => {
    const models = allPromptModels()
    if (models.length === 0) return {}

    return models.reduce<Record<string, LLMModel[]>>((acc, model) => {
      const key = model.modelFamilyDisplayName || model.provider
      if (!acc[key]) {
        acc[key] = []
      }
      acc[key].push(model)
      return acc
    }, {})
  })

  // Filter prompt models based on active filters
  const filteredPromptModels = createMemo(() => {
    const models = allPromptModels()
    const filters = promptFilters()
    if (models.length === 0) return []

    let filtered = [...models]

    if (filters.search.trim()) {
      const needle = filters.search.trim().toLowerCase()
      filtered = filtered.filter((model) =>
        [
          model.name,
          model.openrouterName || "",
          model.displayName,
          model.description,
          model.provider,
          model.modelFamilyDisplayName,
          model.modelFlavor,
        ]
          .join(" ")
          .toLowerCase()
          .includes(needle)
      )
    }

    if (filters.pricing === "free") {
      filtered = filtered.filter((model) => {
        return (
          (model.costPerMillionInputTokens === 0 &&
            model.costPerMillionOutputTokens === 0) ||
          model.name.toLowerCase().includes("llama-4")
        )
      })
    } else if (filters.pricing === "premium") {
      filtered = filtered.filter((model) => {
        return (
          (model.costPerMillionInputTokens > 0 ||
            model.costPerMillionOutputTokens > 0) &&
          !model.name.toLowerCase().includes("llama-4")
        )
      })
    }

    if (filters.imageSupport) {
      filtered = filtered.filter((model) => model.attachableImageCount > 0)
    }

    if (filters.vendor) {
      filtered = filtered.filter(
        (model) => model.provider.toLowerCase() === filters.vendor
      )
    }

    if (filters.modelFamily) {
      filtered = filtered.filter(
        (model) =>
          (model.modelFamilyDisplayName || model.provider) ===
          filters.modelFamily
      )
    }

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

    filtered.sort(compareModelsByFamily)

    return filtered
  })

  return {
    promptModels: allPromptModels,
    groupedPromptModels,
    filteredPromptModels,
    isLoadingPromptModels,
    isErrorPromptModels,
    refetchPromptModels,
    promptFilters,
    setPromptFilters,
  }
}

function mergePromptModels(
  catalogModels: LLMModel[],
  openRouterModels: LLMModel[]
) {
  const existing = new Set<string>()
  for (const model of catalogModels) {
    existing.add(model.name)
    if (model.openrouterName) existing.add(model.openrouterName)
  }

  const customModels = openRouterModels.filter((model) => {
    const openRouterName = model.openrouterName || model.name
    return !existing.has(model.name) && !existing.has(openRouterName)
  })

  return [...catalogModels, ...customModels]
}
