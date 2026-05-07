import { describe, expect, it } from "vitest"
import type { User } from "@/api/userSchema"
import {
  hasBillingAccess,
  hasLiveModeAccess,
  hasPayAsYouGoSetup,
  hasPendingTopup,
  isLegacySubscription,
  shouldShowFreeMessageCountdown,
} from "@/lib/billing-state"

function billing(overrides: Partial<User["billing"]> = {}): User["billing"] {
  return {
    mode: "free",
    creditBalanceUsd: 0,
    hasPaymentMethod: false,
    hasDodoPaymentMethod: false,
    hasPayAsYouGoSetup: false,
    dodoSubscriptionId: "",
    autoTopupEnabled: false,
    autoTopupSupported: true,
    autoTopupAmountCents: 500,
    autoTopupThresholdCents: 200,
    autoTopupMonthlyBudgetCents: 2000,
    autoTopupMonthlySpentCents: 0,
    autoTopupPending: false,
    autoTopupPendingAmountCents: 0,
    modelAccessTier: 0,
    dailyMessagesUsed: 0,
    dailyMessageLimit: 0,
    freeMessagesUsed: 0,
    freeMessageLimit: 30,
    freeMessagesRemaining: 30,
    billingProvider: "none",
    billingPortalProvider: "none",
    checkoutProvider: "dodo",
    planCode: "",
    planName: "No plan",
    monthlyCreditCents: 0,
    overageEnabled: true,
    overageLimitCents: 0,
    overageUsedCents: 0,
    ...overrides,
  }
}

describe("hasBillingAccess", () => {
  it("is false for an unpaid free account", () => {
    expect(hasBillingAccess(billing())).toBe(false)
  })

  it("is true when prepaid credits exist without a stored payment method", () => {
    expect(hasBillingAccess(billing({ creditBalanceUsd: 20.53 }))).toBe(true)
  })

  it("does not treat prepaid mode without spendable access as billing access", () => {
    expect(hasBillingAccess(billing({ mode: "prepaid_manual" }))).toBe(false)
    expect(hasBillingAccess(billing({ mode: "prepaid_auto" }))).toBe(false)
  })

  it("is true for paid model access and legacy subscriptions", () => {
    expect(hasBillingAccess(billing({ modelAccessTier: 3 }))).toBe(true)
    expect(hasBillingAccess(billing({ mode: "legacy_subscription" }))).toBe(
      true
    )
  })

  it("is true when a reusable payment method exists", () => {
    expect(hasBillingAccess(billing({ hasPaymentMethod: true }))).toBe(true)
  })

  it("does not treat broken auto-topup state as billing access by itself", () => {
    expect(hasBillingAccess(billing({ autoTopupEnabled: true }))).toBe(false)
  })

  it("detects pending auto top-up attempts", () => {
    expect(hasPendingTopup(billing())).toBe(false)
    expect(hasPendingTopup(billing({ autoTopupPending: true }))).toBe(true)
  })
})

describe("hasPayAsYouGoSetup", () => {
  it("uses the backend subscription setup flag", () => {
    expect(
      hasPayAsYouGoSetup(
        billing({ billingProvider: "dodo", hasPayAsYouGoSetup: true })
      )
    ).toBe(true)
  })

  it("does not treat a saved payment method as active pay-as-you-go setup", () => {
    expect(
      hasPayAsYouGoSetup(
        billing({ billingProvider: "dodo", hasPaymentMethod: true })
      )
    ).toBe(false)
    expect(
      hasPayAsYouGoSetup(
        billing({ billingProvider: "dodo", hasDodoPaymentMethod: true })
      )
    ).toBe(false)
    expect(
      hasPayAsYouGoSetup(
        billing({ billingProvider: "stripe", hasPaymentMethod: true })
      )
    ).toBe(false)
    expect(
      hasPayAsYouGoSetup(
        billing({
          billingProvider: "stripe",
          hasPaymentMethod: true,
          hasDodoPaymentMethod: true,
          mode: "legacy_subscription",
        })
      )
    ).toBe(false)
  })
})

describe("hasLiveModeAccess", () => {
  it("does not allow free-message-only users into live mode", () => {
    expect(hasLiveModeAccess(billing({ freeMessagesRemaining: 30 }))).toBe(
      false
    )
  })

  it("allows live mode with any credit balance", () => {
    expect(hasLiveModeAccess(billing({ creditBalanceUsd: 0.01 }))).toBe(true)
  })

  it("allows live mode after pay-as-you-go setup even with no balance", () => {
    expect(
      hasLiveModeAccess(
        billing({ billingProvider: "dodo", hasPayAsYouGoSetup: true })
      )
    ).toBe(true)
  })

  it("allows live mode for legacy subscriptions", () => {
    expect(hasLiveModeAccess(billing({ mode: "legacy_subscription" }))).toBe(
      true
    )
  })
})

describe("isLegacySubscription", () => {
  it("detects legacy Stripe subscription accounts", () => {
    expect(isLegacySubscription(billing({ mode: "legacy_subscription" }))).toBe(
      true
    )
    expect(isLegacySubscription(billing({ billingProvider: "stripe" }))).toBe(
      true
    )
  })
})

describe("shouldShowFreeMessageCountdown", () => {
  it("shows for unpaid users without pay-as-you-go setup", () => {
    expect(shouldShowFreeMessageCountdown(billing())).toBe(true)
  })

  it("hides for users with credits, pay-as-you-go setup, or legacy billing", () => {
    expect(
      shouldShowFreeMessageCountdown(billing({ creditBalanceUsd: 5 }))
    ).toBe(false)
    expect(
      shouldShowFreeMessageCountdown(
        billing({ billingProvider: "dodo", hasPayAsYouGoSetup: true })
      )
    ).toBe(false)
    expect(
      shouldShowFreeMessageCountdown(billing({ mode: "legacy_subscription" }))
    ).toBe(false)
  })
})
