import { useInfiniteQuery } from "@tanstack/solid-query"
import { getPromptModels } from "@/api/services"
import type { PaginatedLLMModels } from "@/api/schemas/model"
import type { Accessor } from "solid-js"

export interface PromptModelQueryFilters {
  search?: string
  pricing?: string | null
  zdrOnly?: boolean
  teeOnly?: boolean
  minContextLength?: string | null
  inputModality?: string | null
  releaseSort?: string | null
  vendor?: string | null
  capability?: string | null
}

/**
 * Fetches prompt models in pages.
 * The Settings Models page consumes loaded pages only and explicitly asks for
 * the next page instead of pulling the whole catalog into the browser.
 */
export function usePromptModelsInfinite(
  pageSize = 50,
  includeLegacy: Accessor<boolean> = () => false,
  filters: Accessor<PromptModelQueryFilters> = () => ({}),
  enabled: Accessor<boolean> = () => true
) {
  return useInfiniteQuery<PaginatedLLMModels, Error>(() => ({
    queryKey: [
      "modelsV5",
      "infinite",
      pageSize,
      includeLegacy(),
      filters().search?.trim() ?? "",
      filters().pricing ?? "",
      filters().zdrOnly === true,
      filters().teeOnly === true,
      filters().minContextLength ?? "",
      filters().inputModality ?? "",
      filters().releaseSort ?? "release_desc",
      filters().vendor ?? "",
      filters().capability ?? "",
    ],
    queryFn: async ({ pageParam = 1 }) => {
      const activeFilters = filters()
      const result = await getPromptModels({
        page: Number(pageParam) || 1,
        pageSize,
        includeLegacy: includeLegacy(),
        search: activeFilters.search,
        pricing: activeFilters.pricing,
        zdrOnly: activeFilters.zdrOnly,
        teeOnly: activeFilters.teeOnly,
        minContextLength: activeFilters.minContextLength,
        inputModality: activeFilters.inputModality,
        releaseSort: activeFilters.releaseSort,
        vendor: activeFilters.vendor,
        capability: activeFilters.capability,
      })
      if (result.err) throw result.err
      return result.ok
    },
    initialPageParam: 1,
    getNextPageParam: (lastPage) => lastPage.nextPage || undefined,
    enabled: enabled(),
    staleTime: 5 * 60 * 1000,
    retry: 3,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  }))
}
