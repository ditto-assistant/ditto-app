// Import shared model schemas

import type { LLMModel } from "@/api/schemas/model"
import { LLMModelSchema } from "@/api/schemas/model"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"
import { Model } from "@/types/llm"

/**
 * Fetches a specific LLM model by ID
 */
export function getLLMModel(modelId: Model): Promise<Result<LLMModel>> {
  return fetchDittoAPI(
    `/api/v2/services/prompt/${encodeURIComponent(modelId)}`,
    LLMModelSchema
  )
}
