import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { resourcesFixture } from "./resourceBilling.test.fixtures"
import ResourceUsageCard from "./ResourceUsageCard"
const mocks = vi.hoisted(() => ({
  snapshotAccessor: undefined as
    | (() => ReturnType<typeof resourcesFixture>)
    | undefined,
  snapshot: undefined as ReturnType<typeof resourcesFixture> | undefined,
  save: vi.fn(),
  refetch: vi.fn(),
  error: false,
  native: false,
  notify: vi.fn(),
}))
vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: () => ({
    snapshot: () => mocks.snapshotAccessor?.() ?? mocks.snapshot,
    query: { isError: mocks.error, refetch: mocks.refetch },
  }),
}))
vi.mock("@/api/billingResources", async (original) => ({
  ...(await original<typeof import("@/api/billingResources")>()),
  updateResourceSpending: mocks.save,
}))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => mocks.native }))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notify }))
describe("resource spending controls", () => {
  beforeEach(() => {
    mocks.snapshotAccessor = undefined
    mocks.snapshot = resourcesFixture()
    mocks.save.mockReset().mockResolvedValue(resourcesFixture())
    mocks.refetch.mockReset()
    mocks.error = false
    mocks.native = false
    mocks.notify.mockReset()
  })
  it("reports a same-payer authoritative mismatch and retains the edited budget", async () => {
    mocks.refetch.mockResolvedValue({
      data: resourcesFixture(),
      isSuccess: true,
    })
    render(() => <ResourceUsageCard />)
    const budget = screen.getByLabelText("Monthly paid usage budget (USD)")
    fireEvent.input(budget, { target: { value: "10" } })
    fireEvent.click(screen.getByRole("button", { name: "Save usage budget" }))
    await waitFor(() => expect(mocks.notify).toHaveBeenCalledOnce())
    expect(budget).toHaveValue("10")
    expect(
      screen.getByRole("button", { name: "Save usage budget" })
    ).toBeEnabled()
  })
  it("preserves a hydrated budget that cannot be represented in whole cents", async () => {
    const current = resourcesFixture({ creditUnitsPerUSD: 3 })
    current.wallet.spendingBudgetCreditUnits = 1
    mocks.snapshot = current
    render(() => <ResourceUsageCard />)
    fireEvent.click(
      screen.getByLabelText(/Allow purchased credits to fund usage after/)
    )
    const save = screen.getByRole("button", { name: "Save usage budget" })
    expect(save).toBeEnabled()
    fireEvent.click(save)
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({ spendingBudgetCreditUnits: 1 }),
        undefined
      )
    )
  })
  it.each([
    "0.33333333333333330",
    "00.333333333333333300",
    " 0.3333333333333333 ",
  ])(
    "preserves exact existing units for equivalent displayed decimal %s",
    async (value) => {
      const current = resourcesFixture({ creditUnitsPerUSD: 3 })
      current.wallet.spendingBudgetCreditUnits = 1
      mocks.snapshot = current
      render(() => <ResourceUsageCard />)
      fireEvent.input(
        screen.getByLabelText("Monthly paid usage budget (USD)"),
        {
          target: { value },
        }
      )
      const save = screen.getByRole("button", { name: "Save usage budget" })
      expect(save).toBeEnabled()
      fireEvent.click(save)
      await waitFor(() =>
        expect(mocks.save).toHaveBeenCalledWith(
          expect.objectContaining({ spendingBudgetCreditUnits: 1 }),
          undefined
        )
      )
    }
  )
  it.each(["0.33333333333333331", "0.33333333333333329", "", " "])(
    "rejects an inexact or empty edited budget %s without a payment authorization",
    (value) => {
      const current = resourcesFixture({ creditUnitsPerUSD: 3 })
      current.wallet.spendingBudgetCreditUnits = 1
      mocks.snapshot = current
      render(() => <ResourceUsageCard />)
      fireEvent.input(
        screen.getByLabelText("Monthly paid usage budget (USD)"),
        {
          target: { value },
        }
      )
      const save = screen.getByRole("button", { name: "Save usage budget" })
      expect(save).toBeDisabled()
      fireEvent.click(save)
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
      screen.getByText(
        "One shared credit allowance funds usage across resources."
      )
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
    expect(screen.getByText(/\$2.00 used of \$10.00/)).toBeTruthy()
    expect(
      screen.getByRole("progressbar", { name: "Flexible usage allowance" })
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
    expect(screen.queryByText("Purchased-credit balance")).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Save usage budget" })
    ).toBeNull()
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
        screen.getByText(/There is no monthly credit reset\./)
      ).toBeTruthy()
      // Wallet credits fund ordinary usage; the overage budget only governed storage.
      expect(
        screen.queryByRole("button", { name: "Save usage budget" })
      ).toBeNull()
      expect(screen.queryByText(/Monthly allowances reset/)).toBeNull()
      expect(
        screen.queryByRole("progressbar", { name: "Flexible usage allowance" })
      ).toBeNull()
      expect(screen.queryByText("Standard memory saves")).toBeNull()
      expect(screen.queryByText("Memory retrieval units")).toBeNull()
    }
  )
  it("keeps wallet reservation separate from available balance and usage budgets", () => {
    render(() => <ResourceUsageCard />)
    expect(screen.getByText("$25.00")).toBeTruthy()
    expect(screen.getByText("$5.00")).toBeTruthy()
    expect(screen.getByText("$20.00")).toBeTruthy()
    expect(
      screen.getByText(/automatic recharge budget separately/)
    ).toBeTruthy()
    expect(
      (
        screen.getByLabelText(
          "Monthly paid usage budget (USD)"
        ) as HTMLInputElement
      ).value
    ).toBe("0")
  })
  it("allows a zero paid-overage budget without touching included grants or recharging", async () => {
    render(() => <ResourceUsageCard />)
    fireEvent.click(screen.getByRole("button", { name: "Save usage budget" }))
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(
        { overageEnabled: false, spendingBudgetCreditUnits: 0 },
        undefined
      )
    )
    expect(mocks.refetch).toHaveBeenCalledTimes(1)
  })
  it("shows a payment reconciliation hold while keeping stored data accessible", () => {
    const current = resourcesFixture()
    mocks.snapshot = resourcesFixture({
      wallet: { ...current.wallet, paymentHold: true },
    })
    render(() => <ResourceUsageCard />)
    expect(screen.getByText(/refunded or disputed payment/)).toBeTruthy()
    expect(screen.getByText(/reading, export and deletion/)).toBeTruthy()
  })
  it("requires explicit overage consent and converts the usage cap to credit units", async () => {
    render(() => <ResourceUsageCard />)
    fireEvent.click(screen.getByRole("checkbox"))
    fireEvent.input(screen.getByLabelText("Monthly paid usage budget (USD)"), {
      target: { value: "12.50" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save usage budget" }))
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(
        { overageEnabled: true, spendingBudgetCreditUnits: 12500000000 },
        undefined
      )
    )
  })
  it("disables budgets that cannot convert into integral credit units", () => {
    mocks.snapshot = resourcesFixture({ creditUnitsPerUSD: 4166 })
    render(() => <ResourceUsageCard />)
    const budget = screen.getByLabelText("Monthly paid usage budget (USD)")
    fireEvent.input(budget, { target: { value: "12.53" } })
    expect(
      screen.getByRole("button", { name: "Save usage budget" })
    ).toBeDisabled()
    fireEvent.input(budget, { target: { value: "50" } })
    expect(
      screen.getByRole("button", { name: "Save usage budget" })
    ).not.toBeDisabled()
  })
  it.each(["success", "error", "payer-change"])(
    "reloads conflict limits authoritatively (%s)",
    async (outcome) => {
      const initial = resourcesFixture()
      const [snapshot, setSnapshot] = createSignal(initial)
      mocks.snapshotAccessor = snapshot
      render(() => <ResourceUsageCard />)
      const budget = screen.getByLabelText("Monthly paid usage budget (USD)")
      fireEvent.input(budget, { target: { value: "50" } })
      setSnapshot({
        ...initial,
        wallet: { ...initial.wallet, overageEnabled: true },
      })
      let finish!: (value: unknown) => void
      mocks.refetch.mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve
          })
      )
      fireEvent.click(
        screen.getByRole("button", { name: "Reload current limits" })
      )
      expect(mocks.refetch).toHaveBeenCalledOnce()
      expect(budget).toHaveValue("50")
      expect(
        screen.getByRole("button", { name: "Save usage budget" })
      ).toBeDisabled()
      const fresh = {
        ...initial,
        wallet: {
          ...initial.wallet,
          spendingBudgetCreditUnits: 70000000000,
          overageEnabled: true,
        },
      }
      if (outcome === "success") {
        setSnapshot(fresh)
        finish({ isSuccess: true, data: fresh })
        await waitFor(() => expect(budget).toHaveValue("70"))
        expect(
          screen.queryByText(/Spending settings changed elsewhere/)
        ).toBeNull()
      } else if (outcome === "error") {
        finish({ isSuccess: false, error: new Error("offline") })
        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: "Reload current limits" })
          ).toBeEnabled()
        )
        expect(budget).toHaveValue("50")
        expect(
          screen.getByText(/Spending settings changed elsewhere/)
        ).toBeTruthy()
      } else {
        const other = { ...initial, payerId: "other-payer" }
        setSnapshot(other)
        fireEvent.input(budget, { target: { value: "99" } })
        finish({ isSuccess: true, data: fresh })
        await waitFor(() => expect(budget).toHaveValue("99"))
      }
      expect(mocks.save).not.toHaveBeenCalled()
    }
  )
  it("preserves edits made while the save and billing refresh are pending", async () => {
    let finish!: () => void
    mocks.save.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )
    render(() => <ResourceUsageCard />)
    const budget = screen.getByLabelText(
      "Monthly paid usage budget (USD)"
    ) as HTMLInputElement
    fireEvent.input(budget, { target: { value: "10" } })
    fireEvent.click(screen.getByRole("button", { name: "Save usage budget" }))
    fireEvent.input(budget, { target: { value: "20" } })
    fireEvent.click(screen.getByRole("checkbox"))
    finish()
    await waitFor(() => expect(mocks.refetch).toHaveBeenCalled())
    expect(budget.value).toBe("20")
    expect(screen.getByRole("checkbox")).toBeChecked()
  })
  it("rebases its own saved settings while preserving a newer budget edit", async () => {
    const initial = resourcesFixture()
    const [snapshot, setSnapshot] = createSignal(initial)
    mocks.snapshotAccessor = snapshot
    let finish!: () => void
    mocks.save.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )
    mocks.refetch.mockImplementation(async () => {
      const saved = {
        ...initial,
        wallet: {
          ...initial.wallet,
          spendingBudgetCreditUnits: 10_000_000_000,
        },
      }
      setSnapshot(saved)
      return { data: saved }
    })
    render(() => <ResourceUsageCard />)
    const budget = screen.getByLabelText("Monthly paid usage budget (USD)")
    fireEvent.input(budget, { target: { value: "10" } })
    fireEvent.click(screen.getByRole("button", { name: "Save usage budget" }))
    fireEvent.input(budget, { target: { value: "20" } })
    finish()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Save usage budget" })
      ).toBeEnabled()
    )
    expect(budget).toHaveValue("20")
    expect(screen.queryByText("Spending settings changed elsewhere")).toBeNull()
  })
  it("omits progress for zero capacity and retains positive capacity progress", () => {
    const snapshot = resourcesFixture()
    snapshot.capacities = [
      { resource: "space", limit: 0, used: 0, reserved: 0 },
      {
        resource: "published_site",
        limit: 2,
        used: 1,
        reserved: 0,
      },
    ]
    mocks.snapshot = snapshot
    render(() => <ResourceUsageCard />)
    expect(screen.queryByRole("progressbar", { name: "Spaces" })).toBeNull()
    expect(
      screen.getByRole("progressbar", { name: "Published sites" })
    ).toHaveAttribute("max", "2")
  })
  it("hides unavailable allowances without inventing a quota", () => {
    mocks.snapshot = resourcesFixture({
      status: "unavailable",
      enabled: false,
      resources: [],
      capacities: [],
    })
    render(() => <ResourceUsageCard />)
    expect(screen.queryByText("Resource allowances and overage")).toBeNull()
  })
  it("keeps company members and native clients read-only", () => {
    render(() => <ResourceUsageCard companyId="company-1" canManage={false} />)
    expect(
      screen.queryByRole("button", { name: "Save usage budget" })
    ).toBeNull()
    expect(mocks.save).not.toHaveBeenCalled()
  })
})
