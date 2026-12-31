import type { BillingPlan } from "@/api/billingResources"
import { msg, type TranslateFn } from "@/i18n"

function allowance(plan: BillingPlan) {
  if (plan.weeklyCreditUnits) return plan.weeklyCreditUnits
  const inference = plan.resources.find(
    (item) =>
      item.resource === "inference" && item.quantityUnit === "credit_unit"
  )
  return inference ? inference.included * inference.creditUnitsPerQuantity : 0
}

// Compare base plans only, never a wallet, account bonus or different windows.
export function includedUsage(
  plan: BillingPlan,
  plans: BillingPlan[],
  t: TranslateFn
) {
  const plus = plans.find(
    (p) =>
      p.planKey === "solo" &&
      p.purchaseType === "subscription" &&
      p.planVersion === plan.planVersion
  )
  const weekly = !!plan.weeklyCreditUnits
  const base = plus ? allowance(plus) : 0
  const ratio = base > 0 ? allowance(plan) / base : 0
  if (
    plan.planKey === "pro" &&
    plan.purchaseType === "subscription" &&
    plus &&
    weekly === !!plus.weeklyCreditUnits &&
    Number.isInteger(ratio) &&
    ratio > 1
  ) {
    return weekly
      ? t(msg("{{ratio}}× the weekly usage of Plus"), { ratio })
      : t(msg("{{ratio}}× the monthly usage of Plus"), { ratio })
  }
  if (plan.planKey === "pro")
    return weekly
      ? t(msg("Shared weekly usage"))
      : t(msg("Shared monthly usage"))
  return weekly
    ? t(msg("Weekly usage included"))
    : t(msg("Monthly usage included"))
}
