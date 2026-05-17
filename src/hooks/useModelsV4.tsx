import { useInfiniteQuery } from "@tanstack/solid-query"
import { getPromptModels } from "@/api/services"
import type { PaginatedLLMModels } from "@/api/schemas/model"
import type { Accessor } from "solid-js"

/**
 * Fetches prompt models in pages.
 * The Settings Models page consumes loaded pages only and explicitly asks for
 * the next page instead of pulling the whole catalog into the browser.
 */
export function usePromptModelsInfinite(
  pageSize = 50,
  includeLegacy: Accessor<boolean> = () => false
) {
  return useInfiniteQuery<PaginatedLLMModels, Error>(() => ({
    queryKey: ["modelsV5", "infinite", pageSize, includeLegacy()],
    queryFn: async ({ pageParam = 1 }) => {
      const result = await getPromptModels({
        page: Number(pageParam) || 1,
        pageSize,
        includeLegacy: includeLegacy(),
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
