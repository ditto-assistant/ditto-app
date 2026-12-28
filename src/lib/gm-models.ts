import type { OpenRouterModel } from "@/api/openRouterModels"
import type { LLMModel } from "@/api/services"
import { stripProviderNamePrefix } from "@/lib/model-display-names"
import { isTEEModelId } from "@/lib/tee"

export function isGMModelId(modelId: string) {
  return modelId.trim().startsWith("gm/")
}

export function gmModelToLLMModel(model: OpenRouterModel): LLMModel {
  const nativeId = model.canonicalSlug || model.id.replace(/^gm\//, "")
  const displayName = stripProviderNamePrefix(model.name || nativeId)
  const confidential =
    typeof model.tee === "boolean" ? model.tee : isTEEModelId(model.id)
  return {
    name: model.id,
    displayName,
    description:
      model.description?.trim() ||
      "GM model routed through the privacy-first GM gateway.",
    version: "GM",
    provider: "gm",
    modelFamily: "gm",
    modelFamilyDisplayName: displayName,
    modelFlavor: confidential ? "Confidential" : "Frontier",
    speedLevel: 3,
    intelligenceLevel: 3,
    creativityLevel: 3,
    staminaLevel: 3,
    characterClass: "gm",
    personality: "Private",
    specialAbility: confidential
      ? "Runs through GM confidential inference"
      : "Routes through GM",
    strengths: "Uses the GM privacy-first inference gateway",
    weaknesses: "Availability and limits depend on GM",
    avatarStyle: "default",
    minimumTier: 0,
    catalogProvider: "gm",
    catalogLabel: "GM",
    supportsTools: (model.supportedParameters ?? []).some(
      (param) => param.toLowerCase() === "tools"
    ),
    isDateTagged: false,
    isDisabled: false,
    inputModalities: model.inputModalities,
    attachableImageCount: model.inputModalities?.includes("image") ? 5 : 0,
    attachableFileCount: model.inputModalities?.includes("file") ? 5 : 0,
    attachableAudioFiles: model.inputModalities?.includes("audio") ? 5 : 0,
    costPerMillionInputTokens: gmPricePerMillion(model.pricing.prompt),
    costPerMillionOutputTokens: gmPricePerMillion(model.pricing.completion),
    hasCatalogPricing: hasGMPricing(model.pricing),
    maxReasoningLevel: 0,
    zeroDataRetentionSupported: model.zeroDataRetentionSupported,
    tee: typeof model.tee === "boolean" ? model.tee : isTEEModelId(model.id),
    recommended: model.recommended,
    releaseTimestamp: model.created,
    contextLength: model.contextLength,
  }
}

function gmPricePerMillion(raw?: string) {
  const value = Number.parseFloat(raw || "0")
  return Number.isFinite(value) ? value * 1_000_000 : 0
}

function hasGMPricing(modelPricing: OpenRouterModel["pricing"]) {
  return (
    gmPricePerMillion(modelPricing.prompt) > 0 ||
    gmPricePerMillion(modelPricing.completion) > 0
  )
}
