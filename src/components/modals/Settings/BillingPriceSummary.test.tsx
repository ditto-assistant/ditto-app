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
        `Shared monthly usage · ${seats} ${seats === 1 ? "seat" : "seats"}`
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
    ).toHaveTextContent("Shared monthly usage")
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
    expect(region).toHaveTextContent("Shared monthly usage")
    expect(region).not.toHaveTextContent(/storage|GB/i)
    expect(screen.getByText(/uses your credit balance/)).toHaveTextContent(
      "Auto-refill stays off unless you turn it on."
    )
    expect(region).not.toHaveTextContent(/authorize automatic refills/)
    expect(
      screen.getByRole("link", { name: "Full pricing and billing terms" })
    ).toHaveAttribute("href", "https://heyditto.ai/pricing")
  })
  it("omits the pricing link when hidePricingLink is set", () => {
    const plan = plansFixture().plans.find((plan) => plan.planKey === "pro")!
    render(() => (
      <BillingPriceSummary
        compact
        hidePricingLink
        plan={plan}
        seats={4}
        creditUnitsPerUSD={1_000_000_000}
      />
    ))
    expect(
      screen.queryByRole("link", { name: "Full pricing and billing terms" })
    ).toBeNull()
  })
  it("explains the starter pack, its credits and its refills in plain words", () => {
    const plan = plansFixture().plans.find(
      (plan) => plan.purchaseType === "deposit"
    )!
    plan.features.paidChatConnections = true
    render(() => (
      <BillingPriceSummary
        compact
        plan={plan}
        seats={1}
        creditUnitsPerUSD={1_000_000_000}
      />
    ))
    const region = screen.getByRole("region", {
      name: `${plan.name} pricing summary`,
    })
    expect(region).toHaveTextContent("$5.00 starter pack")
    expect(region).toHaveTextContent(
      "No subscription or monthly fee. Your $5.00 starter pack adds 5B credits to your balance."
    )
    expect(region).toHaveTextContent(
      "On-device chat connections are free. AI replies use credits."
    )
    expect(region).toHaveTextContent(
      "Activating pay as you go sets up auto-refill with a monthly refill cap you control, and you can change or turn it off anytime."
    )
    expect(region).not.toHaveTextContent(/top-up|fee reserve/i)
    expect(region).not.toHaveTextContent(/stays off unless/)
  })
  it("keeps the starter pack disclosure for a zero-dollar deposit", () => {
    const plan = plansFixture().plans.find(
      (plan) => plan.purchaseType === "deposit"
    )!
    plan.depositAmountCents = 0
    render(() => (
      <BillingPriceSummary
        compact
        plan={plan}
        seats={1}
        creditUnitsPerUSD={1_000_000_000}
      />
    ))
    expect(
      screen.getByRole("region", { name: `${plan.name} pricing summary` })
    ).toHaveTextContent(
      "Your $0.00 starter pack adds 0 credits to your balance."
    )
  })
  it("names no deposit amount or unlock when the catalogue omits them", () => {
    const plan = plansFixture().plans.find(
      (plan) => plan.purchaseType === "deposit"
    )!
    delete plan.depositAmountCents
    plan.features.paidChatConnections = false
    render(() => (
      <BillingPriceSummary
        compact
        plan={plan}
        seats={1}
        creditUnitsPerUSD={1_000_000_000}
      />
    ))
    const region = screen.getByRole("region", {
      name: `${plan.name} pricing summary`,
    })
    expect(region).toHaveTextContent("No subscription or monthly fee.")
    expect(region).not.toHaveTextContent(/\$\d/)
    expect(region).not.toHaveTextContent(/chat connections/)
  })
  it("excludes non-credit inference quantities from the credit-denominated review", () => {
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
    ).toHaveTextContent("Monthly usage included")
    expect(screen.queryByText("10B credits")).not.toBeInTheDocument()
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
