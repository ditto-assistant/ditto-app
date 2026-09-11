import type { ModelIndexResponse } from "@/api/modelIndex"
import type { ModelPolicy } from "@/api/modelPolicy"
import type { LLMModel } from "@/api/services"
import {
  getBestFlavor,
  ModelFamily,
  modelFamilyDefaultFlavors,
  mostCapableFlavor,
} from "@/lib/model-families"
import { reasoningLevelsForModel } from "@/lib/model-reasoning"
import type { ReasoningEffort } from "@/types/llm"

/**
 * Canonical identity used for stars, fusion-panel membership, provider quotes
 * and selection matching: the backend index `canonicalId` (one id for a model
 * across every inference provider), falling back to the OpenRouter slug and
 * then the catalog name for rows the backend has not indexed.
 */
export function modelSlug(model: LLMModel): string {
  return model.index?.canonicalId || model.openrouterName || model.name
}

/** Maps any stored id (catalog name, OpenRouter slug, provider id) to a canonical id. */
export type CanonicalResolver = (id: string) => string

/**
 * Builds the alias table that turns legacy stored ids (`gm/gpt-5.4-nano`,
 * `openai/gpt-5.5-pro-2026-04-23`, an old OpenRouter slug) into canonical
 * ids, from the loaded catalog rows and the `/api/v5/models/index` tree.
 */
export function buildCanonicalResolver(
  models: readonly LLMModel[],
  index: ModelIndexResponse | undefined
): CanonicalResolver {
  const aliases = new Map<string, string>()
  for (const model of models) {
    const canonical = modelSlug(model)
    aliases.set(model.name, canonical)
    if (model.openrouterName) aliases.set(model.openrouterName, canonical)
    if (model.index) aliases.set(model.index.canonicalId, canonical)
  }
  for (const line of index?.lines ?? []) {
    for (const family of line.families) {
      for (const entry of family.models) {
        if (!aliases.has(entry.canonicalId)) {
          aliases.set(entry.canonicalId, entry.canonicalId)
        }
        for (const provider of entry.providers) {
          if (!aliases.has(provider.id)) {
            aliases.set(provider.id, entry.canonicalId)
          }
        }
      }
    }
  }
  return (id: string) => aliases.get(id) ?? id
}

/**
 * The policy stores `model.name` (what the backend routes on); catalog rows may
 * only carry the OpenRouter slug, so match either identity, or the canonical id
 * when the policy already holds one.
 */
export function modelMatchesPolicyModel(
  model: LLMModel,
  policyModel: string | undefined
): boolean {
  if (!policyModel) return false
  return (
    model.name === policyModel ||
    model.openrouterName === policyModel ||
    model.index?.canonicalId === policyModel
  )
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
  return family.key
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
    model.index?.canonicalId || "",
    model.index?.displayName || "",
    model.index?.familyLabel || "",
    model.index?.line || "",
    model.index?.vendor || "",
    model.index?.snapshot || "",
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
    models.find((model) => model.openrouterName === policyModel) ??
    models.find((model) => model.index?.canonicalId === policyModel)
  )
}

export function findModelBySlug(
  models: readonly LLMModel[],
  slug: string
): LLMModel | undefined {
  return (
    models.find(
      (model) => model.openrouterName === slug || model.name === slug
    ) ?? models.find((model) => model.index?.canonicalId === slug)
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

/** Every id a panel entry may have been stored under for this model. */
function fusionPanelIds(model: LLMModel): string[] {
  return Array.from(
    new Set(
      [model.name, model.openrouterName, model.index?.canonicalId].filter(
        (id): id is string => !!id
      )
    )
  )
}

export function isInFusionPanel(
  policy: ModelPolicy,
  model: LLMModel,
  resolve: CanonicalResolver = (id) => id
): boolean {
  const canonical = resolve(modelSlug(model))
  const ids = fusionPanelIds(model)
  return policy.fusionModels.some(
    (entry) => ids.includes(entry) || resolve(entry) === canonical
  )
}

/**
 * Toggles a model in the fusion panel; returns null when the cap is reached.
 * Panel entries are written as the catalog `name` (what the backend routes
 * on, the OpenRouter slug for OpenRouter rows) and removed by any alias.
 */
export function toggleFusionPanelModel(
  policy: ModelPolicy,
  model: LLMModel,
  max: number,
  resolve: CanonicalResolver = (id) => id
): string[] | null {
  const canonical = resolve(modelSlug(model))
  const ids = fusionPanelIds(model)
  const without = policy.fusionModels.filter(
    (entry) => !ids.includes(entry) && resolve(entry) !== canonical
  )
  if (without.length !== policy.fusionModels.length) return without
  if (without.length >= max) return null
  return [...without, model.name]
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
  if (affordable.length > 0) return mostCapableFlavor(affordable)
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
