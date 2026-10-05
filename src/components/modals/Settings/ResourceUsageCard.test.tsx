import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { resourcesFixture } from "./resourceBilling.test.fixtures"
import ResourceUsageCard from "./ResourceUsageCard"
const mocks = vi.hoisted(() => ({
  snapshot: undefined as ReturnType<typeof resourcesFixture> | undefined,
  save: vi.fn(),
  refetch: vi.fn(),
  error: false,
  native: false,
}))
vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: () => ({
    snapshot: () => mocks.snapshot,
    query: { isError: mocks.error, refetch: mocks.refetch },
  }),
}))
vi.mock("@/api/billingResources", async (original) => ({
  ...(await original<typeof import("@/api/billingResources")>()),
  updateResourceSpending: mocks.save,
}))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => mocks.native }))
vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }))
describe("resource spending controls", () => {
  beforeEach(() => {
    mocks.snapshot = resourcesFixture()
    mocks.save.mockReset().mockResolvedValue(resourcesFixture())
    mocks.refetch.mockReset()
    mocks.error = false
    mocks.native = false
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
  it("shows physical storage and exact excess billing without a second storage bucket", () => {
    mocks.snapshot = resourcesFixture({
      storageUsage: {
        usedGBMonths: 55.25,
        excessGBMonths: 5.25,
        chargedCreditUnits: 105000000,
        usedBytes: 55000000000,
        reservedBytes: 1000000000,
        reconciled: false,
      },
    })
    render(() => <ResourceUsageCard />)
    expect(screen.getByText(/Physical storage: 55 GB/)).toBeTruthy()
    expect(
      screen.getByText(/Excess above included capacity: 5.25 GB-month/)
    ).toBeTruthy()
    expect(screen.getByText(/Charged: \$0.11/)).toBeTruthy()
    expect(
      screen.getByText(/Storage inventory is being reconciled/)
    ).toBeTruthy()
    expect(screen.queryByText(/Excess storage billed this period/)).toBeNull()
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
  it("requires separate hosting consent together with a positive paid usage budget", async () => {
    const current = resourcesFixture()
    mocks.snapshot = resourcesFixture({
      wallet: { ...current.wallet, hostingSpendEnabled: false },
    })
    render(() => <ResourceUsageCard />)
    const hosting = screen.getByLabelText(/Authorize hosted apps to spend/)
    expect((hosting as HTMLInputElement).checked).toBe(false)
    fireEvent.click(hosting)
    expect(
      screen
        .getByRole("button", { name: "Save usage budget" })
        .hasAttribute("disabled")
    ).toBe(true)
    fireEvent.click(screen.getByLabelText(/Allow paid overage after/))
    fireEvent.input(screen.getByLabelText("Monthly paid usage budget (USD)"), {
      target: { value: "10" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save usage budget" }))
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(
        {
          overageEnabled: true,
          spendingBudgetCreditUnits: 10000000000,
          hostingSpendEnabled: true,
        },
        undefined
      )
    )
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
