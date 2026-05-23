import { useQuery } from "@tanstack/solid-query"
import { getPromptModels } from "@/api/services"
import type { LLMModel } from "@/api/services"
import type { PaginatedLLMModels } from "@/api/schemas/model"
import type { FilterValues } from "@/hooks/useAllServices"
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

/**
 * Fetches all models with simple pagination and provides client-side filtering.
 * Refetches every 15 minutes when the user is active.
 */
export function useModelsSync() {
  const [filters, setFilters] = createSignal<FilterValues>(DEFAULT_FILTERS)

  // Fetch all models with simple pagination
  const query = useQuery(() => ({
    queryKey: ["models", "sync", "all"],
    queryFn: async () => {
      const allModels: LLMModel[] = []
      let page = 1
      let hasMore = true

      while (hasMore) {
        const result = await getPromptModels({
          page,
          pageSize: ALL_MODELS_PAGE_SIZE,
          includeLegacy: true,
        })
        if (result.err) throw result.err

        allModels.push(...(result.ok.items ?? []))
        hasMore = result.ok.nextPage > 0
        page++

        // Safety limit to prevent infinite loops
        if (page > 100) break
      }

      return {
        items: allModels,
        page: 1,
        nextPage: 0,
        prevPage: 0,
        pageSize: allModels.length,
      } satisfies PaginatedLLMModels
    },
    staleTime: REFETCH_INTERVAL_MS,
    refetchInterval: REFETCH_INTERVAL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: 3,
  }))

  // Client-side filtering
  const filteredModels = createMemo(() => {
    const allModels = query.data?.items ?? []
    const activeFilters = filters()

    return allModels.filter((model) => {
      // Search filter
      if (activeFilters.search) {
        const searchLower = activeFilters.search.toLowerCase()
        const nameMatch = model.name.toLowerCase().includes(searchLower)
        const providerMatch = model.provider.toLowerCase().includes(searchLower)
        const familyMatch = model.modelFamilyDisplayName
          ?.toLowerCase()
          .includes(searchLower)
        if (!nameMatch && !providerMatch && !familyMatch) return false
      }

      // Pricing filter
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

      // ZDR filter
      if (activeFilters.zdrOnly && !model.zeroDataRetentionSupported) {
        return false
      }

      // Min context length filter
      if (activeFilters.minContextLength) {
        const minLength = parseInt(activeFilters.minContextLength, 10)
        if (!model.contextLength || model.contextLength < minLength) {
          return false
        }
      }

      // Input modality filter
      if (activeFilters.inputModality) {
        switch (activeFilters.inputModality) {
          case "text":
            // All models support text
            break
          case "image":
            if (model.attachableImageCount === 0) return false
            break
          case "audio":
            if ((model.attachableAudioFiles ?? 0) === 0) return false
            break
        }
      }

      // Vendor filter
      if (activeFilters.vendor) {
        if (
          model.provider.toLowerCase() !== activeFilters.vendor.toLowerCase()
        ) {
          return false
        }
      }

      // Capability filter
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

  // Sort models by release date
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
    // Data
    allModels: () => query.data?.items ?? [],
    filteredModels: sortedModels,

    // Loading states
    isLoading: () => query.isLoading,
    isError: () => query.isError,
    error: () => query.error,

    // Refetch
    refetch: () => query.refetch(),
    isRefetching: () => query.isRefetching,

    // Filters
    filters,
    setFilters,
  }
}
