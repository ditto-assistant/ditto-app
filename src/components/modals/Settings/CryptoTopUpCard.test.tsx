/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createRoot, createSignal } from "solid-js"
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
  // Signal-backed view of `status` so tests can push a refetch through the
  // component's reactive graph (the new-deposit effect).
  statusVersion: null as null | (() => number),
  bumpStatus: null as null | (() => void),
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
  useCryptoDeposit: () => ({
    get data() {
      mocks.statusVersion?.()
      return mocks.status.data
    },
    get isSuccess() {
      mocks.statusVersion?.()
      return mocks.status.isSuccess
    },
    get isPending() {
      mocks.statusVersion?.()
      return mocks.status.isPending
    },
    get isFetching() {
      mocks.statusVersion?.()
      return mocks.status.isFetching
    },
  }),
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
  let disposeSignal: (() => void) | undefined

  beforeEach(() => {
    createRoot((dispose) => {
      const [version, setVersion] = createSignal(0)
      mocks.statusVersion = version
      mocks.bumpStatus = () => setVersion((v) => v + 1)
      disposeSignal = dispose
    })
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
    disposeSignal?.()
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
    fireEvent.click(screen.getByRole("button", { name: "$DITTO" }))
    expect(screen.getByText("$3.00")).toBeTruthy()
    expect(screen.getByText("Suggested hotkey")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Copy Address" }))
    await waitFor(() =>
      expect(mocks.copyTextToClipboard).toHaveBeenCalledWith(address)
    )
    expect(mocks.toast.success).toHaveBeenCalled()
  })

  it("renders nothing while the status is still pending", () => {
    render(() => <CryptoTopUpCard />)
    expect(screen.queryByText("Pay with crypto")).toBeNull()
  })

  it("shows the crypto bonus line and the sync-error state", () => {
    mocks.status.data = enabledStatus({
      address: "5Dcm",
      bonusBps: 1000,
      syncError: "chain sync unavailable",
    })
    mocks.status.isSuccess = true
    mocks.status.isPending = false
    render(() => <CryptoTopUpCard />)
    expect(screen.getByText("Includes a 10% crypto bonus")).toBeTruthy()
    expect(screen.getByText("Chain check unavailable, retrying.")).toBeTruthy()
  })

  it("toasts once and refreshes the balance when a new deposit lands", async () => {
    const deposit = {
      id: 7,
      asset: "tao" as const,
      amountRao: 1_000_000_000,
      amount: "1",
      unitUsd: 300,
      usdCents: 30_000,
      credits: 300_000_000_000,
      blockNumber: 7_000_001,
      status: "credited",
      createdAt: "2026-09-02T00:00:00Z",
    }
    mocks.status.data = enabledStatus({ address: "5Dcm", deposits: [] })
    mocks.status.isSuccess = true
    mocks.status.isPending = false
    render(() => <CryptoTopUpCard />)
    expect(mocks.toast.success).not.toHaveBeenCalled()

    mocks.status.data = enabledStatus({ address: "5Dcm", deposits: [deposit] })
    mocks.bumpStatus?.()
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledTimes(1))
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["user"],
    })

    // A plain refetch with the same deposit must not toast again.
    mocks.bumpStatus?.()
    await waitFor(() => expect(screen.getByText("1 TAO")).toBeTruthy())
    expect(mocks.toast.success).toHaveBeenCalledTimes(1)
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
          txHashes: [
            "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
          ],
          txScan: "complete",
          taoUsd: 300,
          taoUsdSource: "coingecko",
        },
      ],
    })
    mocks.status.isSuccess = true
    mocks.status.isPending = false
    render(() => <CryptoTopUpCard />)
    expect(screen.getByText("Recent deposits")).toBeTruthy()
    expect(screen.getByText("1.5 TAO")).toBeTruthy()
    expect(screen.getByText("$450.00")).toBeTruthy()
    // The inbound extrinsic is shown shortened, with the full hash as title
    // and a copy button.
    const hash = screen.getByTitle(
      "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef"
    )
    expect(hash.textContent).toBe("0x12345678…abcdef")
    expect(screen.getByLabelText("Copy Transaction hash")).toBeTruthy()
  })
})
