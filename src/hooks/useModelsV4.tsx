import { useDittoQuery } from "@/lib/useDittoQuery"
import { ModelsV4ResponseSchema } from "@/api/v4/models"

/**
 * Fetches all prompt models from the v4 API, pre-grouped by family.
 * Single call, no pagination — the catalog is small enough.
 */
export function useModelsV4() {
  return useDittoQuery({
    queryKey: "modelsV4",
    url: "/api/v4/models",
    schema: ModelsV4ResponseSchema,
    requiresAuth: false,
    staleTime: 5 * 60 * 1000,
    fallback: { families: [] },
  })
}
