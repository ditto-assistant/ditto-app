import { LLMModelSchema } from "@/api/schemas/model"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { Model } from "@/types/llm"

/**
 * Fetches a specific LLM model by ID
 */
export function getLLMModel(modelId: Model) {
  return fetchDittoAPIOrThrow(
    `/api/v2/services/prompt/${encodeURIComponent(modelId)}`,
    LLMModelSchema
  )
}
