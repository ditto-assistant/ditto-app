/**
 * Reasoning effort level types and mapping helpers.
 *
 * Models expose `maxReasoningLevel` (0, 3, or 5):
 * - 0: model does not support reasoning
 * - 3: low, medium, high
 * - 5: minimal, low, medium, high, xhigh
 */

import { ReasoningEffort } from "@/types/llm"

export const THREE_LEVELS: ReasoningEffort[] = ["low", "medium", "high"]
export const FIVE_LEVELS: ReasoningEffort[] = [
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
]

const LEVEL_LABELS: Record<ReasoningEffort, string> = {
  "": "",
  minimal: "Min",
  low: "Low",
  medium: "Med",
  high: "High",
  xhigh: "Max",
}

/** Get available reasoning levels for a model based on maxReasoningLevel. */
export function getReasoningLevels(
  maxReasoningLevel: number
): ReasoningEffort[] {
  if (maxReasoningLevel >= 5) return FIVE_LEVELS
  if (maxReasoningLevel >= 3) return THREE_LEVELS
  return []
}

/** Get display label for a reasoning level. */
export function getReasoningLabel(level: ReasoningEffort): string {
  return LEVEL_LABELS[level]
}
