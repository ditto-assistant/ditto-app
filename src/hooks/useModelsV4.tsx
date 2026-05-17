import { useInfiniteQuery } from "@tanstack/solid-query"
import { getPromptModels } from "@/api/services"
import type { PaginatedLLMModels } from "@/api/schemas/model"

/**
 * Fetches prompt models in pages.
 * The Settings Models page consumes loaded pages only and explicitly asks for
 * the next page instead of pulling the whole catalog into the browser.
 */
export function usePromptModelsInfinite(pageSize = 50) {
  return useInfiniteQuery<PaginatedLLMModels, Error>(() => ({
    queryKey: ["modelsV5", "infinite", pageSize],
    queryFn: async ({ pageParam = 1 }) => {
      const result = await getPromptModels({
        page: Number(pageParam) || 1,
        pageSize,
      })
      if (result.err) throw result.err
      return result.ok
    },
    initialPageParam: 1,
    getNextPageParam: (lastPage) => lastPage.nextPage || undefined,
    staleTime: 5 * 60 * 1000,
    retry: 3,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  }))
}
