import type { ModelFilterOption } from "@/hooks/useAllServices"

const PROVIDER_LABELS: Record<string, string> = {
  ai21: "AI21",
  "aion-labs": "Aion Labs",
  anthropic: "Anthropic",
  "arcee-ai": "Arcee AI",
  bytedance: "ByteDance",
  chutes: "Chutes",
  deepseek: "DeepSeek",
  engy: "Engy",
  instant: "Instant",
  gm: "GM",
  google: "Google",
  "google-ai": "Google AI Studio",
  meta: "Meta",
  "meta-llama": "Meta Llama",
  minimax: "MiniMax",
  mistral: "Mistral",
  mistralai: "Mistral",
  moonshotai: "Moonshot AI",
  nousresearch: "Nous Research",
  nvidia: "NVIDIA",
  openai: "OpenAI",
  openrouter: "OpenRouter",
  qwen: "Qwen",
  xai: "xAI",
  "x-ai": "xAI",
  "z-ai": "Z.ai",
}

export function getProviderFilterLabel(
  option: Pick<ModelFilterOption, "id" | "label">
): string {
  const id = option.id.trim().toLowerCase()
  const knownLabel = PROVIDER_LABELS[id]
  if (knownLabel) return knownLabel

  const label = option.label.trim() || option.id.trim()
  // Keep an upstream display name, including its deliberate capitalization.
  if (label.toLowerCase() !== id || /[A-Z]/.test(label)) return label
  return label
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
}

export function normalizeProviderFilterOptions(
  options: ModelFilterOption[]
): ModelFilterOption[] {
  const normalized = options.map((option) => ({
    ...option,
    label: getProviderFilterLabel(option),
  }))
  const labelCounts = new Map<string, number>()
  for (const option of normalized) {
    const key = option.label.toLocaleLowerCase()
    labelCounts.set(key, (labelCounts.get(key) ?? 0) + 1)
  }

  // Provider IDs are server-side filter values, so never merge aliases here.
  // Keep a disambiguator when separate IDs have the same branded name.
  return normalized
    .map((option) => ({
      ...option,
      label:
        (labelCounts.get(option.label.toLocaleLowerCase()) ?? 0) > 1
          ? `${option.label} (${option.id})`
          : option.label,
    }))
    .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id))
}
