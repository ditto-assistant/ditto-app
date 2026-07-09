import type { OpenRouterModel } from "@/api/openRouterModels"
import type { LLMModel } from "@/api/services"
import { stripProviderNamePrefix } from "@/lib/model-display-names"

export function providerModelToLLMModel(
  model: OpenRouterModel,
  provider: "openai" | "anthropic" | "chutes" | "chatgpt"
): LLMModel {
  const nativeId = model.canonicalSlug || model.id.replace(`${provider}/`, "")
  const displayName = stripProviderNamePrefix(model.name || nativeId)
  const label = providerLabel(provider)
  return {
    name: model.id,
    displayName,
    description:
      model.description?.trim() ||
      `${label} model available through your ${label} API key.`,
    version: label,
    provider,
    modelFamily: provider,
    modelFamilyDisplayName: displayName,
    modelFlavor: label,
    speedLevel: 3,
    intelligenceLevel: 3,
    creativityLevel: 3,
    staminaLevel: 3,
    characterClass: provider,
    personality: "Direct",
    specialAbility:
      provider === "chatgpt"
        ? "Uses your connected ChatGPT subscription"
        : `Routes directly through ${label} BYOK`,
    strengths:
      provider === "chatgpt"
        ? "Runs through the same Codex-backed ChatGPT account models available to your subscription"
        : `Uses your ${label} provider account`,
    weaknesses:
      provider === "chatgpt"
        ? "Availability and limits depend on your ChatGPT plan"
        : `Availability and limits depend on your ${label} account`,
    avatarStyle: "default",
    minimumTier: 0,
    catalogProvider: provider,
    catalogLabel: label,
    supportsTools: (model.supportedParameters ?? []).some(
      (param) => param.toLowerCase() === "tools"
    ),
    isDateTagged: false,
    isDisabled: false,
    attachableImageCount: model.inputModalities?.includes("image") ? 5 : 0,
    attachableFileCount: model.inputModalities?.includes("file") ? 5 : 0,
    attachableAudioFiles: model.inputModalities?.includes("audio") ? 5 : 0,
    costPerMillionInputTokens: providerPricePerMillion(model.pricing.prompt),
    costPerMillionOutputTokens: providerPricePerMillion(
      model.pricing.completion
    ),
    hasCatalogPricing: hasProviderPricing(model.pricing),
    maxReasoningLevel: supportsReasoning(model) ? 3 : 0,
    zeroDataRetentionSupported:
      provider === "chutes" ? true : model.zeroDataRetentionSupported,
    recommended: model.recommended,
    releaseTimestamp: model.created,
    contextLength: model.contextLength,
  }
}

function providerLabel(
  provider: "openai" | "anthropic" | "chutes" | "chatgpt"
) {
  switch (provider) {
    case "chatgpt":
      return "ChatGPT"
    case "openai":
      return "OpenAI"
    case "anthropic":
      return "Anthropic"
    case "chutes":
      return "Chutes"
  }
}

function supportsReasoning(model: OpenRouterModel) {
  return (model.supportedParameters ?? []).some((param) =>
    ["reasoning", "reasoning_effort"].includes(param.toLowerCase())
  )
}

function providerPricePerMillion(raw?: string) {
  const value = Number.parseFloat(raw || "0")
  return Number.isFinite(value) ? value * 1_000_000 : 0
}

function hasProviderPricing(modelPricing: OpenRouterModel["pricing"]) {
  return (
    providerPricePerMillion(modelPricing.prompt) > 0 ||
    providerPricePerMillion(modelPricing.completion) > 0
  )
}
