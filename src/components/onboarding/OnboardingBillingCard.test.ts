import { describe, expect, it } from "vitest"
import type { AutoTopUp } from "@/api/autoTopUp"
import { onboardingBillingStage } from "./OnboardingBillingCard"

const autoTopUp = (patch: Partial<AutoTopUp> = {}): AutoTopUp => ({
  enabled: false,
  amountCents: 2500,
  thresholdCents: 500,
  monthlyBudgetCents: 0,
  monthlySpentCents: 0,
  monthlyReservedCents: 0,
  pending: false,
  status: "disabled",
  paymentMethodReady: false,
  ...patch,
})

const ready = {
  native: false,
  flag: true,
  chatOnboarded: true,
  resolved: false,
  connectedApps: true,
  conversations: 1,
  autoTopUp: autoTopUp(),
} as const

describe("onboardingBillingStage", () => {
  it("asks for a card once an app is connected and Ditto has replied", () => {
    expect(onboardingBillingStage(ready)).toBe("card")
  })

  it("asks for auto top-up once a card is on file", () => {
    expect(
      onboardingBillingStage({
        ...ready,
        autoTopUp: autoTopUp({ paymentMethodReady: true }),
      })
    ).toBe("auto")
  })

  it("waits for a connected app and for Ditto's reply", () => {
    expect(
      onboardingBillingStage({ ...ready, connectedApps: undefined })
    ).toBeNull()
    expect(onboardingBillingStage({ ...ready, connectedApps: false })).toBe(
      null
    )
    expect(onboardingBillingStage({ ...ready, conversations: 0 })).toBeNull()
    expect(onboardingBillingStage({ ...ready, conversations: null })).toBe(null)
    expect(onboardingBillingStage({ ...ready, autoTopUp: undefined })).toBe(
      null
    )
  })

  it("never asks an established account, twice, or on a native build", () => {
    expect(onboardingBillingStage({ ...ready, chatOnboarded: false })).toBe(
      null
    )
    expect(onboardingBillingStage({ ...ready, resolved: true })).toBeNull()
    expect(onboardingBillingStage({ ...ready, native: true })).toBeNull()
    expect(onboardingBillingStage({ ...ready, flag: false })).toBeNull()
  })

  it("stays quiet while purchases are paused or auto top-up is already on", () => {
    expect(
      onboardingBillingStage({
        ...ready,
        autoTopUp: autoTopUp({ status: "unavailable" }),
      })
    ).toBeNull()
    expect(
      onboardingBillingStage({
        ...ready,
        autoTopUp: autoTopUp({ enabled: true, paymentMethodReady: true }),
      })
    ).toBeNull()
  })
})
