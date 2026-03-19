import { LLMModel } from "@/api/services"

export interface ModelFamily {
  /** Display name, e.g. "GPT 5.4", "Gemini 3.1" */
  name: string
  /** Lowercase provider id, e.g. "openai" */
  provider: string
  /** Flavors sorted lightest→heaviest (by tier then intelligence) */
  flavors: LLMModel[]
}

/**
 * Groups models by `modelFamilyDisplayName` into families.
 * Models without a family name become single-model families.
 */
export function groupIntoFamilies(models: LLMModel[]): ModelFamily[] {
  const map = new Map<string, LLMModel[]>()

  for (const model of models) {
    const key = model.modelFamilyDisplayName || model.displayName
    if (!map.has(key)) map.set(key, [])
    map.get(key)!.push(model)
  }

  return Array.from(map.entries()).map(([name, flavors]) => ({
    name,
    provider: flavors[0].provider.toLowerCase(),
    flavors: [...flavors].sort((a, b) => {
      if (a.minimumTier !== b.minimumTier) return a.minimumTier - b.minimumTier
      return a.intelligenceLevel - b.intelligenceLevel
    }),
  }))
}

/**
 * Picks the most capable flavor the user can access.
 * Falls back to the cheapest flavor if nothing is accessible.
 */
export function getBestFlavor(family: ModelFamily, userTier: number): LLMModel {
  const accessible = family.flavors.filter((f) => f.minimumTier <= userTier)
  if (accessible.length === 0) return family.flavors[0]
  // Last element = highest intelligence among accessible (sorted asc)
  return accessible[accessible.length - 1]
}

/**
 * Estimates the cost of a single prompt for a given model,
 * using median token counts from the prompt-stats endpoint.
 */
export function estimateCostPerPrompt(
  model: LLMModel,
  medianInputTokens: number,
  medianOutputTokens: number
): number {
  return (
    (medianInputTokens * model.costPerMillionInputTokens) / 1_000_000 +
    (medianOutputTokens * model.costPerMillionOutputTokens) / 1_000_000
  )
}

/**
 * Formats a cost-per-prompt value as a short, human-readable string.
 */
export function formatCostPerPrompt(cost: number): string {
  if (cost === 0) return "Free"
  if (cost < 0.001) return "<$0.001"
  if (cost < 0.01) return `~$${cost.toFixed(4)}`
  if (cost < 1) return `~$${cost.toFixed(3)}`
  return `~$${cost.toFixed(2)}`
}
