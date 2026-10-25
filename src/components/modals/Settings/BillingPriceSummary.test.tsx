import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import BillingPriceSummary from "./BillingPriceSummary"
import { plansFixture } from "./resourceBilling.test.fixtures"

describe("billing price disclosures", () => {
  it.each([1, 3])(
    "keeps seat details without inventing monthly credits for the free plan (%s)",
    (seats) => {
      const plan = plansFixture().plans.find((plan) => plan.planKey === "free")!
      plan.resources = []
      render(() => (
        <BillingPriceSummary
          compact
          plan={plan}
          seats={seats}
          creditUnitsPerUSD={1_000_000_000}
        />
      ))
      const summary = screen.getByRole("region", {
        name: `${plan.name} pricing summary`,
      })
      expect(summary).toHaveTextContent("No monthly fee")
      expect(summary).not.toHaveTextContent("of credits each month")
      expect(summary).toHaveTextContent(
        `${seats} ${seats === 1 ? "seat" : "seats"}`
      )
      expect(summary).not.toHaveTextContent("GB")
    }
  )
  it.each([1, 3])(
    "keeps the complete compact summary with %s licensed seats",
    (seats) => {
      const plan = plansFixture().plans.find((plan) => plan.planKey === "pro")!
      render(() => (
        <BillingPriceSummary
          compact
          plan={plan}
          seats={seats}
          creditUnitsPerUSD={1_000_000_000}
        />
      ))
      expect(
        screen.getByRole("region", { name: "Pro pricing summary" })
      ).toHaveTextContent(
        `of credits each month · ${seats} ${seats === 1 ? "seat" : "seats"}`
      )
    }
  )
  it("includes the Pro allowance and additional-seat credits in the review", () => {
    const plan = plansFixture().plans.find((plan) => plan.planKey === "pro")!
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
  it("keeps price and prepaid policy visible with a link to the full pricing terms", () => {
    const plan = plansFixture().plans.find((plan) => plan.planKey === "pro")!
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
    expect(region).not.toHaveTextContent(/storage|GB/i)
    expect(
      screen.getByText(/Additional usage uses existing purchased credits/)
    ).toBeVisible()
    expect(
      screen.getByRole("link", { name: "Full pricing and billing terms" })
    ).toHaveAttribute("href", "https://heyditto.ai/pricing")
  })
  it("excludes non-credit inference quantities from the dollar-denominated review", () => {
    const plan = plansFixture().plans.find((plan) => plan.planKey === "solo")!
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
    const plan = plansFixture().plans.find(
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
