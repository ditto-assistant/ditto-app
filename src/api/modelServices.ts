import { LLMModelSchema } from "@/api/schemas/model"
import { OpenRouterModelsResponseSchema } from "@/api/openRouterModels"
import { getPromptModelCatalogOrThrow } from "@/api/services"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  isOpenRouterModelId,
  openRouterModelToLLMModel,
} from "@/lib/openrouter-models"
import { Model } from "@/types/llm"

/**
 * Fetches a specific LLM model by ID
 */
export async function getLLMModel(modelId: Model) {
  try {
    return await fetchDittoAPIOrThrow(
      `/api/v5/models/prompt?modelId=${encodeURIComponent(modelId)}`,
      LLMModelSchema
    )
  } catch (error) {
    const catalogModel = await findLLMModelInCatalog(modelId).catch(() => null)
    if (catalogModel) return catalogModel

    if (isOpenRouterModelId(modelId)) {
      const openRouterModel = await findOpenRouterModel(modelId).catch(
        () => null
      )
      if (openRouterModel) return openRouterModel
    }

    throw error
  }
}

async function findLLMModelInCatalog(modelId: Model) {
  const models = await getPromptModelCatalogOrThrow()
  return (
    models.find(
      (model) => model.name === modelId || model.openrouterName === modelId
    ) ?? null
  )
}

async function findOpenRouterModel(modelId: Model) {
  const data = await fetchDittoAPIOrThrow(
    `/api/v5/models/openrouter?q=${encodeURIComponent(modelId)}`,
    OpenRouterModelsResponseSchema
  )
  const model = data.models.find((item) => item.id === modelId)
  return model ? openRouterModelToLLMModel(model) : null
}
