/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { CryptoDepositStatus } from "@/api/cryptoPayments"
import CryptoTopUpCard from "./CryptoTopUpCard"

const mocks = vi.hoisted(() => ({
  status: {
    data: undefined as CryptoDepositStatus | undefined,
    isSuccess: false,
    isPending: true,
    isFetching: false,
  },
  mutateAsync: vi.fn(),
  isCreating: false,
  invalidateQueries: vi.fn(),
  copyTextToClipboard: vi.fn(async () => true),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

vi.mock(import("@tanstack/solid-query"), async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    useQueryClient: (() => ({
      invalidateQueries: mocks.invalidateQueries,
    })) as unknown as typeof actual.useQueryClient,
  }
})

vi.mock("@/hooks/useCryptoDeposit", () => ({
  useCryptoDeposit: () => mocks.status,
  useCreateCryptoDepositAddress: () => ({
    mutateAsync: mocks.mutateAsync,
    get isPending() {
      return mocks.isCreating
    },
  }),
}))

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: mocks.copyTextToClipboard,
}))

vi.mock("sonner-solid", () => ({ toast: mocks.toast }))

vi.mock("uqr", () => ({
  renderSVG: (value: string) => `<svg data-value="${value}"></svg>`,
}))

const enabledStatus = (
  overrides: Partial<CryptoDepositStatus> = {}
): CryptoDepositStatus => ({
  enabled: true,
  netuid: 118,
  address: "",
  stakeHotkey: "5HEouuDaDASnWdqDwYtwQATS5z916W9DyDAtK6WyB2jPRReb",
  creditsPerUsd: 1_000_000_000,
  bonusBps: 0,
  quote: {
    taoUsd: 300,
    dittoTao: 0.01,
    dittoUsd: 3,
    blockNumber: 7_000_000,
    blockHash: "0xabc",
    asOf: "2026-09-02T00:00:00Z",
  },
  lastSyncedBlock: 7_000_000,
  deposits: [],
  ...overrides,
})

describe("CryptoTopUpCard", () => {
  beforeEach(() => {
    mocks.status.data = undefined
    mocks.status.isSuccess = false
    mocks.status.isPending = true
    mocks.status.isFetching = false
    mocks.isCreating = false
    mocks.mutateAsync.mockReset()
    mocks.invalidateQueries.mockReset()
    mocks.copyTextToClipboard.mockClear()
    mocks.toast.success.mockReset()
    mocks.toast.error.mockReset()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it("renders nothing when the backend has crypto top-ups disabled", () => {
    mocks.status.data = enabledStatus({ enabled: false })
    mocks.status.isSuccess = true
    mocks.status.isPending = false
    render(() => <CryptoTopUpCard />)
    expect(screen.queryByText("Pay with crypto")).toBeNull()
  })

  it("offers to provision an address and calls the mutation", async () => {
    mocks.status.data = enabledStatus()
    mocks.status.isSuccess = true
    mocks.status.isPending = false
    mocks.mutateAsync.mockResolvedValue(enabledStatus({ address: "5Dcm" }))
    render(() => <CryptoTopUpCard />)
    expect(screen.getByText("Pay with crypto")).toBeTruthy()
    expect(screen.getByText("$300.00")).toBeTruthy()
    fireEvent.click(screen.getByText("Get my deposit address"))
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledTimes(1))
  })

  it("shows the address, QR, per-asset quote and copies the address", async () => {
    const address = "5DCmV9qjs9YCxYATQC889sNRVouyPWHWTethqpcdEemxykDk"
    mocks.status.data = enabledStatus({ address })
    mocks.status.isSuccess = true
    mocks.status.isPending = false
    const { container } = render(() => <CryptoTopUpCard />)
    expect(screen.getByTestId("crypto-deposit-address").textContent).toBe(
      address
    )
    expect(container.querySelector(`svg[data-value="${address}"]`)).toBeTruthy()
    // TAO tab: 1 TAO ≈ $300 ≈ 300B credits.
    expect(screen.getByText("$300.00")).toBeTruthy()
    fireEvent.click(screen.getByRole("tab", { name: "$DITTO" }))
    expect(screen.getByText("$3.00")).toBeTruthy()
    expect(screen.getByText("Suggested hotkey")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Copy Address" }))
    await waitFor(() =>
      expect(mocks.copyTextToClipboard).toHaveBeenCalledWith(address)
    )
    expect(mocks.toast.success).toHaveBeenCalled()
  })

  it("lists credited deposits", () => {
    mocks.status.data = enabledStatus({
      address: "5Dcm",
      deposits: [
        {
          id: 1,
          asset: "tao",
          amountRao: 1_500_000_000,
          amount: "1.5",
          unitUsd: 300,
          usdCents: 45_000,
          credits: 450_000_000_000,
          blockNumber: 6_999_990,
          status: "credited",
          createdAt: "2026-09-02T00:00:00Z",
        },
      ],
    })
    mocks.status.isSuccess = true
    mocks.status.isPending = false
    render(() => <CryptoTopUpCard />)
    expect(screen.getByText("Recent deposits")).toBeTruthy()
    expect(screen.getByText("1.5 TAO")).toBeTruthy()
    expect(screen.getByText("$450.00")).toBeTruthy()
  })
})
