import { type LLMModel, LLMModelSchema } from "@/api/schemas/model"
import { OpenRouterModelsResponseSchema } from "@/api/openRouterModels"
import { getPromptModelCatalogOrThrow } from "@/api/services"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  isOpenRouterModelId,
  openRouterModelToLLMModel,
} from "@/lib/openrouter-models"
import { AUTO_BASE_MODEL, autoModelDetails, isAutoModel } from "@/lib/autoModel"
import { gmModelToLLMModel, isGMModelId } from "@/lib/gm-models"
import { providerModelToLLMModel } from "@/lib/provider-models"
import { Model } from "@/types/llm"

/**
 * Fetches a specific LLM model by ID
 */
export async function getLLMModel(modelId: Model): Promise<LLMModel> {
  // Auto is not a catalog model. Its details are the model every Auto message
  // starts on, under Auto's own name.
  if (isAutoModel(modelId)) {
    // Under the canonical id, so a caller comparing names matches the stored
    // preference however the id was spelled.
    return autoModelDetails(
      modelId.trim().toLowerCase(),
      await getLLMModel(AUTO_BASE_MODEL),
      "Auto"
    )
  }
  try {
    return await fetchDittoAPIOrThrow(
      `/api/v5/models/prompt?modelId=${encodeURIComponent(modelId)}`,
      LLMModelSchema
    )
  } catch (error) {
    const catalogModel = await findLLMModelInCatalog(modelId).catch(() => null)
    if (catalogModel) return catalogModel

    const providerModel = await findDirectProviderModel(modelId).catch(
      () => null
    )
    if (providerModel) return providerModel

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

async function findDirectProviderModel(modelId: Model) {
  if (isGMModelId(modelId)) {
    const model = await findModelInProviderCatalog(modelId, "gm")
    return model ? gmModelToLLMModel(model) : null
  }

  for (const provider of [
    "openai",
    "anthropic",
    "chutes",
    "engy",
    "instant",
    "google-ai",
  ] as const) {
    if (!modelId.startsWith(`${provider}/`)) continue
    const model = await findModelInProviderCatalog(modelId, provider)
    return model ? providerModelToLLMModel(model, provider) : null
  }

  return null
}

async function findModelInProviderCatalog(
  modelId: Model,
  provider:
    | "gm"
    | "openai"
    | "anthropic"
    | "chutes"
    | "engy"
    | "instant"
    | "google-ai"
) {
  const query = new URLSearchParams({
    q: modelId,
    pageSize: "20",
    includeLegacy: "true",
  })
  const data = await fetchDittoAPIOrThrow(
    `/api/v5/models/${provider}?${query.toString()}`,
    OpenRouterModelsResponseSchema
  )
  return data.models.find((item) => item.id === modelId) ?? null
}

async function findOpenRouterModel(modelId: Model) {
  const data = await fetchDittoAPIOrThrow(
    `/api/v5/models/openrouter?q=${encodeURIComponent(modelId)}`,
    OpenRouterModelsResponseSchema
  )
  const model = data.models.find((item) => item.id === modelId)
  return model ? openRouterModelToLLMModel(model) : null
}
