import { expect, it } from "vitest"
import {
  BillingPlansSchema,
  BillingResourcesSchema,
  dollarsToCreditUnits,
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
