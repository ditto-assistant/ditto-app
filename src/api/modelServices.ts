// Import shared model schemas
import { LLMModelSchema } from "@/api/schemas/model"
import { BASE_URL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { Result } from "@/types/common"
import { Model } from "@/types/llm"

// Re-export type for backwards compatibility
export type { LLMModel } from "@/api/schemas/model"

import type { LLMModel } from "@/api/schemas/model"

/**
 * Fetches a specific LLM model by ID
 */
export async function getLLMModel(modelId: Model): Promise<Result<LLMModel>> {
  try {
    const response = await fetchWithDittoHeaders(
      () => `${BASE_URL}/api/v2/services/prompt/${encodeURIComponent(modelId)}`,
      {
        method: "GET",
        headers: { Accept: "application/json" },
      }
    )

    if (response.status === 401) {
      return { err: "User not logged in" }
    }

    if (response.ok) {
      const rawData: unknown = await response.json()
      const result = LLMModelSchema.safeParse(rawData)

      if (result.success) {
        return { ok: result.data }
      } else {
        console.error("Zod validation error:", result.error.flatten())
        return {
          err: `getLLMModel: Invalid data received. Error: ${result.error.message}`,
        }
      }
    } else {
      return {
        err: `getLLMModel: Unable to fetch model: ${response.status}`,
      }
    }
  } catch (error) {
    console.error("Fetch error:", error)
    return { err: `getLLMModel: Network error: ${error}` }
  }
}
