import { OpenRouterModelsResponseSchema } from "@/api/openRouterModels"
import type { OpenRouterModelsResponse } from "@/api/openRouterModels"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { useInfiniteQuery } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import type { OpenRouterModelQueryFilters } from "./useOpenRouterModels"

export function useProviderModelsInfinite(
  provider:
    | "chatgpt"
    | "openai"
    | "anthropic"
    | "chutes"
    | "engy"
    | "instant"
    | "google-ai",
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
        "providerModels",
        provider,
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
          `/api/v5/models/${provider}?${query.toString()}`,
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
