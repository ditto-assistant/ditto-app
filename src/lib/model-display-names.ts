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

/** A model id without its vendor prefix: "openai/gpt-6-luna" → "gpt-6-luna". */
export function shortModelName(model: string): string {
  return model.slice(model.lastIndexOf("/") + 1)
}

/**
 * A readable name for a model id no cached catalog row names, in the
 * catalog's style: "openai/gpt-6.1-sol" → "GPT-6.1 Sol",
 * "anthropic/claude-sonnet-5" → "Claude Sonnet 5",
 * "claude-haiku-5-5" → "Claude Haiku 5.5",
 * "openai/gpt-oss-120b" → "GPT OSS 120B".
 */
export function readableModelName(model: string): string {
  const parts = shortModelName(model).split(/[-_]/).filter(Boolean)
  const words: string[] = []
  for (const [i, word] of parts.entries()) {
    // A dashed version is one number: "claude-haiku-5-5" → "Claude Haiku 5.5".
    // Only short parts join, so a date such as "20250929" stays apart, and a
    // day after a year and month ("2024-04-09") is a date, not a version.
    const prev = words.at(-1)
    const afterYear = /^\d{4}$/.test(parts[i - 2] ?? "")
    if (
      prev &&
      !afterYear &&
      /^\d{1,2}$/.test(word) &&
      /(^|\.)\d{1,2}$/.test(prev)
    ) {
      words[words.length - 1] = `${prev}.${word}`
    } else {
      words.push(word)
    }
  }
  if (words.length === 0) return model
  const head = words[0]!.toLowerCase()
  if (/^(gpt|o\d)$/.test(head) && words.length > 1 && /^\d/.test(words[1]!)) {
    words.splice(0, 2, `${head.toUpperCase()}-${words[1]}`)
  }
  return words
    .map((word) =>
      word.replace(/^(gpt|oss|\d+b)$|^[a-z]/, (match) => match.toUpperCase())
    )
    .join(" ")
}
