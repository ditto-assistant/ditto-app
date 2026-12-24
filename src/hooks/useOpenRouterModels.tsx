import { queryData } from "@/lib/queryData"
import { OpenRouterModelsResponseSchema } from "@/api/openRouterModels"
import type { OpenRouterModelsResponse } from "@/api/openRouterModels"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { useInfiniteQuery } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"

export interface OpenRouterModelQueryFilters {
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

export function useOpenRouterModelsInfinite(
  pageSize = 50,
  includeLegacy: Accessor<boolean> = () => false,
  filters: Accessor<OpenRouterModelQueryFilters> = () => ({}),
  enabled: Accessor<boolean> = () => true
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
        const query = new URLSearchParams({
          page: String(Number(pageParam) || 1),
          pageSize: String(pageSize),
          includeLegacy: includeLegacy() ? "true" : "false",
          sort: activeFilters.releaseSort || "release_desc",
        })
        const search = activeFilters.search?.trim()
        if (search) query.set("q", search)
        if (
          activeFilters.pricing === "free" ||
          activeFilters.pricing === "paid"
        ) {
          query.set("pricing", activeFilters.pricing)
        }
        if (activeFilters.zdrOnly) query.set("zdr", "true")
        if (activeFilters.teeOnly) query.set("tee", "true")
        if (activeFilters.minContextLength) {
          query.set("minContextLength", activeFilters.minContextLength)
        }
        if (activeFilters.inputModality) {
          query.set("inputModality", activeFilters.inputModality)
        }
        if (activeFilters.vendor) {
          query.set("provider", activeFilters.vendor)
        }
        if (activeFilters.capability) {
          query.set("capability", activeFilters.capability)
        }
        return fetchDittoAPIOrThrow(
          `/api/v5/models/openrouter?${query.toString()}`,
          OpenRouterModelsResponseSchema
        )
      },
      initialPageParam: 1,
      getNextPageParam: (lastPage) => lastPage.nextPage || undefined,
      enabled: !!userId && enabled(),
      staleTime: 5 * 60 * 1000,
      // Plans without manual models are served only what their own keys run,
      // so a list cached before a key changed elsewhere is stale while fresh.
      // Ask again whenever a picker mounts; Solid keeps stale rows visible.
      refetchOnMount: "always",
      retry: 2,
    }
  })
}

export function useOpenRouterModels() {
  const query = useOpenRouterModelsInfinite(50, () => true)

  return {
    get data() {
      if (query.isPending) return undefined
      const firstPage = queryData(query)?.pages[0]
      if (!firstPage) return undefined
      return {
        ...firstPage,
        models: queryData(query)?.pages.flatMap((page) => page.models) ?? [],
      }
    },
    get isLoading() {
      return query.isPending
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
