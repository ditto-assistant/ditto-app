import { useDittoQuery } from "@/lib/useDittoQuery"
import { ModelsV4ResponseSchema } from "@/api/v4/models"

/**
 * Fetches all prompt models from the v4 API, pre-grouped by family.
 * Single call, no pagination — the catalog is small enough.
 *
 * No fallback: a silent empty fallback would mask transient failures as a
 * successful empty response, blocking solid-query's retry. Errors are allowed
 * to propagate so the UI can show an error state with a retry button.
 */
export function useModelsV4() {
  return useDittoQuery({
    queryKey: "modelsV4",
    url: "/api/v4/models",
    schema: ModelsV4ResponseSchema,
    requiresAuth: false,
    staleTime: 5 * 60 * 1000,
    retry: 3,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  })
}
