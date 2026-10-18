import { expect, it } from "vitest"
import {
  BillingPlansSchema,
  BillingResourcesSchema,
  dollarsToCreditUnits,
  flexiblePlanRestricts,
} from "./billingResources"
import {
  plansFixture,
  resourcesFixture,
} from "@/components/modals/Settings/resourceBilling.test.fixtures"
it.each([100000.5, Number.MAX_SAFE_INTEGER + 1])(
  "rejects unsupported credit denomination %s at the API boundary",
  (creditUnitsPerUSD) => {
    expect(
      BillingPlansSchema.safeParse({ ...plansFixture(), creditUnitsPerUSD })
        .success
    ).toBe(false)
    expect(
      BillingResourcesSchema.safeParse({
        ...resourcesFixture(),
        creditUnitsPerUSD,
      }).success
    ).toBe(false)
  }
)
it("accepts the backend integer denomination and preserves exact-only budget conversion", () => {
  expect(BillingResourcesSchema.safeParse(resourcesFixture()).success).toBe(
    true
  )
  expect(dollarsToCreditUnits("12.53", 4166)).toBeNull()
  expect(dollarsToCreditUnits("10", 1_000_000_000)).toBe(10_000_000_000)
})

it("keeps unknown entitlements fail closed and honors explicit legacy rights", () => {
  expect(flexiblePlanRestricts(undefined, "manualModels")).toBe(true)
  expect(flexiblePlanRestricts(undefined, "paidChatConnections")).toBe(true)
  expect(
    flexiblePlanRestricts(
      resourcesFixture({
        status: "active",
        billingModel: "flexible_credits",
        features: { ...resourcesFixture().features, manualModels: false },
      }),
      "manualModels"
    )
  ).toBe(true)
  expect(
    flexiblePlanRestricts(
      resourcesFixture({
        status: "active",
        planKey: "pro",
        billingModel: "flexible_credits",
        features: { ...resourcesFixture().features, manualModels: true },
      }),
      "manualModels"
    )
  ).toBe(false)
  expect(
    flexiblePlanRestricts(
      resourcesFixture({ status: "legacy", billingModel: undefined }),
      "manualModels"
    )
  ).toBe(false)
  // An unfunded org snapshot carries no billingModel; the server refuses
  // manual models there, so the picker must not offer them.
  expect(
    flexiblePlanRestricts(
      resourcesFixture({
        status: "unfunded",
        payerScope: "company",
        billingModel: undefined,
      }),
      "manualModels"
    )
  ).toBe(true)
})
