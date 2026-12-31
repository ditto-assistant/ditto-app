import type { TokenUsage } from "@/api/LLM"
import { msg, type TranslateFn } from "@/i18n"
import { formatMessageCost, weeklyChargeParts } from "@/lib/billingFormat"

/**
 * The one-line price of a reply: its cost, or why there is none to show.
 * Shared by the inline line and the reply's ⋯ menu.
 */
export function usageCostLabel(usage: TokenUsage, t: TranslateFn): string {
  if (usage.byok) return t(msg("Billed by your provider"))
  if (usage.coveredByDitto)
    return t(msg("{{cost}} covered by Ditto"), {
      cost: formatMessageCost(usage.coveredCostCredits),
    })
  if (!usage.billed) return t(msg("No Ditto charge"))
  if (!usage.costAvailable) return t(msg("Cost unavailable"))
  if (usage.planShare !== undefined)
    return weeklyChargeParts(usage, t).join(" + ")
  return formatMessageCost(usage.costCredits)
}
