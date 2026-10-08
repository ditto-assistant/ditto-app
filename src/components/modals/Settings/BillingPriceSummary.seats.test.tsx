import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import BillingPriceSummary from "./BillingPriceSummary"
import { paygPlansFixture } from "./resourceBilling.test.fixtures"

describe("monthly seat-credit pricing", () => {
  it("summarizes Flex as a one-time deposit even when monthly fields are present", () => {
    const plan = paygPlansFixture().plans[0]!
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
    expect(summary).toHaveTextContent("Initial credit purchase$5.00")
    expect(summary).not.toHaveTextContent("$99.99")
  })
  it("shows no monthly fee for free plans", () => {
    const plan = {
      ...paygPlansFixture().plans[0]!,
      name: "Free",
      purchaseType: "free" as const,
      monthlyAmountCents: 0,
    }
    render(() => (
      <BillingPriceSummary
        plan={plan}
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
  })
  it("shows the included allowance for an older zero-price plan without purchaseType", () => {
    const plan = paygPlansFixture().plans.find(
      (plan) => plan.planKey === "pro"
    )!
    delete plan.purchaseType
    plan.monthlyAmountCents = 0
    render(() => (
      <BillingPriceSummary
        plan={plan}
        seats={4}
        creditUnitsPerUSD={1_000_000_000}
      />
    ))
    const summary = screen.getByRole("region", { name: "Pro pricing summary" })
    expect(summary).toHaveTextContent("$0.00 / month")
    expect(summary).toHaveTextContent(
      "Included usage each month$60.00 of credits"
    )
    expect(summary).toHaveTextContent("Licensed seats4")
  })
  it("uses included credit units at face value rather than repricing the allowance", () => {
    const plan = paygPlansFixture().plans.find(
      (plan) => plan.planKey === "pro"
    )!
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
    ).toHaveTextContent("$60.00 of credits")
  })
  it("charges every licensed seat on a retained per-seat Business contract", () => {
    // catalog_v4 Business: per-seat price with one included license entitlement.
    // IncludedSeats is not a free seat or a bundle price for perSeat contracts.
    const plan = {
      ...paygPlansFixture().plans.find((plan) => plan.planKey === "pro")!,
      planKey: "business",
      name: "Business",
      perSeat: true,
      includedSeats: 1,
      monthlyAmountCents: 2500,
      additionalSeatAmountCents: 0,
    }
    render(() => (
      <BillingPriceSummary
        plan={plan}
        seats={3}
        creditUnitsPerUSD={1_000_000_000}
      />
    ))
    expect(
      screen.getByRole("region", { name: "Business pricing summary" })
    ).toHaveTextContent("$75.00 / month")
  })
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
