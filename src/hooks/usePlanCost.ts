import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { useWeeklyLimit } from "@/hooks/useWeeklyLimit"
import { msg, useT } from "@/i18n"
import { formatCredits, formatUsageShare } from "@/lib/billingFormat"
import { formatCostPerPrompt } from "@/lib/model-families"

/** 100_000 millicents and 1_000_000_000 credits are both one dollar. */
export const CREDITS_PER_MILLICENT = 10_000

type Payer = "space" | "personal"

/**
 * Words for a cost in the active Space, or on the person's own plan when
 * `payer` is "personal". On a weekly plan people see how much of a week's usage
 * it is, never a credit or dollar amount; other payers see `amount`. These
 * costs don't say what paid them, so the words give a size, and Receipts say
 * how each charge was paid.
 */
function usePlanCost(
  amount: (millicents: number) => string,
  payer: Payer = "space"
) {
  const t = useT()
  const activeGraph = useActiveGraphState()
  const billing = useResourceBilling(() =>
    payer === "space" ? activeGraph().companyID : undefined
  )
  const weeklyLimit = useWeeklyLimit(billing.snapshot)
  return (millicents: number): string => {
    const week = weeklyLimit()?.totalLimit ?? 0
    if (week <= 0) return amount(millicents)
    return t(msg("{{percent}} of a week's usage"), {
      percent:
        millicents > 0
          ? formatUsageShare((millicents * CREDITS_PER_MILLICENT) / week)
          : "0%",
    })
  }
}

/** Costs in millicents, shown as credits to payers without a weekly plan. */
export function useCreditCost(payer?: Payer) {
  const t = useT()
  return usePlanCost(
    (millicents) => formatCredits(millicents * CREDITS_PER_MILLICENT, t),
    payer
  )
}

/** Costs in millicents, shown in dollars to payers without a weekly plan. */
export function useDollarCost(digits = 4) {
  return usePlanCost((millicents) =>
    !Number.isFinite(millicents) || millicents <= 0
      ? "$0.00"
      : `$${(millicents / 100_000).toFixed(digits)}`
  )
}

/** Estimated model costs in dollars, as `formatCostPerPrompt` takes them. */
export function useEstimatedCost(payer?: Payer) {
  const format = usePlanCost(
    (millicents) => formatCostPerPrompt(millicents / 100_000),
    payer
  )
  return (dollars: number): string =>
    dollars === 0 ? formatCostPerPrompt(0) : format(dollars * 100_000)
}
