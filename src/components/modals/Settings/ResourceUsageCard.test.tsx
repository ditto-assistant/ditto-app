import { render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { resourcesFixture } from "./resourceBilling.test.fixtures"
import ResourceUsageCard from "./ResourceUsageCard"

const mocks = vi.hoisted(() => ({
  snapshot: undefined as ReturnType<typeof resourcesFixture> | undefined,
  save: vi.fn(),
  weeklyLimitsEnabled: false,
}))
vi.mock("./UsageForecast", () => ({ default: () => null }))
vi.mock("@/hooks/useFeatures", () => ({
  useCachedFeature: () => () => mocks.weeklyLimitsEnabled,
}))
vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: () => ({
    snapshot: () => mocks.snapshot,
    query: { isError: false },
  }),
}))
vi.mock("@/api/billingResources", async (original) => ({
  ...(await original<typeof import("@/api/billingResources")>()),
  updateResourceSpending: mocks.save,
}))

describe("resource credit usage", () => {
  beforeEach(() => {
    mocks.snapshot = resourcesFixture()
    mocks.save.mockReset()
    mocks.weeklyLimitsEnabled = false
  })

  it.each([
    ["free", "Free"],
    ["payg", "Flex"],
  ])("names the %s plan Pay as you go, not %s", (planKey, planName) => {
    mocks.snapshot = resourcesFixture({ planKey, planName })
    render(() => <ResourceUsageCard />)
    expect(screen.getByText("Pay as you go")).toBeTruthy()
    expect(screen.queryByText(planName)).toBeNull()
  })

  it.each(["free", "deposit", "subscription"] as const)(
    "shows existing credits without requiring usage consent or a budget for %s",
    (purchaseType) => {
      const current = resourcesFixture({ purchaseType })
      mocks.snapshot = {
        ...current,
        wallet: {
          ...current.wallet,
          overageEnabled: false,
          spendingBudgetCreditUnits: 1,
        },
      }
      render(() => <ResourceUsageCard />)
      expect(screen.getByText("Credit balance")).toBeTruthy()
      expect(screen.getByText("25B credits")).toBeTruthy()
      expect(screen.getByText("5B credits")).toBeTruthy()
      expect(screen.getByText("20B credits")).toBeTruthy()
      expect(
        screen.getByText(
          /Monthly usage is applied first, then your credit balance\./
        )
      ).toBeTruthy()
      expect(
        screen.getByText(/Purchase limits apply only to automatic refills\./)
      ).toBeTruthy()
      expect(screen.queryByRole("checkbox")).toBeNull()
      expect(
        screen.queryByLabelText("Monthly paid usage budget (USD)")
      ).toBeNull()
      expect(
        screen.queryByRole("button", { name: "Save usage budget" })
      ).toBeNull()
      expect(mocks.save).not.toHaveBeenCalled()
    }
  )

  it("describes one shared allowance without showing storage capacity", () => {
    mocks.snapshot = resourcesFixture({
      billingModel: "flexible_credits",
      purchaseType: "subscription",
      periodEnd: "2026-11-01T00:00:00Z",
    })
    render(() => <ResourceUsageCard />)
    expect(
      screen.getByText("Your plan covers usage across resources.")
    ).toBeTruthy()
    expect(screen.getByText(/This usage allowance period ends:/)).toBeTruthy()
    expect(screen.getByText("Spaces")).toBeTruthy()
    expect(screen.queryByText(/storage|GB/i)).toBeNull()
  })

  it("shows one flexible allowance without separate save and voice quotas", () => {
    mocks.snapshot = resourcesFixture({
      billingModel: "flexible_credits",
      flexibleAllowance: {
        granted: 10000000000,
        used: 2000000000,
        reserved: 1000000000,
        remaining: 7000000000,
      },
    })
    render(() => <ResourceUsageCard />)
    expect(
      screen.getByText(/20% used · 10% reserved · 70% remaining/)
    ).toBeTruthy()
    expect(
      screen.getByRole("progressbar", { name: "Monthly usage" })
    ).toBeTruthy()
    expect(screen.queryByText("Standard memory saves")).toBeNull()
    expect(screen.queryByText("Voice minutes")).toBeNull()
  })

  it("never displays an owner's personal balance on the owner-funded org surface", () => {
    mocks.snapshot = resourcesFixture({
      billingModel: "flexible_credits",
      ownerFunded: true,
      fundingOwnerUID: "owner",
    })
    render(() => <ResourceUsageCard companyId="org" canManage />)
    expect(screen.queryByText("Credit balance")).toBeNull()
    expect(screen.queryByText(/Monthly usage is applied first/)).toBeNull()
  })

  it.each(["free", "deposit"] as const)(
    "does not invent a monthly allowance for %s access",
    (purchaseType) => {
      mocks.snapshot = resourcesFixture({
        billingModel: "flexible_credits",
        purchaseType,
        planKey: purchaseType === "deposit" ? "payg" : "free",
        flexibleAllowance: undefined,
      })
      render(() => <ResourceUsageCard />)
      expect(
        screen.getByText(
          /Your credit balance pays for usage on Pay as you go\./
        )
      ).toBeTruthy()
      expect(screen.queryByText(/Monthly allowances reset/)).toBeNull()
      expect(
        screen.queryByRole("progressbar", { name: "Monthly usage" })
      ).toBeNull()
    }
  )

  it.each(["free", "deposit"] as const)(
    "shows only the credit balance, not an empty allowance, for %s (DITTO-2647)",
    (purchaseType) => {
      const current = resourcesFixture({
        billingModel: "flexible_credits",
        purchaseType,
        planKey: purchaseType === "deposit" ? "payg" : "free",
        // What the backend reports for Free and Flex: no monthly grant.
        flexibleAllowance: { granted: 0, used: 0, reserved: 0, remaining: 0 },
      })
      mocks.snapshot = {
        ...current,
        wallet: {
          ...current.wallet,
          balance: 1_000_000_000,
          reserved: 0,
          available: 1_000_000_000,
        },
      }
      render(() => <ResourceUsageCard />)
      expect(screen.queryByText("Monthly usage")).toBeNull()
      expect(screen.queryByText(/used of/)).toBeNull()
      expect(
        screen.getByText("Credit balance").nextElementSibling
      ).toHaveTextContent("1B credits")
    }
  )

  it("keeps an included allowance visible once it has been used up", () => {
    mocks.snapshot = resourcesFixture({
      billingModel: "flexible_credits",
      flexibleAllowance: {
        granted: 10000000000,
        used: 10000000000,
        reserved: 0,
        remaining: 0,
      },
    })
    render(() => <ResourceUsageCard />)
    expect(screen.getByText(/100% used/)).toBeTruthy()
  })

  it("shows a payment reconciliation hold while keeping stored data accessible", () => {
    const current = resourcesFixture()
    mocks.snapshot = {
      ...current,
      wallet: { ...current.wallet, paymentHold: true },
    }
    render(() => <ResourceUsageCard />)
    expect(screen.getByText(/refunded or disputed payment/)).toBeTruthy()
    expect(screen.getByText(/reading, export and deletion/)).toBeTruthy()
  })

  it("omits progress for zero capacity and retains positive capacity progress", () => {
    mocks.snapshot = resourcesFixture({
      capacities: [
        { resource: "app", limit: 0, used: 0, reserved: 0 },
        { resource: "published_site", limit: 2, used: 1, reserved: 0 },
      ],
    })
    render(() => <ResourceUsageCard />)
    expect(
      screen.queryByRole("progressbar", { name: "Developer-distribution apps" })
    ).toBeNull()
    expect(
      screen.getByRole("progressbar", { name: "Published sites" })
    ).toHaveAttribute("max", "2")
  })

  // DITTO-4146: this row read "agent_email".
  it("never shows a resource's internal key", () => {
    mocks.snapshot = resourcesFixture({
      capacities: [
        { resource: "agent_email", limit: 1, used: 0, reserved: 0 },
        { resource: "some_new_thing", limit: 1, used: 0, reserved: 0 },
      ],
    })
    render(() => <ResourceUsageCard />)
    expect(screen.getByText("Agent email")).toBeTruthy()
    expect(screen.getByText("Some new thing")).toBeTruthy()
    expect(screen.queryByText(/agent_email|some_new_thing/)).toBeNull()
  })

  it("shows spaces as unlimited, with no progress toward a cap", () => {
    mocks.snapshot = resourcesFixture({
      capacities: [{ resource: "space", limit: -1, used: 37, reserved: 0 }],
    })
    render(() => <ResourceUsageCard />)
    expect(screen.getByText("Spaces")).toBeTruthy()
    expect(screen.getByText(/37 \/\s*Unlimited/)).toBeTruthy()
    expect(screen.queryByRole("progressbar", { name: "Spaces" })).toBeNull()
  })

  it("shows saved and active workflows as unlimited, with no progress toward a cap", () => {
    mocks.snapshot = resourcesFixture({
      capacities: [
        { resource: "active_workflow", limit: -1, used: 140, reserved: 0 },
        { resource: "saved_workflow", limit: -1, used: 260, reserved: 0 },
      ],
    })
    render(() => <ResourceUsageCard />)
    expect(screen.getByText(/140 \/\s*Unlimited/)).toBeTruthy()
    expect(screen.getByText(/260 \/\s*Unlimited/)).toBeTruthy()
    expect(
      screen.queryByRole("progressbar", { name: "Active workflows" })
    ).toBeNull()
    expect(
      screen.queryByRole("progressbar", { name: "Saved workflows" })
    ).toBeNull()
  })

  it("hides unavailable allowances without inventing a quota", () => {
    mocks.snapshot = resourcesFixture({
      status: "unavailable",
      enabled: false,
      resources: [],
      capacities: [],
    })
    render(() => <ResourceUsageCard />)
    expect(screen.queryByText("Usage & resource limits")).toBeNull()
  })

  it("keeps the monthly allowance view when weekly_subscription_limits is off", () => {
    mocks.weeklyLimitsEnabled = false
    mocks.snapshot = resourcesFixture({
      billingModel: "flexible_credits",
      flexibleAllowance: {
        granted: 10_000_000_000,
        used: 2_000_000_000,
        reserved: 0,
        remaining: 8_000_000_000,
      },
      weeklyLimit: {
        weekStart: "2026-12-21T00:00:00Z",
        weekEnd: "2026-12-28T00:00:00Z",
        resetDay: "Monday",
        included: 3_000_000_000,
        bonusIncluded: 0,
        totalLimit: 3_000_000_000,
        used: 1_000_000_000,
        reserved: 0,
        remaining: 2_000_000_000,
        unlimitedActive: false,
      },
    })
    render(() => <ResourceUsageCard />)
    expect(screen.getByText("Monthly usage")).toBeTruthy()
    expect(screen.queryByText("Weekly usage")).toBeNull()
  })

  it("renders weekly limit meter, reset countdown and migration notice when flag is on", () => {
    mocks.weeklyLimitsEnabled = true
    mocks.snapshot = resourcesFixture({
      billingModel: "flexible_credits",
      purchaseType: "subscription",
      flexibleAllowance: {
        granted: 10_000_000_000,
        used: 2_000_000_000,
        reserved: 0,
        remaining: 8_000_000_000,
      },
      weeklyLimit: {
        weekStart: "2026-12-21T00:00:00Z",
        weekEnd: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString(),
        resetDay: "Monday",
        included: 3_000_000_000,
        bonusIncluded: 1_500_000_000,
        totalLimit: 4_500_000_000,
        used: 1_000_000_000,
        reserved: 500_000_000,
        remaining: 3_000_000_000,
        unlimitedActive: false,
        migrationNotice: {
          migratedAt: "2026-12-22T00:00:00Z",
          firstWeekStart: "2026-12-21T00:00:00Z",
          monthlyPeriodEnd: "2027-01-10T00:00:00Z",
          monthlyRemainingCredits: 10_500_000_000,
          graceCredits: 1_500_000_000,
          remainingWeeks: 3,
        },
      },
    })
    render(() => <ResourceUsageCard />)
    expect(screen.getByText("Weekly usage")).toBeTruthy()
    expect(screen.getByText("67% remaining")).toBeTruthy()
    expect(
      screen.getByRole("progressbar", { name: "Weekly usage" })
    ).toBeTruthy()
    expect(screen.getByText(/22% used · 11% reserved/)).toBeTruthy()
    expect(screen.getByText(/extra usage this week/)).toBeTruthy()
    expect(
      screen.getByText(
        /Weekly usage is applied first, then your top-up credit balance\./
      )
    ).toBeTruthy()
    expect(screen.queryByText("Monthly usage")).toBeNull()
  })

  it("refreshes the weekly reset countdown over time and omits empty parentheses once elapsed", async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date("2026-12-27T23:58:00Z"))
      mocks.weeklyLimitsEnabled = true
      mocks.snapshot = resourcesFixture({
        billingModel: "flexible_credits",
        purchaseType: "subscription",
        weeklyLimit: {
          weekStart: "2026-12-21T00:00:00Z",
          weekEnd: "2026-12-28T00:00:00Z",
          resetDay: "Monday",
          included: 3_000_000_000,
          bonusIncluded: 0,
          totalLimit: 3_000_000_000,
          used: 500_000_000,
          reserved: 0,
          remaining: 2_500_000_000,
          unlimitedActive: false,
        },
      })
      render(() => <ResourceUsageCard />)
      expect(screen.getByText(/Resets Monday \(2m\)/)).toBeTruthy()
      await vi.advanceTimersByTimeAsync(60_000)
      flush()
      expect(screen.getByText(/Resets Monday \(1m\)/)).toBeTruthy()
      await vi.advanceTimersByTimeAsync(120_000)
      flush()
      expect(screen.getByText(/^Resets Monday$/)).toBeTruthy()
      expect(screen.queryByText(/\(\)/)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("hides the capped summary and progress meter when unlimitedActive is true with or without unlimitedUntil", () => {
    mocks.weeklyLimitsEnabled = true
    mocks.snapshot = resourcesFixture({
      billingModel: "flexible_credits",
      purchaseType: "subscription",
      weeklyLimit: {
        weekStart: "2026-12-21T00:00:00Z",
        weekEnd: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString(),
        resetDay: "Monday",
        included: 3_000_000_000,
        bonusIncluded: 0,
        totalLimit: 3_000_000_000,
        used: 3_000_000_000,
        reserved: 0,
        remaining: 0,
        unlimitedActive: true,
        unlimitedUntil: "2026-12-28T00:00:00Z",
      },
    })
    const first = render(() => <ResourceUsageCard />)
    expect(screen.getByText("Weekly limit temporarily lifted")).toBeTruthy()
    expect(
      screen.getByText(/Weekly limit temporarily lifted until/)
    ).toBeTruthy()
    expect(screen.queryByText(/credits this week, resets Monday/)).toBeNull()
    expect(
      screen.queryByRole("progressbar", { name: "Weekly usage" })
    ).toBeNull()
    first.unmount()

    mocks.snapshot = resourcesFixture({
      billingModel: "flexible_credits",
      purchaseType: "subscription",
      weeklyLimit: {
        weekStart: "2026-12-21T00:00:00Z",
        weekEnd: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString(),
        resetDay: "Monday",
        included: 3_000_000_000,
        bonusIncluded: 0,
        totalLimit: 3_000_000_000,
        used: 3_000_000_000,
        reserved: 0,
        remaining: 0,
        unlimitedActive: true,
      },
    })
    render(() => <ResourceUsageCard />)
    expect(screen.getByText("Weekly limit temporarily lifted")).toBeTruthy()
    expect(
      screen.getByText(
        /Your weekly limit is temporarily lifted while an override is active\./
      )
    ).toBeTruthy()
    expect(screen.queryByText(/credits this week, resets Monday/)).toBeNull()
    expect(
      screen.queryByRole("progressbar", { name: "Weekly usage" })
    ).toBeNull()
  })
})
