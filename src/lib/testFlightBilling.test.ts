import { describe, expect, it } from "vitest"
import {
  canShowTestFlightBillingFields,
  hasActiveTestFlightSubscription,
} from "./testFlightBilling"

describe("testFlightBilling", () => {
  const account = {
    email: "customer@example.com",
    testBalance: 5_000_000_000,
    testPlanTier: 1,
    testSubscriptionStatus: "active",
  }

  it("shows TestFlight billing state for any account in test environments", () => {
    expect(canShowTestFlightBillingFields(account, "sandbox")).toBe(true)
    expect(canShowTestFlightBillingFields(account, "staging")).toBe(true)
    expect(hasActiveTestFlightSubscription(account, "sandbox")).toBe(true)
  })

  it("hides TestFlight billing state in production for every account", () => {
    expect(canShowTestFlightBillingFields(account, "production")).toBe(false)
    expect(hasActiveTestFlightSubscription(account, "production")).toBe(false)
  })
})
