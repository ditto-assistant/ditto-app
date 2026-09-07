import { EMPTY_MODEL_INDEX, ModelIndexResponseSchema } from "@/api/modelIndex"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const MODEL_INDEX_QUERY_KEY = "modelIndex"

/**
 * The backend model index (`GET /api/v5/models/index`): product lines →
 * families → canonical models with their provider aliases. Drives the quick
 * pick chips, the line view ordering and legacy star-id matching. Falls back
 * to an empty tree so the picker keeps working against an older backend.
 */
export function useModelIndex() {
  return useDittoQuery({
    queryKey: MODEL_INDEX_QUERY_KEY,
    url: "/api/v5/models/index",
    schema: ModelIndexResponseSchema,
    fallback: EMPTY_MODEL_INDEX,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  })
}
