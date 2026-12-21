import type { OpenRouterModel } from "@/api/openRouterModels"
import type { LLMModel } from "@/api/services"
import { stripProviderNamePrefix } from "@/lib/model-display-names"
import { normalizeCatalogReasoningEfforts } from "@/lib/model-reasoning"
import { isTEEModelId } from "@/lib/tee"

export function providerModelToLLMModel(
  model: OpenRouterModel,
  provider:
    | "chatgpt"
    | "openai"
    | "anthropic"
    | "chutes"
    | "engy"
    | "instant"
    | "google-ai"
): LLMModel {
  const nativeId = model.canonicalSlug || model.id.replace(`${provider}/`, "")
  const displayName = stripProviderNamePrefix(model.name || nativeId)
  const label = providerLabel(provider)
  const isChatGPT = provider === "chatgpt"
  // Ditto has no platform Instant key: Instant models run only on the user's key.
  const byokOnly = provider === "instant"
  return {
    name: model.id,
    displayName,
    description:
      model.description?.trim() ||
      (isChatGPT
        ? "ChatGPT model available with your connected ChatGPT subscription."
        : byokOnly
          ? `${label} model available with your own ${label} API key.`
          : `${label} model available through Ditto billing or your own ${label} API key.`),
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
    specialAbility: isChatGPT
      ? "Routes through your connected ChatGPT subscription"
      : `Routes directly through ${label}`,
    strengths: isChatGPT
      ? "Uses your connected ChatGPT subscription directly — no Ditto token charge"
      : byokOnly
        ? `Native ${label} routing — charged to your ${label} account with your own key`
        : `Native ${label} routing — billed in Ditto credits, or charged to your ${label} account with your own key`,
    weaknesses: isChatGPT
      ? "Availability and limits depend on your ChatGPT plan"
      : `Availability and limits depend on ${label}`,
    avatarStyle: "default",
    minimumTier: 0,
    catalogProvider: provider,
    catalogLabel: label,
    supportsTools: (model.supportedParameters ?? []).some(
      (param) => param.toLowerCase() === "tools"
    ),
    isDateTagged: false,
    isDisabled: false,
    inputModalities: model.inputModalities,
    attachableImageCount: model.inputModalities?.includes("image") ? 5 : 0,
    attachableFileCount: model.inputModalities?.includes("file") ? 5 : 0,
    attachableAudioFiles: model.inputModalities?.includes("audio") ? 5 : 0,
    costPerMillionInputTokens: providerPricePerMillion(model.pricing.prompt),
    costPerMillionOutputTokens: providerPricePerMillion(
      model.pricing.completion
    ),
    hasCatalogPricing: hasProviderPricing(model.pricing),
    maxReasoningLevel:
      normalizeCatalogReasoningEfforts(model.reasoning?.supportedEfforts)
        ?.length ?? (supportsReasoning(model) ? 3 : 0),
    reasoningEfforts: normalizeCatalogReasoningEfforts(
      model.reasoning?.supportedEfforts
    ),
    zeroDataRetentionSupported:
      provider === "chutes" || provider === "engy"
        ? true
        : model.zeroDataRetentionSupported,
    tee:
      typeof model.tee === "boolean"
        ? model.tee
        : provider === "chutes" && isTEEModelId(model.id),
    recommended: model.recommended,
    releaseTimestamp: model.created,
    contextLength: model.contextLength,
  }
}

function providerLabel(
  provider:
    | "chatgpt"
    | "openai"
    | "anthropic"
    | "chutes"
    | "engy"
    | "instant"
    | "google-ai"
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
    case "engy":
      return "Engy"
    case "instant":
      return "Instant"
    case "google-ai":
      return "Google AI Studio"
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
