import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import { createHotkey } from "@tanstack/solid-hotkeys"
import BillingPriceSummary from "./BillingPriceSummary"
import { paygPlansFixture } from "./resourceBilling.test.fixtures"

describe("billing price disclosures", () => {
  it.each([1, 3])(
    "keeps seat/storage details without inventing monthly credits for a nonrecurring legacy plan (%s)",
    (seats) => {
      const plan = paygPlansFixture().plans.find(
        (plan) => plan.planKey === "free"
      )!
      plan.purchaseType = undefined
      plan.monthlyAmountCents = 0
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
        `${seats} ${seats === 1 ? "seat" : "seats"} ·`
      )
    }
  )
  it.each([1, 3])(
    "keeps the complete compact summary with %s licensed seats",
    (seats) => {
      const plan = paygPlansFixture().plans.find(
        (plan) => plan.planKey === "pro"
      )!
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
        `of credits each month · ${seats} ${seats === 1 ? "seat" : "seats"} ·`
      )
    }
  )
  it.each([false, true])(
    "preserves legacy recurring prices without a purchase type (compact %s)",
    (compact) => {
      const plan = paygPlansFixture().plans.find(
        (plan) => plan.planKey === "pro"
      )!
      delete plan.purchaseType
      render(() => (
        <BillingPriceSummary
          compact={compact}
          plan={plan}
          seats={4}
          creditUnitsPerUSD={1_000_000_000}
        />
      ))
      expect(
        screen.getByRole("region", { name: "Pro pricing summary" })
      ).toHaveTextContent("$97.00 / month")
    }
  )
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
  it("keeps price and prepaid policy visible with tap-accessible storage information", async () => {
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
    const trigger = screen.getByRole("button", { name: "Storage pricing" })
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    fireEvent.click(trigger)
    const info = await screen.findByRole("dialog", { name: "Storage pricing" })
    expect(info).toHaveTextContent(/Storage above your included allowance/)
    expect(
      screen.getByRole("link", { name: "Full pricing and billing terms" })
    ).toHaveAttribute("href", "https://heyditto.ai/pricing")
    expect(info).not.toHaveTextContent(
      /Stripe shows tax|Taxes do not add credits/
    )
    fireEvent.keyDown(info, { key: "Escape" })
    await waitFor(() =>
      expect(trigger).toHaveAttribute("aria-expanded", "false")
    )
  })
  it.each([false, true])(
    "owns Escape before the Settings shortcut (autofocus %s)",
    async (autofocus) => {
      const closeSettings = vi.fn()
      const plan = paygPlansFixture().plans.find(
        (plan) => plan.planKey === "pro"
      )!
      function SettingsHost() {
        createHotkey(
          "Escape",
          (event) => {
            if (event.defaultPrevented) return
            event.preventDefault()
            closeSettings()
          },
          { ignoreInputs: false, preventDefault: false, stopPropagation: false }
        )
        return (
          <BillingPriceSummary
            compact
            plan={plan}
            seats={4}
            creditUnitsPerUSD={1_000_000_000}
          />
        )
      }
      render(() => <SettingsHost />)
      const trigger = screen.getByRole("button", { name: "Storage pricing" })
      trigger.focus()
      fireEvent.click(trigger)
      const target = autofocus
        ? await screen.findByRole("link", {
            name: "Full pricing and billing terms",
          })
        : trigger
      fireEvent.keyDown(target, { key: "Escape" })
      await waitFor(() =>
        expect(trigger).toHaveAttribute("aria-expanded", "false")
      )
      expect(closeSettings).not.toHaveBeenCalled()
      await waitFor(() => expect(trigger).toHaveFocus())
      fireEvent.keyDown(trigger, { key: "Escape" })
      expect(closeSettings).toHaveBeenCalledOnce()
    }
  )
  it.each([false, true])(
    "uses catalog storage limits for deposit pricing (compact %s)",
    async (compact) => {
      const plan = paygPlansFixture().plans.find(
        (plan) => plan.purchaseType === "deposit"
      )!
      plan.name = "Future deposit"
      plan.includedRetentionBytes = 3_000_000_000
      plan.capacities.find(
        (capacity) => capacity.resource === "managed_object_bytes"
      )!.limit = 8_000_000_000
      render(() => (
        <BillingPriceSummary
          compact={compact}
          plan={plan}
          seats={1}
          creditUnitsPerUSD={1_000_000_000}
        />
      ))
      if (compact)
        fireEvent.click(screen.getByRole("button", { name: "Storage pricing" }))
      const region = compact
        ? await screen.findByRole("dialog", { name: "Storage pricing" })
        : screen.getByRole("region", {
            name: "Future deposit pricing summary",
          })
      expect(region).toHaveTextContent("8 GB storage quota")
      expect(region).toHaveTextContent("3 GB of included storage")
      expect(region).not.toHaveTextContent("Flex has a 5 GB")
    }
  )
  it("does not invent a storage quota when the catalog omits it", async () => {
    const plan = paygPlansFixture().plans.find(
      (plan) => plan.purchaseType === "deposit"
    )!
    plan.capacities = []
    render(() => (
      <BillingPriceSummary
        compact
        plan={plan}
        seats={1}
        creditUnitsPerUSD={1_000_000_000}
      />
    ))
    fireEvent.click(screen.getByRole("button", { name: "Storage pricing" }))
    const info = await screen.findByRole("dialog", { name: "Storage pricing" })
    expect(info).toHaveTextContent("1 GB of included storage")
    expect(info).not.toHaveTextContent(/quota/)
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
