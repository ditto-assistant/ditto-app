import { useQuery } from "@tanstack/solid-query"
import { getPromptModelCatalogOrThrow, LLMModel } from "@/api/services"

/**
 * Fetches all prompt models, preferring the v5 catalog and falling back to v4.
 * Single call, no pagination — the catalog is small enough.
 *
 * No fallback: a silent empty fallback would mask transient failures as a
 * successful empty response, blocking solid-query's retry. Errors are allowed
 * to propagate so the UI can show an error state with a retry button.
 */
export function useModelsV4() {
  return useQuery(() => ({
    queryKey: ["modelsV4"],
    queryFn: async () => ({
      families: groupModelsByFamily(await getPromptModelCatalogOrThrow()),
    }),
    staleTime: 5 * 60 * 1000,
    retry: 3,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  }))
}

function groupModelsByFamily(models: LLMModel[]) {
  const families = new Map<
    string,
    { name: string; provider: string; flavors: LLMModel[] }
  >()

  for (const model of models) {
    const key = model.modelFamilyDisplayName || model.displayName
    const existing = families.get(key)
    if (existing) {
      existing.flavors.push(model)
      continue
    }
    families.set(key, {
      name: key,
      provider: model.provider,
      flavors: [model],
    })
  }

  return Array.from(families.values())
}
