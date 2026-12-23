import type { OpenRouterModel } from "@/api/openRouterModels"
import type { LLMModel } from "@/api/services"
import { stripProviderNamePrefix } from "@/lib/model-display-names"
import { normalizeCatalogReasoningEfforts } from "@/lib/model-reasoning"

export function isOpenRouterModelId(modelId: string) {
  const trimmed = modelId.trim()
  if (!trimmed || /\s/.test(trimmed)) return false
  const parts = trimmed.split("/")
  return parts.length === 2 && parts.every((part) => part.length > 0)
}

export function requiresOpenRouterAPIKey(_model: LLMModel) {
  return false
}

export function isOpenRouterRoutedModel(model: LLMModel) {
  return (
    model.characterClass === "openrouter" ||
    !!model.openrouterName?.trim() ||
    isOpenRouterModelId(model.name)
  )
}

export function openRouterModelToLLMModel(model: OpenRouterModel): LLMModel {
  const provider = openRouterProviderFromModelId(model.id)
  const displayName = stripProviderNamePrefix(model.name || model.id)
  return {
    name: model.id,
    openrouterName: model.id,
    displayName,
    description:
      model.description?.trim() ||
      "OpenRouter model available through Ditto or your API key.",
    version: "OpenRouter",
    provider,
    modelFamily: provider,
    modelFamilyDisplayName: displayName,
    modelFlavor: model.free ? "Free" : "OpenRouter",
    speedLevel: 3,
    intelligenceLevel: 3,
    creativityLevel: 3,
    staminaLevel: 3,
    characterClass: "openrouter",
    personality: "Flexible",
    specialAbility: "Routes through OpenRouter",
    strengths: "Routes through OpenRouter with tool support",
    weaknesses: "Availability and limits depend on OpenRouter",
    avatarStyle: "default",
    minimumTier: 0,
    catalogProvider: "openrouter",
    catalogLabel: "OpenRouter",
    supportsTools: supportsToolCalling(model),
    isDateTagged: false,
    isDisabled: false,
    inputModalities: model.inputModalities,
    attachableImageCount: model.inputModalities?.includes("image") ? 5 : 0,
    attachableFileCount: model.inputModalities?.includes("file") ? 5 : 0,
    attachableAudioFiles: model.inputModalities?.includes("audio") ? 5 : 0,
    costPerMillionInputTokens: openRouterPricePerMillion(model.pricing.prompt),
    costPerMillionOutputTokens: openRouterPricePerMillion(
      model.pricing.completion
    ),
    hasCatalogPricing: model.free || hasOpenRouterPricing(model.pricing),
    maxReasoningLevel:
      normalizeCatalogReasoningEfforts(model.reasoning?.supportedEfforts)
        ?.length ?? (supportsReasoning(model) ? 5 : 0),
    reasoningEfforts: normalizeCatalogReasoningEfforts(
      model.reasoning?.supportedEfforts
    ),
    zeroDataRetentionSupported: model.zeroDataRetentionSupported,
    tee: model.tee === true,
    recommended: model.recommended,
    releaseTimestamp: model.created,
    contextLength: model.contextLength,
  }
}

export function openRouterModelPriceLabel(model: OpenRouterModel) {
  if (model.free) return "Free"
  return `${formatMillionTokenPrice(model.pricing.prompt)}/M in, ${formatMillionTokenPrice(model.pricing.completion)}/M out`
}

function openRouterProviderFromModelId(modelId: string) {
  const [provider = "openrouter"] = modelId.split("/")
  if (provider === "x-ai") return "xai"
  return provider
}

function supportsReasoning(model: OpenRouterModel) {
  return (model.supportedParameters ?? []).some((param) =>
    ["reasoning", "reasoning_effort"].includes(param.toLowerCase())
  )
}

// A model can drive Ditto Code (an OpenHands tool-calling agent) only if it
// supports function/tool calling. OpenRouter advertises this via the "tools"
// entry in supported_parameters.
function supportsToolCalling(model: OpenRouterModel) {
  return (model.supportedParameters ?? []).some(
    (param) => param.toLowerCase() === "tools"
  )
}

function openRouterPricePerMillion(raw?: string) {
  const value = Number.parseFloat(raw || "0")
  return Number.isFinite(value) ? value * 1_000_000 : 0
}

function hasOpenRouterPricing(modelPricing: OpenRouterModel["pricing"]) {
  return (
    openRouterPricePerMillion(modelPricing.prompt) > 0 ||
    openRouterPricePerMillion(modelPricing.completion) > 0
  )
}

function formatMillionTokenPrice(raw?: string) {
  const perMillion = openRouterPricePerMillion(raw)
  if (perMillion === 0) return "$0"
  if (perMillion < 0.01) return "<$0.01"
  return `$${perMillion.toFixed(perMillion >= 10 ? 0 : 2)}`
}
