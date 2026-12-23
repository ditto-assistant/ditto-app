import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import BillingPriceSummary from "./BillingPriceSummary"
import { plansFixture } from "./resourceBilling.test.fixtures"

describe("monthly seat-credit pricing", () => {
  it("summarizes Flex as a one-time deposit even when monthly fields are present", () => {
    const plan = plansFixture().plans[0]!
    plan.name = "Flex"
    plan.purchaseType = "deposit"
    plan.depositAmountCents = 500
    plan.monthlyAmountCents = 9999
    render(() => (
      <BillingPriceSummary
        plan={plan}
        seats={1}
        creditUnitsPerUSD={1_000_000_000}
      />
    ))
    const summary = screen.getByRole("region", {
      name: "Flex pricing summary",
    })
    expect(summary).toHaveTextContent("No monthly fee")
    expect(summary).toHaveTextContent("Starter credit pack5B credits ($5.00)")
    expect(summary).not.toHaveTextContent("$99.99")
  })
  it.each([false, true])(
    "shows no monthly fee for free plans with compact=%s",
    (compact) => {
      const plan = {
        ...plansFixture().plans[0]!,
        name: "Free",
        purchaseType: "free" as const,
        monthlyAmountCents: 0,
      }
      render(() => (
        <BillingPriceSummary
          plan={plan}
          compact={compact}
          seats={1}
          creditUnitsPerUSD={1_000_000_000}
        />
      ))
      expect(
        screen.getByRole("region", { name: "Free pricing summary" })
      ).toHaveTextContent("No monthly fee")
      expect(
        screen.getByRole("region", { name: "Free pricing summary" })
      ).not.toHaveTextContent("/ month")
    }
  )
  it("uses included credit units at face value rather than repricing the allowance", () => {
    const plan = plansFixture().plans.find((plan) => plan.planKey === "pro")!
    const inference = plan.resources.find(
      (row) => row.resource === "inference"
    )!
    inference.creditUnitsPerQuantity = 7
    inference.rateQuantity = 3
    render(() => (
      <BillingPriceSummary
        plan={plan}
        seats={4}
        creditUnitsPerUSD={1_000_000_000}
      />
    ))
    expect(
      screen.getByRole("region", { name: "Pro pricing summary" })
    ).toHaveTextContent("Shared monthly usage")
  })
})
