import type { LLMModel } from "@/api/services"
import type { ReasoningEffort } from "@/types/llm"

type ModelReasoningEffort = Exclude<ReasoningEffort, "">

interface ModelReasoningLevel {
  value: ModelReasoningEffort
  label: string
}

const MODEL_REASONING_LEVELS: readonly ModelReasoningLevel[] = [
  { value: "minimal", label: "Min" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Med" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "X-High" },
]

const STANDARD_LEVELS: readonly ModelReasoningEffort[] = [
  "low",
  "medium",
  "high",
]
const ANTHROPIC_LEVELS: readonly ModelReasoningEffort[] = [
  "low",
  "medium",
  "high",
  "xhigh",
]
const FULL_LEVELS = MODEL_REASONING_LEVELS.map((level) => level.value)
const PRE_XHIGH_LEVELS: readonly ModelReasoningEffort[] = [
  "minimal",
  "low",
  "medium",
  "high",
]
const GPT6_LUNA_LEVELS: readonly ModelReasoningEffort[] = [
  "low",
  "medium",
  "high",
  "xhigh",
]

/**
 * Returns only the reasoning levels accepted by the model's active routing
 * provider. OpenRouter accepts the complete normalized scale and maps values
 * to the nearest level supported by the underlying model. Direct providers
 * are kept narrower so Ditto never sends a value their native API rejects.
 */
export function reasoningLevelsForModel(
  model: LLMModel
): readonly ModelReasoningLevel[] {
  const values = reasoningEffortsForModel(model)
  return MODEL_REASONING_LEVELS.filter((level) => values.includes(level.value))
}

export function normalizeReasoningEffortForModel(
  model: LLMModel,
  effort: ReasoningEffort
): ReasoningEffort {
  if (!effort) return ""

  const supported = reasoningEffortsForModel(model)
  if (supported.length === 0) return ""
  if (supported.includes(effort)) return effort

  const requestedIndex = FULL_LEVELS.indexOf(effort)
  return supported.reduce((closest, candidate) => {
    const closestDistance = Math.abs(
      FULL_LEVELS.indexOf(closest) - requestedIndex
    )
    const candidateDistance = Math.abs(
      FULL_LEVELS.indexOf(candidate) - requestedIndex
    )
    return candidateDistance < closestDistance ? candidate : closest
  })
}

function reasoningEffortsForModel(
  model: LLMModel
): readonly ModelReasoningEffort[] {
  const maxLevel = Math.max(0, model.maxReasoningLevel ?? 0)
  const catalogProvider = model.catalogProvider
  const identity = `${model.name} ${model.displayName}`.toLowerCase()

  if (model.reasoningEfforts?.length) return model.reasoningEfforts

  // OpenRouter's unified reasoning API accepts the complete effort scale and
  // maps unsupported efforts to the nearest level exposed by the model.
  if (
    maxLevel > 0 &&
    (catalogProvider === "openrouter" || model.characterClass === "openrouter")
  ) {
    return FULL_LEVELS
  }

  if (catalogProvider === "google-ai" && maxLevel > 0) {
    return googleReasoningEfforts(identity)
  }

  // Direct Anthropic exposes Ditto's normalized low→xhigh scale. On Claude
  // 4.6 the backend maps xhigh to the SDK's native max value; later frontier
  // models accept xhigh directly.
  if (catalogProvider === "anthropic") {
    const efforts = anthropicReasoningEfforts(identity)
    if (efforts.length > 0) return efforts
  }

  // Direct OpenAI supports both o-series and GPT reasoning. GPT-5.2 and later
  // add xhigh, GPT-6 Luna accepts low through max (normalized here to xhigh),
  // and GPT Pro remains fixed at high.
  if (catalogProvider === "openai") {
    const efforts = openAIReasoningEfforts(identity)
    if (efforts.length > 0) return efforts
  }

  if (maxLevel === 0) return []
  return FULL_LEVELS.slice(0, Math.min(maxLevel, FULL_LEVELS.length))
}

function googleReasoningEfforts(
  identity: string
): readonly ModelReasoningEffort[] {
  if (identity.includes("gemini-3.1-flash-lite-image")) {
    return ["minimal", "high"]
  }
  if (
    identity.includes("gemini-3-pro") &&
    !identity.includes("gemini-3.1-pro")
  ) {
    return ["low", "high"]
  }
  if (
    identity.includes("gemini-3.5-flash") ||
    /gemini[- .]3[- .]flash/.test(identity)
  ) {
    return ["minimal", "low", "medium", "high"]
  }
  return STANDARD_LEVELS
}

function anthropicReasoningEfforts(
  identity: string
): readonly ModelReasoningEffort[] {
  const normalized = identity.replaceAll(/[._ ]+/g, "-")
  const supportsFrontierEffort =
    /(?:fable|mythos)-5/.test(normalized) ||
    /5-(?:fable|mythos)/.test(normalized) ||
    /mythos-preview/.test(normalized) ||
    /opus-4-[678]/.test(normalized) ||
    /4-[678]-opus/.test(normalized) ||
    /sonnet-(?:4-6|5)/.test(normalized) ||
    /(?:4-6|5)-sonnet/.test(normalized)
  if (supportsFrontierEffort) return ANTHROPIC_LEVELS
  if (/opus-4-5/.test(normalized) || /4-5-opus/.test(normalized)) {
    return STANDARD_LEVELS
  }
  return []
}

function openAIReasoningEfforts(
  identity: string
): readonly ModelReasoningEffort[] {
  const modelId = identity.split(" ")[0].replace(/^openai\//, "")
  if (/^o[134](?:-|$)/.test(modelId)) return STANDARD_LEVELS
  if (/^gpt-6-luna(?:-|$)/.test(modelId)) return GPT6_LUNA_LEVELS
  if (!/^gpt-5(?:\.|-|$)/.test(modelId)) return []
  if (/(?:^|-)pro(?:-|$)/.test(modelId)) return ["high"]
  if (/^gpt-5\.1-codex-max(?:-|$)/.test(modelId)) return FULL_LEVELS

  const version = modelId.match(/^gpt-5(?:\.(\d+))?(?:-|$)/)?.[1]
  if (!version) return PRE_XHIGH_LEVELS
  if (Number(version) >= 2) return FULL_LEVELS
  return STANDARD_LEVELS
}

export function normalizeCatalogReasoningEfforts(
  efforts: readonly string[] | undefined
): ModelReasoningEffort[] | undefined {
  if (!efforts?.length) return undefined
  const normalized = new Set<ModelReasoningEffort>()
  for (const rawEffort of efforts) {
    const effort = rawEffort.toLowerCase().trim()
    if (effort === "max") {
      normalized.add("xhigh")
    } else if (FULL_LEVELS.includes(effort as ModelReasoningEffort)) {
      normalized.add(effort as ModelReasoningEffort)
    }
  }
  const ordered = FULL_LEVELS.filter((effort) => normalized.has(effort))
  return ordered.length > 0 ? ordered : undefined
}
