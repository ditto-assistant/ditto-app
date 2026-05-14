import { OpenRouterModelsResponseSchema } from "@/api/openRouterModels"
import { useDittoQuery } from "@/lib/useDittoQuery"

export function useOpenRouterModels() {
  return useDittoQuery({
    queryKey: "openRouterModels",
    url: "/api/v5/models/openrouter",
    schema: OpenRouterModelsResponseSchema,
    requiresAuth: false,
    staleTime: 5 * 60 * 1000,
    retry: 2,
  })
}
