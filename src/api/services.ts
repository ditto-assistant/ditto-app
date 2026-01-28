// Import shared model schemas
import {
  LLMModelSchema,
  PageParamsSchema,
  PaginatedResponseSchema,
} from "@/api/schemas/model"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// Re-export types for backwards compatibility
export type { ImageModel, LLMModel, PageParams } from "@/api/schemas/model"

import type { PageParams, PaginatedLLMModels } from "@/api/schemas/model"

/**
 * Fetches available prompt (LLM) models with pagination support
 */
export function getPromptModels(
  params: PageParams = { page: 1, pageSize: 50 }
): Promise<Result<PaginatedLLMModels>> {
  // Validate and parse input parameters
  const validParams = PageParamsSchema.parse(params)

  // Build query parameters
  const queryParams = new URLSearchParams({
    page: validParams.page.toString(),
    pageSize: validParams.pageSize.toString(),
  })

  return fetchDittoAPI(
    `/api/v2/services/prompt?${queryParams}`,
    PaginatedResponseSchema(LLMModelSchema)
  )
}
