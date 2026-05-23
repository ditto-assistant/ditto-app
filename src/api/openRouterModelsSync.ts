import {
  type OpenRouterModelsResponse,
  OpenRouterModelsResponseSchema,
} from "@/api/openRouterModels"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export interface OpenRouterModelsPageParams {
  page: number
  pageSize: number
  includeLegacy?: boolean
}

/**
 * Fetches one page of the OpenRouter model catalog without server-side filters.
 * Used by the client sync engine to download the full catalog for local filtering.
 */
export async function fetchOpenRouterModelsPage(
  params: OpenRouterModelsPageParams
): Promise<OpenRouterModelsResponse> {
  const query = new URLSearchParams({
    page: String(params.page),
    pageSize: String(params.pageSize),
    includeLegacy: params.includeLegacy ? "true" : "false",
    sort: "release_desc",
  })

  return fetchDittoAPIOrThrow(
    `/api/v5/models/openrouter?${query.toString()}`,
    OpenRouterModelsResponseSchema
  )
}
