import type { LLMModel } from "@/api/services"

const PROVIDER_PREFIXES = [
  "AI21",
  "Amazon",
  "Anthropic",
  "Arcee AI",
  "Bytedance Seed",
  "Chutes",
  "Cohere",
  "DeepSeek",
  "Engy",
  "GM",
  "Google",
  "IBM Granite",
  "Inception",
  "Instant",
  "InclusionAI",
  "KwaiPilot",
  "Meta",
  "MiniMax",
  "Mistral",
  "Mistral AI",
  "MoonshotAI",
  "NVIDIA",
  "OpenAI",
  "OpenRouter",
  "Poolside",
  "Qwen",
  "Reka AI",
  "Relace",
  "Sakana",
  "Sao10K",
  "StepFun",
  "Tencent",
  "TheDrummer",
  "Upstage",
  "Xiaomi",
  "xAI",
  "Z.ai",
  "Z AI",
].map((prefix) => prefix.toLowerCase())

export function stripProviderNamePrefix(value: string) {
  const [prefix, ...rest] = value.split(":")
  if (rest.length === 0) return value.trim()
  if (!PROVIDER_PREFIXES.includes(prefix.trim().toLowerCase())) {
    return value.trim()
  }
  const stripped = rest.join(":").trim()
  return stripped || value.trim()
}

export function normalizeModelDisplayName(
  model: Pick<LLMModel, "displayName" | "name">
) {
  const displayName = stripProviderNamePrefix(model.displayName)
  return displayName || stripProviderNamePrefix(model.name)
}

export function normalizeLLMModelDisplay(model: LLMModel): LLMModel {
  const displayName = normalizeModelDisplayName(model)
  const familyName = stripProviderNamePrefix(model.modelFamilyDisplayName)
  const providerFamily =
    familyName.trim().toLowerCase() === model.provider.trim().toLowerCase()

  return {
    ...model,
    displayName,
    modelFamilyDisplayName: providerFamily ? displayName : familyName,
  }
}
