import { LLMModel } from "@/api/services"

/**
 * Maps backend speed level (1-10) to display meter (1-5 ⚡ icons)
 */
export const getSpeedMeter = (level: number): string => {
  // Map 1-10 scale to 1-5 scale
  if (level <= 2) return "⚡"
  if (level <= 4) return "⚡⚡"
  if (level <= 6) return "⚡⚡⚡"
  if (level <= 8) return "⚡⚡⚡⚡"
  return "⚡⚡⚡⚡⚡"
}

/**
 * Maps backend intelligence level (1-10) to display meter (1-5 🧠 icons)
 */
export const getIntelligenceMeter = (level: number): string => {
  // Map 1-10 scale to 1-5 scale
  if (level <= 2) return "🧠"
  if (level <= 4) return "🧠🧠"
  if (level <= 6) return "🧠🧠🧠"
  if (level <= 8) return "🧠🧠🧠🧠"
  return "🧠🧠🧠🧠🧠"
}

/**
 * Dynamically calculates cost meter (1-5 $ icons) based on model's cost
 * relative to all models in the list
 */
export const getCostMeter = (
  inputCost: number,
  outputCost: number,
  allModels: LLMModel[]
): string => {
  // Calculate average cost for this model
  const modelAvgCost = (inputCost + outputCost) / 2

  // Find min and max costs in all models
  const costs = allModels.map(
    (m) => (m.costPerMillionInputTokens + m.costPerMillionOutputTokens) / 2
  )
  const minCost = Math.min(...costs)
  const maxCost = Math.max(...costs)

  // Handle edge case where all models have same cost
  if (minCost === maxCost) return "$$$"

  // Map to 1-5 scale
  const range = maxCost - minCost
  const position = (modelAvgCost - minCost) / range

  // Divide into 5 buckets
  if (position <= 0.2) return "$"
  if (position <= 0.4) return "$$"
  if (position <= 0.6) return "$$$"
  if (position <= 0.8) return "$$$$"
  return "$$$$$"
}
