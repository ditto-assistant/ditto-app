import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import BillingPriceSummary from "./BillingPriceSummary"
import { paygPlansFixture } from "./resourceBilling.test.fixtures"

describe("billing price disclosures", () => {
  it("includes the Pro allowance and additional-seat credits in the review", () => {
    const plan = paygPlansFixture().plans.find(
      (plan) => plan.planKey === "pro"
    )!
    render(() => (
      <BillingPriceSummary
        plan={plan}
        seats={6}
        creditUnitsPerUSD={1_000_000_000}
      />
    ))
    expect(
      screen.getByRole("region", { name: "Pro pricing summary" })
    ).toHaveTextContent("$80.00 of credits")
    expect(
      screen.getByRole("region", { name: "Pro pricing summary" })
    ).toHaveTextContent("$147.00 / month")
  })
  it("keeps price and prepaid policy visible while secondary billing details start closed", () => {
    const plan = paygPlansFixture().plans.find(
      (plan) => plan.planKey === "pro"
    )!
    render(() => (
      <BillingPriceSummary
        compact
        plan={plan}
        seats={6}
        creditUnitsPerUSD={1_000_000_000}
      />
    ))
    const region = screen.getByRole("region", { name: "Pro pricing summary" })
    expect(region).toHaveTextContent("$147.00 / month")
    expect(region).toHaveTextContent("$80.00 of credits each month")
    expect(screen.getByText(/Additional usage varies/)).toBeVisible()
    const details = screen
      .getByText("Billing details and storage rates")
      .closest("details")!
    expect(details.open).toBe(false)
    expect(details).toHaveTextContent(/Storage above included retention/)
  })
  it("excludes non-credit inference quantities from the dollar-denominated review", () => {
    const plan = paygPlansFixture().plans.find(
      (plan) => plan.planKey === "solo"
    )!
    plan.resources.find((row) => row.resource === "inference")!.quantityUnit =
      "standard_unit"
    render(() => (
      <BillingPriceSummary
        plan={plan}
        seats={1}
        creditUnitsPerUSD={1_000_000_000}
      />
    ))
    expect(
      screen.getByRole("region", { name: "Plus pricing summary" })
    ).toHaveTextContent("$0.00 of credits")
    expect(screen.queryByText("$10.00")).not.toBeInTheDocument()
  })
  it("displays an unavailable deposit amount without inventing a zero-dollar price", () => {
    const plan = paygPlansFixture().plans.find(
      (plan) => plan.purchaseType === "deposit"
    )!
    delete plan.depositAmountCents
    render(() => (
      <BillingPriceSummary
        plan={plan}
        seats={1}
        creditUnitsPerUSD={1_000_000_000}
      />
    ))
    expect(screen.getByText("—")).toBeInTheDocument()
    expect(screen.queryByText("$0.00")).not.toBeInTheDocument()
  })
})
