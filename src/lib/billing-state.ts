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

export function isLegacySubscription(billing?: Billing | null): boolean {
  if (!billing) return false
  return (
    billing.mode === "legacy_subscription" ||
    billing.billingProvider === "stripe"
  )
}

export function hasPayAsYouGoSetup(billing?: Billing | null): boolean {
  if (!billing) return false
  return (
    billing.hasPayAsYouGoSetup ||
    billing.hasDodoPaymentMethod ||
    (billing.billingProvider === "dodo" && billing.hasPaymentMethod)
  )
}

export function hasLiveModeAccess(billing?: Billing | null): boolean {
  if (!billing) return false
  return (
    billing.creditBalanceUsd > 0 ||
    hasPayAsYouGoSetup(billing) ||
    isLegacySubscription(billing)
  )
}

export function hasPendingTopup(billing?: Billing | null): boolean {
  if (!billing) return false
  return billing.autoTopupPending
}

export function shouldShowFreeMessageCountdown(
  billing?: Billing | null
): boolean {
  if (!billing) return false
  if (billing.creditBalanceUsd > 0) return false
  if (isLegacySubscription(billing)) return false
  if (hasPayAsYouGoSetup(billing)) return false
  return (billing.freeMessageLimit ?? 0) > 0
}
