import { useQuery } from "@tanstack/solid-query"
import { fetchOpenRouterModelsPage } from "@/api/openRouterModelsSync"
import type { LLMModel } from "@/api/services"
import type { FilterValues } from "@/hooks/useAllServices"
import { useAuth } from "@/hooks/useAuth"
import { openRouterModelToLLMModel } from "@/lib/openrouter-models"
import { createMemo, createSignal } from "solid-js"

const DEFAULT_FILTERS: FilterValues = {
  search: "",
  speed: null,
  pricing: null,
  imageSupport: false,
  audioSupport: false,
  zdrOnly: false,
  minContextLength: null,
  inputModality: null,
  releaseSort: "release_desc",
  vendor: null,
  modelFamily: null,
  capability: null,
}

const ALL_MODELS_PAGE_SIZE = 100
const REFETCH_INTERVAL_MS = 15 * 60 * 1000 // 15 minutes
const SYNC_GC_TIME_MS = 60 * 60 * 1000 // 1 hour — keep catalog in memory for persist

export const OPENROUTER_MODELS_SYNC_QUERY_KEY = [
  "models",
  "sync",
  "openrouter",
  "catalog",
] as const

export interface ModelsSyncCatalog {
  models: LLMModel[]
  syncedAt: number
}

/**
 * Downloads the full OpenRouter catalog with pagination, stores it in TanStack
 * Query (persisted to IndexedDB via PersistQueryClientProvider), and filters locally.
 */
export function useModelsSync() {
  const { user } = useAuth()
  const [filters, setFilters] = createSignal<FilterValues>(DEFAULT_FILTERS)

  const query = useQuery(() => ({
    queryKey: [...OPENROUTER_MODELS_SYNC_QUERY_KEY, user()?.uid ?? "anonymous"],
    queryFn: async (): Promise<ModelsSyncCatalog> => {
      const allModels: LLMModel[] = []
      let page = 1
      let hasMore = true

      while (hasMore) {
        const response = await fetchOpenRouterModelsPage({
          page,
          pageSize: ALL_MODELS_PAGE_SIZE,
          includeLegacy: true,
        })

        allModels.push(...response.models.map(openRouterModelToLLMModel))
        hasMore = response.nextPage > 0
        page++

        if (page > 100) break
      }

      return {
        models: allModels,
        syncedAt: Date.now(),
      }
    },
    enabled: !!user()?.uid,
    staleTime: REFETCH_INTERVAL_MS,
    gcTime: SYNC_GC_TIME_MS,
    refetchInterval: REFETCH_INTERVAL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: 3,
  }))

  const filteredModels = createMemo(() => {
    const allModels = query.data?.models ?? []
    const activeFilters = filters()

    return allModels.filter((model) => {
      if (activeFilters.search) {
        const searchLower = activeFilters.search.toLowerCase()
        const nameMatch = model.name.toLowerCase().includes(searchLower)
        const providerMatch = model.provider.toLowerCase().includes(searchLower)
        const familyMatch = model.modelFamilyDisplayName
          ?.toLowerCase()
          .includes(searchLower)
        if (!nameMatch && !providerMatch && !familyMatch) return false
      }

      if (activeFilters.pricing === "free") {
        if (
          model.costPerMillionInputTokens !== 0 ||
          model.costPerMillionOutputTokens !== 0
        ) {
          return false
        }
      } else if (activeFilters.pricing === "paid") {
        if (
          model.costPerMillionInputTokens === 0 &&
          model.costPerMillionOutputTokens === 0
        ) {
          return false
        }
      }

      if (activeFilters.zdrOnly && !model.zeroDataRetentionSupported) {
        return false
      }

      if (activeFilters.minContextLength) {
        const minLength = parseInt(activeFilters.minContextLength, 10)
        if (!model.contextLength || model.contextLength < minLength) {
          return false
        }
      }

      if (activeFilters.inputModality) {
        switch (activeFilters.inputModality) {
          case "text":
            break
          case "image":
            if (model.attachableImageCount === 0) return false
            break
          case "audio":
            if ((model.attachableAudioFiles ?? 0) === 0) return false
            break
        }
      }

      if (activeFilters.vendor) {
        if (
          model.provider.toLowerCase() !== activeFilters.vendor.toLowerCase()
        ) {
          return false
        }
      }

      if (activeFilters.capability) {
        switch (activeFilters.capability) {
          case "free":
            if (
              model.costPerMillionInputTokens !== 0 ||
              model.costPerMillionOutputTokens !== 0
            ) {
              return false
            }
            break
          case "recommended":
            if (!model.recommended) return false
            break
          case "image":
            if (model.attachableImageCount === 0) return false
            break
          case "audio":
            if ((model.attachableAudioFiles ?? 0) === 0) return false
            break
          case "reasoning":
            if ((model.maxReasoningLevel ?? 0) === 0) return false
            break
          case "zero_data_retention":
            if (!model.zeroDataRetentionSupported) return false
            break
        }
      }

      return true
    })
  })

  const sortedModels = createMemo(() => {
    const models = filteredModels()
    const sortOrder = filters().releaseSort
    const direction = sortOrder === "release_asc" ? 1 : -1

    return [...models].sort((a, b) => {
      const aTs = a.releaseTimestamp
      const bTs = b.releaseTimestamp
      if (aTs == null && bTs == null) return 0
      if (aTs == null) return 1
      if (bTs == null) return -1
      if (aTs === bTs) return 0
      return aTs < bTs ? -direction : direction
    })
  })

  return {
    allModels: () => query.data?.models ?? [],
    filteredModels: sortedModels,
    syncedAt: () => query.data?.syncedAt,

    isLoading: () => query.isLoading,
    isError: () => query.isError,
    error: () => query.error,

    refetch: () => query.refetch(),
    isRefetching: () => query.isRefetching,

    filters,
    setFilters,
  }
}
