import type { LLMModel } from "@/api/services"
import type { ModelPolicy } from "@/api/modelPolicy"
import {
  getBestFlavor,
  ModelFamily,
  modelFamilyDefaultFlavors,
} from "@/lib/model-families"
import { reasoningLevelsForModel } from "@/lib/model-reasoning"
import type { ReasoningEffort } from "@/types/llm"

/** Catalog identity used for stars, fusion panels and provider quotes. */
export function modelSlug(model: LLMModel): string {
  return model.openrouterName || model.name
}

/**
 * The policy stores `model.name` (what the backend routes on); catalog rows may
 * only carry the OpenRouter slug, so match either identity.
 */
export function modelMatchesPolicyModel(
  model: LLMModel,
  policyModel: string | undefined
): boolean {
  if (!policyModel) return false
  return model.name === policyModel || model.openrouterName === policyModel
}

export function familyContainsPolicyModel(
  family: ModelFamily,
  policyModel: string | undefined
): boolean {
  return family.flavors.some((flavor) =>
    modelMatchesPolicyModel(flavor, policyModel)
  )
}

/** Stable DOM/list id for a family (independent of the selection). */
export function familyId(family: ModelFamily): string {
  return `${family.provider}:${family.name}`
}

export function modelMatchesSearch(model: LLMModel, needle: string): boolean {
  if (!needle) return true
  return [
    model.name,
    model.openrouterName || "",
    model.displayName,
    model.description,
    model.provider,
    model.modelFamilyDisplayName,
    model.modelFlavor,
  ]
    .join(" ")
    .toLowerCase()
    .includes(needle)
}

export function findPolicyModel(
  models: readonly LLMModel[],
  policyModel: string | undefined
): LLMModel | undefined {
  if (!policyModel) return undefined
  return (
    models.find((model) => model.name === policyModel) ??
    models.find((model) => model.openrouterName === policyModel)
  )
}

export function findModelBySlug(
  models: readonly LLMModel[],
  slug: string
): LLMModel | undefined {
  return models.find(
    (model) => model.openrouterName === slug || model.name === slug
  )
}

// ---------------------------------------------------------------------------
// Reasoning slider mapping
// ---------------------------------------------------------------------------

export type SliderReasoningEffort = Exclude<ReasoningEffort, "">

/** Human labels for the slider stops (Light → Extra high). */
export const REASONING_SLIDER_LABELS: Record<SliderReasoningEffort, string> = {
  minimal: "Light",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
}

export interface ReasoningSliderModel {
  /** Ordered stops supported by the model (empty ⇒ hide the slider). */
  stops: SliderReasoningEffort[]
  /** Index of the current effort inside `stops` (nearest when unsupported). */
  index: number
  /** Effort at `index`. */
  value: SliderReasoningEffort | undefined
}

const FULL_ORDER: readonly SliderReasoningEffort[] = [
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
]

/**
 * Maps a model's supported efforts onto slider stops and resolves the policy's
 * current effort to the nearest stop. `""` (reasoning off) maps to the lowest
 * stop for display without being written back until the user moves the slider.
 */
export function reasoningSliderModel(
  model: LLMModel | undefined,
  effort: ReasoningEffort
): ReasoningSliderModel {
  if (!model) return { stops: [], index: 0, value: undefined }
  const stops = reasoningLevelsForModel(model).map((level) => level.value)
  if (stops.length === 0) return { stops, index: 0, value: undefined }
  if (!effort) return { stops, index: 0, value: stops[0] }
  const direct = stops.indexOf(effort)
  if (direct >= 0) return { stops, index: direct, value: stops[direct] }
  const requested = FULL_ORDER.indexOf(effort)
  let bestIndex = 0
  let bestDistance = Number.POSITIVE_INFINITY
  stops.forEach((stop, index) => {
    const distance = Math.abs(FULL_ORDER.indexOf(stop) - requested)
    if (distance < bestDistance) {
      bestDistance = distance
      bestIndex = index
    }
  })
  return { stops, index: bestIndex, value: stops[bestIndex] }
}

// ---------------------------------------------------------------------------
// Fusion panel helpers
// ---------------------------------------------------------------------------

export function isSynthesizer(policy: ModelPolicy, model: LLMModel): boolean {
  return modelMatchesPolicyModel(model, policy.model)
}

export function isInFusionPanel(policy: ModelPolicy, model: LLMModel): boolean {
  const slug = modelSlug(model)
  return (
    policy.fusionModels.includes(slug) ||
    policy.fusionModels.includes(model.name)
  )
}

/** Toggles a model in the fusion panel; returns null when the cap is reached. */
export function toggleFusionPanelModel(
  policy: ModelPolicy,
  model: LLMModel,
  max: number
): string[] | null {
  const slug = modelSlug(model)
  const without = policy.fusionModels.filter(
    (entry) => entry !== slug && entry !== model.name
  )
  if (without.length !== policy.fusionModels.length) return without
  if (without.length >= max) return null
  return [...without, slug]
}

// ---------------------------------------------------------------------------
// Family flavor selection (moved from model-preferences/ModelFamilyRow)
// ---------------------------------------------------------------------------

const EXPENSIVE_OUTPUT_COST_THRESHOLD = 50

export function isExpensiveModel(model: LLMModel): boolean {
  return model.costPerMillionOutputTokens >= EXPENSIVE_OUTPUT_COST_THRESHOLD
}

/** Best default flavor the user can actually run, preferring affordable ones. */
export function getBestAccessibleFlavor(
  family: ModelFamily,
  userTier: number,
  isModelAccessible: (model: LLMModel) => boolean
): LLMModel {
  const defaultFlavors = modelFamilyDefaultFlavors(family)
  const accessible = defaultFlavors.filter(isModelAccessible)
  if (accessible.length === 0) return getBestFlavor(family, userTier)
  const affordable = accessible.filter((flavor) => !isExpensiveModel(flavor))
  if (affordable.length > 0) return affordable[affordable.length - 1]
  return accessible[0]
}

// ---------------------------------------------------------------------------
// Price label
// ---------------------------------------------------------------------------

/** Renders a model's per-million-token cost, e.g. `$1.00/M in · $5.00/M out`. */
export function priceLabel(model: LLMModel): string {
  const inCost = model.costPerMillionInputTokens
  const outCost = model.costPerMillionOutputTokens
  if (inCost === 0 && outCost === 0) return "Free"
  const fmt = (n: number) =>
    n === 0 ? "$0" : n < 0.01 ? "<$0.01" : `$${n.toFixed(n >= 10 ? 0 : 2)}`
  return `${fmt(inCost)}/M in · ${fmt(outCost)}/M out`
}
