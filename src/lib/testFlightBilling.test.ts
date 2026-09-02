import { describe, expect, it } from "vitest"
import {
  canShowTestFlightBillingFields,
  formatTestFlightSubscriptionStatus,
  hasActiveTestFlightSubscription,
  hasVisibleTestFlightBalance,
  testFlightPlanTierNumber,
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
    expect(hasVisibleTestFlightBalance(account, "sandbox")).toBe(true)
  })

  it("hides TestFlight billing state in production for every account", () => {
    expect(canShowTestFlightBillingFields(account, "production")).toBe(false)
    expect(hasActiveTestFlightSubscription(account, "production")).toBe(false)
    expect(hasVisibleTestFlightBalance(account, "production")).toBe(false)
  })

  it("does not infer a TestFlight subscription tier from top-up-only test tokens", () => {
    const topUpOnlyAccount = {
      email: "customer@example.com",
      testBalance: 10_000_000_000,
      testPlanTier: 0,
      testSubscriptionStatus: "none",
    }

    expect(canShowTestFlightBillingFields(topUpOnlyAccount, "sandbox")).toBe(
      false
    )
    expect(hasActiveTestFlightSubscription(topUpOnlyAccount, "sandbox")).toBe(
      false
    )
    expect(hasVisibleTestFlightBalance(topUpOnlyAccount, "sandbox")).toBe(true)
    expect(testFlightPlanTierNumber(topUpOnlyAccount)).toBeUndefined()
  })

  it("uses the current paid plan names for TestFlight status", () => {
    expect(formatTestFlightSubscriptionStatus("Spark Ditto", 1)).toBe(
      "Flex - TestFlight"
    )
    expect(formatTestFlightSubscriptionStatus("Strong Ditto", 2)).toBe(
      "Plus - TestFlight"
    )
    expect(formatTestFlightSubscriptionStatus("Hero Ditto", 3)).toBe(
      "Pro - TestFlight"
    )
  })
})
