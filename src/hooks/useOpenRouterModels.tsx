import { OpenRouterModelsResponseSchema } from "@/api/openRouterModels"
import type { OpenRouterModelsResponse } from "@/api/openRouterModels"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { useInfiniteQuery } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"

export function useOpenRouterModelsInfinite(
  pageSize = 50,
  includeLegacy: Accessor<boolean> = () => false
) {
  const { user } = useAuth()

  return useInfiniteQuery<OpenRouterModelsResponse, Error>(() => {
    const userId = user()?.uid
    return {
      queryKey: [
        "openRouterModels",
        "infinite",
        userId,
        pageSize,
        includeLegacy(),
      ],
      queryFn: async ({ pageParam = 1 }) => {
        const query = new URLSearchParams({
          page: String(Number(pageParam) || 1),
          pageSize: String(pageSize),
          includeLegacy: includeLegacy() ? "true" : "false",
        })
        return fetchDittoAPIOrThrow(
          `/api/v5/models/openrouter?${query.toString()}`,
          OpenRouterModelsResponseSchema
        )
      },
      initialPageParam: 1,
      getNextPageParam: (lastPage) => lastPage.nextPage || undefined,
      enabled: !!userId,
      staleTime: 5 * 60 * 1000,
      retry: 2,
    }
  })
}

export function useOpenRouterModels() {
  const query = useOpenRouterModelsInfinite(50, () => true)

  return {
    get data() {
      if (query.isLoading || query.isPending) return undefined
      const firstPage = query.data?.pages[0]
      if (!firstPage) return undefined
      return {
        ...firstPage,
        models: query.data?.pages.flatMap((page) => page.models) ?? [],
      }
    },
    get isLoading() {
      return query.isLoading
    },
    get isError() {
      return query.isError
    },
    get error() {
      return query.error
    },
    refetch: () => query.refetch(),
  }
}
