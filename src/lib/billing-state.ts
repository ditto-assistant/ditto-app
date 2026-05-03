import type { User } from "@/api/userSchema"

type Billing = User["billing"]

export function hasBillingAccess(billing?: Billing | null): boolean {
  if (!billing) return false
  return (
    billing.hasPaymentMethod ||
    billing.creditBalanceUsd > 0 ||
    billing.modelAccessTier > 0 ||
    billing.mode === "legacy_subscription"
  )
}
