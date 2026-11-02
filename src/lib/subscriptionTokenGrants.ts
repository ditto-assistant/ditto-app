import type { TranslateFn } from "@/i18n"
import { formatTokenBalance } from "@/lib/billingFormat"
import type { NativeBillingPeriod } from "@/lib/revenueCatPurchases"

const MONTHLY_TOKEN_GRANTS_BY_TIER: Record<number, number> = {
  1: 5_000_000_000,
  2: 10_000_000_000,
  3: 20_000_000_000,
}
const YEARLY_TOKEN_GRANT_MULTIPLIER = 10

export function subscriptionTokenGrantForTier(
  planTier: number,
  billingPeriod: NativeBillingPeriod
): number | null {
  const monthlyTokenGrant = MONTHLY_TOKEN_GRANTS_BY_TIER[planTier]
  if (!monthlyTokenGrant) return null

  if (billingPeriod === "yearly") {
    return monthlyTokenGrant * YEARLY_TOKEN_GRANT_MULTIPLIER
  }
  if (billingPeriod === "monthly") {
    return monthlyTokenGrant
  }
  return null
}

export function formatSubscriptionTokenGrant(
  planTier: number,
  billingPeriod: NativeBillingPeriod,
  t?: TranslateFn
): string | null {
  const tokenGrant = subscriptionTokenGrantForTier(planTier, billingPeriod)
  return tokenGrant === null ? null : formatTokenBalance(tokenGrant, t)
}
