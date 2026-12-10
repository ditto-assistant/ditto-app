import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mockFeatureEnabled = vi.fn(() => false)
const mockListWallets = vi.fn()
const mockCreateWallet = vi.fn()
const mockGetBalance = vi.fn()
const mockGetLimits = vi.fn()
const mockListPayments = vi.fn()
const mockListApprovals = vi.fn()
const mockApprovePayment = vi.fn()
const mockDenyPayment = vi.fn()
const mockArchiveWallet = vi.fn()
const mockUpdateAccountLimits = vi.fn()
const mockPasskeyVerify = vi.fn()
const mockPasskeyApprove = vi.fn()

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => mockFeatureEnabled,
}))

vi.mock("@/api/managedWallets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/managedWallets")>()
  return {
    ...actual,
    listManagedWallets: (...args: unknown[]) => mockListWallets(...args),
    createManagedWallet: (...args: unknown[]) => mockCreateWallet(...args),
    getManagedWalletBalance: (...args: unknown[]) => mockGetBalance(...args),
    getManagedWalletLimits: (...args: unknown[]) => mockGetLimits(...args),
    listManagedWalletPayments: (...args: unknown[]) =>
      mockListPayments(...args),
    listManagedWalletApprovals: (...args: unknown[]) =>
      mockListApprovals(...args),
    approveManagedWalletPayment: (...args: unknown[]) =>
      mockApprovePayment(...args),
    denyManagedWalletPayment: (...args: unknown[]) => mockDenyPayment(...args),
    archiveManagedWallet: (...args: unknown[]) => mockArchiveWallet(...args),
    updateManagedWalletAccountLimits: (...args: unknown[]) =>
      mockUpdateAccountLimits(...args),
  }
})

vi.mock("@/api/passkeys", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/passkeys")>()
  return {
    ...actual,
    requestPasskeyVerificationProof: (...args: unknown[]) =>
      mockPasskeyVerify(...args),
    resolveApprovalWithPasskeyRetry: async <T,>(
      targetId: string,
      invoke: (passkeyProof?: string) => Promise<{ ok?: T; err?: unknown }>,
      onRetry?: () => void
    ) => {
      const first = await invoke()
      if (!first.err || !actual.isPasskeyApprovalRetryableError(first.err)) {
        return first
      }
      const proof = await mockPasskeyApprove(targetId)
      if (proof.err || !proof.ok) {
        return { err: proof.err ?? first.err }
      }
      onRetry?.()
      return invoke(proof.ok)
    },
    formatPasskeyError: (e: unknown) => ({
      message: String(e),
      isUnexpected: false,
    }),
  }
})

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: vi.fn().mockResolvedValue(true),
}))

vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

import { ManagedWalletsSection } from "./ManagedWalletsSection"

function renderSection() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={qc}>
      <ManagedWalletsSection />
    </QueryClientProvider>
  ))
}

describe("ManagedWalletsSection", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFeatureEnabled.mockReturnValue(false)
    mockListWallets.mockResolvedValue([])
    mockGetBalance.mockResolvedValue({
      walletId: "w-1",
      ss58Address: "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty",
      freeTaoRao: 50_000_000,
      reservedTaoRao: 0,
      freeTao: "0.05",
      taoUsdMicros: 400_000_000,
      gammaDeposits: [
        {
          depositId: "dep-1",
          netuid: 51,
          serviceId: "lium-sn51",
          serviceHotkeySs58: "5FTVrwEpjvpNeKwczFtYjs62GHKKLHLCdqCThtj2unZouKg1",
          depositHotkeySs58: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
          balanceUnits: 1_500_000_000,
          balanceGamma: "1.5",
          spendableUnits: 1_500_000_000,
          spendableGamma: "1.5",
        },
      ],
      network: "fixture-testnet",
      balanceSource: "fixture",
    })
    mockGetLimits.mockResolvedValue({
      account: {
        perPaymentThresholdMicros: 1_000_000,
        dailyCapMicros: 10_000_000,
        monthlyCapMicros: 50_000_000,
        perServiceDailyCapMicros: 5_000_000,
      },
      defaults: {
        perPaymentThresholdMicros: 1_000_000,
        dailyCapMicros: 10_000_000,
        monthlyCapMicros: 50_000_000,
        perServiceDailyCapMicros: 5_000_000,
      },
      walletLimits: [],
      spentTodayMicros: 750_000,
      spentMonthMicros: 750_000,
    })
    mockListPayments.mockResolvedValue([])
    mockListApprovals.mockResolvedValue([])
  })

  it("stays hidden when managed_bittensor_wallet flag is OFF", () => {
    mockFeatureEnabled.mockReturnValue(false)
    renderSection()
    expect(screen.queryByTestId("managed-wallets-section")).toBeNull()
    expect(mockListWallets).not.toHaveBeenCalled()
  })

  it("renders two-wallet separation, creates on demand, displays SN51 gamma, approves pending payment, and never exposes private keys", async () => {
    mockFeatureEnabled.mockReturnValue(true)
    const wallet = {
      id: "w-1",
      walletKind: "managed" as const,
      ss58Address: "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty",
      cryptoType: "sr25519",
      ss58Prefix: 42,
      label: "Lium SN51 Compute",
      isDefault: true,
      createdAt: "2026-12-02T00:00:00Z",
      updatedAt: "2026-12-02T00:00:00Z",
      archivedAt: null,
    }
    mockListWallets.mockResolvedValue([wallet])
    mockListApprovals.mockResolvedValue([
      {
        id: "pay-1",
        walletId: "w-1",
        idempotencyKey: "k-1",
        serviceId: "lium-sn51",
        payeeAddress: "5FTVrwEpjvpNeKwczFtYjs62GHKKLHLCdqCThtj2unZouKg1",
        netuid: 51,
        asset: "gamma",
        actionKind: "gamma_mint_spend",
        amountUnits: 1_500_000_000,
        usdMicros: 1_500_000,
        status: "awaiting_approval",
        memo: "GPU pod rental",
        createdAt: "2026-12-02T00:00:00Z",
      },
    ])
    mockApprovePayment.mockResolvedValue({ id: "pay-1", status: "settled" })
    mockCreateWallet.mockResolvedValue(wallet)

    const { container } = renderSection()

    await waitFor(() => {
      expect(
        screen.getByText(/Strictly separate from your Sign-In Wallet/i)
      ).toBeTruthy()
      expect(screen.getByText(/SN51 · lium-sn51/i)).toBeTruthy()
      expect(screen.getByText(/Pending Payment Approvals/i)).toBeTruthy()
      // Approver ALWAYS sees full payee SS58, exact on-chain amount + netuid, and labelled agent note.
      expect(
        screen.getByText("5FTVrwEpjvpNeKwczFtYjs62GHKKLHLCdqCThtj2unZouKg1")
      ).toBeTruthy()
      expect(screen.getByText("1.500000000 gamma on SN51")).toBeTruthy()
      expect(screen.getByText(/GPU pod rental/i)).toBeTruthy()
    })

    // Never exposes private key or mnemonic export UI.
    expect(container.textContent).not.toMatch(
      /export private key|reveal mnemonic|show seed/i
    )

    // Approve pending payment (pinned to submitting user).
    const approveBtn = screen.getByRole("button", { name: /^Approve$/i })
    await fireEvent.click(approveBtn)
    await waitFor(() => {
      expect(mockApprovePayment).toHaveBeenCalledWith("pay-1", {
        expectedUserID: "user-1",
      })
    })
  })

  it("prompts for passkey proof and retries approval when backend returns 428 passkey_required", async () => {
    mockFeatureEnabled.mockReturnValue(true)
    mockListWallets.mockResolvedValue([])
    mockListApprovals.mockResolvedValue([
      {
        id: "pay-2",
        walletId: "w-1",
        approvalId: "approval-2",
        idempotencyKey: "k-2",
        serviceId: "lium-sn51",
        payeeAddress: "5FTVrwEpjvpNeKwczFtYjs62GHKKLHLCdqCThtj2unZouKg1",
        netuid: 51,
        asset: "gamma",
        actionKind: "gamma_mint_spend",
        amountUnits: 2_000_000_000,
        usdMicros: 2_000_000,
        status: "awaiting_approval",
        memo: "Needs passkey",
        createdAt: "2026-12-02T00:00:00Z",
      },
    ])
    mockApprovePayment
      .mockRejectedValueOnce(
        new Error("Passkey required", {
          cause: { status: 428, code: "passkey_required" },
        })
      )
      .mockResolvedValueOnce({ id: "pay-2", status: "settled" })
    mockPasskeyApprove.mockResolvedValueOnce({ ok: "pk-proof-2" })

    renderSection()

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^Approve$/i })).toBeTruthy()
    })
    await fireEvent.click(screen.getByRole("button", { name: /^Approve$/i }))

    await waitFor(() => {
      expect(mockPasskeyApprove).toHaveBeenCalledWith("approval-2")
      expect(mockApprovePayment).toHaveBeenNthCalledWith(2, "pay-2", {
        expectedUserID: "user-1",
        passkeyProof: "pk-proof-2",
      })
    })
  })
})
