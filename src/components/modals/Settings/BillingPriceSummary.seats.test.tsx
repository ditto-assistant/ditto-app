import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import BillingPriceSummary from "./BillingPriceSummary"
import { paygPlansFixture } from "./resourceBilling.test.fixtures"

describe("monthly seat-credit pricing", () => {
  it.each([
    { perSeat: true, credits: "$360.00" },
    { perSeat: false, credits: "$80.00" },
  ])("counts credits once for perSeat=$perSeat", ({ perSeat, credits }) => {
    const plan = paygPlansFixture().plans.find(
      (plan) => plan.planKey === "pro"
    )!
    plan.perSeat = perSeat
    render(() => (
      <BillingPriceSummary
        plan={plan}
        seats={6}
        creditUnitsPerUSD={1_000_000_000}
      />
    ))
    expect(
      screen.getByRole("region", { name: "Pro pricing summary" })
    ).toHaveTextContent(`${credits} of credits`)
  })
})
