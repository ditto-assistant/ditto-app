import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { BittensorIdentity } from "@/api/bittensorAuth"
import { resetWalletConnections } from "@/lib/bittensorWallet"
import WalletVaultSetupCard from "./WalletVaultSetupCard"

const mocks = vi.hoisted(() => ({
  setupWallet: vi.fn(),
  createChallenge: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "synthetic" }),
    accountSessions: () => [],
  }),
}))
vi.mock("@/hooks/useSecrets", () => ({
  useSetupVaultWithWallet: () => ({
    mutate: mocks.setupWallet,
    isPending: false,
  }),
}))

vi.mock("@/api/bittensorAuth", async () => {
  const actual = await vi.importActual<typeof import("@/api/bittensorAuth")>(
    "@/api/bittensorAuth"
  )
  return {
    ...actual,
    createBittensorChallenge: mocks.createChallenge,
  }
})

const ALICE_SR = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
const ALICE_ED = "5FA9nQDVg267DEd8m1ZypXLBnvN7SFxYwV7ndqSYGiN9TTpu"
const SIG = `0x${"cc".repeat(64)}`

const srIdentity: BittensorIdentity = {
  id: "id-sr",
  address: ALICE_SR,
  publicKey: `0x${"11".repeat(32)}`,
  cryptoType: "sr25519",
  kind: "sign-in",
  createdAt: "2026-11-29T00:00:00Z",
}

const edIdentity: BittensorIdentity = {
  id: "id-ed",
  address: ALICE_ED,
  publicKey: `0x${"22".repeat(32)}`,
  cryptoType: "ed25519",
  kind: "sign-in",
  createdAt: "2026-11-29T00:00:00Z",
}

afterEach(() => {
  cleanup()
  mocks.setupWallet.mockReset()
  mocks.createChallenge.mockReset()
  resetWalletConnections()
  delete window.injectedWeb3
  delete window.dittoDesktop
})

describe("WalletVaultSetupCard", () => {
  it("sets up an SR25519 Crucible wallet vault in wallet_challenge mode and requires both recovery acknowledgements", async () => {
    window.injectedWeb3 = {
      "crucible-wallet": {
        enable: async () => ({
          accounts: {
            get: async () => [
              { address: ALICE_SR, name: "Crucible", type: "sr25519" },
            ],
          },
          signer: { signRaw: async () => ({ signature: SIG }) },
        }),
      },
    }
    mocks.createChallenge.mockResolvedValue({
      challengeId: "ch-1",
      message: "Set up encrypted Ditto vault",
      expiresAt: "2026-11-29T21:00:00Z",
      mode: "wallet_challenge",
    })
    mocks.setupWallet.mockResolvedValue({
      recoveryCode: "ditto_rec_test_wallet_kit",
      keyring: {
        configured: true,
        unattendedAvailable: true,
        hasPassphrase: false,
        wallet: {
          mode: "wallet_challenge",
          address: ALICE_SR,
          publicKey: `0x${"11".repeat(32)}`,
          cryptoType: "sr25519",
        },
      },
    })

    const onCreated = vi.fn()
    const onCreatedWithWallet = vi.fn()
    const onRecoveryCodeShown = vi.fn()

    render(() => (
      <WalletVaultSetupCard
        purpose="memories"
        identities={[srIdentity]}
        onCreated={onCreated}
        onCreatedWithWallet={onCreatedWithWallet}
        onRecoveryCodeShown={onRecoveryCodeShown}
      />
    ))

    expect(screen.getByTestId("wallet-vault-mode-badge").textContent).toContain(
      "SR25519 wallet challenge"
    )
    expect(screen.getByTestId("wallet-vault-setup-sign").textContent).toContain(
      "Crucible"
    )

    fireEvent.click(screen.getByTestId("wallet-vault-setup-sign"))

    await waitFor(() => {
      expect(screen.getByTestId("secrets-recovery-code").textContent).toBe(
        "ditto_rec_test_wallet_kit"
      )
    })
    expect(mocks.setupWallet).toHaveBeenCalledWith({
      challengeId: "ch-1",
      signature: SIG,
      mode: "wallet_challenge",
    })
    expect(onRecoveryCodeShown).toHaveBeenCalledTimes(1)

    const cont = screen.getByTestId(
      "wallet-vault-recovery-continue"
    ) as HTMLButtonElement
    expect(cont.disabled).toBe(true)
    // This kind of wallet can't open the vault without Ditto's own key.
    expect(screen.getByText(/your wallet alone may not be enough/)).toBeTruthy()

    fireEvent.click(screen.getByTestId("secrets-recovery-ack"))
    flush()
    expect(cont.disabled).toBe(true)

    fireEvent.click(screen.getByTestId("secrets-recovery-loss-ack"))
    flush()
    expect(cont.disabled).toBe(false)

    fireEvent.click(cont)
    flush()
    expect(onCreatedWithWallet).toHaveBeenCalledWith({
      address: ALICE_SR,
      cryptoType: "sr25519",
      mode: "wallet_challenge",
    })
    expect(onCreated).toHaveBeenCalledTimes(1)
  })

  it("shows Ed25519 deterministic key derivation badge and surfaces wallet rejection cleanly", async () => {
    window.injectedWeb3 = {
      taostats: {
        enable: async () => ({
          accounts: {
            get: async () => [
              { address: ALICE_ED, name: "Taostats Ed", type: "ed25519" },
            ],
          },
          signer: {
            signRaw: async () => {
              throw new Error("Cancelled")
            },
          },
        }),
      },
    }
    mocks.createChallenge.mockResolvedValue({
      challengeId: "ch-ed",
      message: "Unlock encrypted Ditto vault derivation",
      expiresAt: "2026-11-29T21:00:00Z",
      mode: "ed25519_hkdf",
    })

    const onUsePassphrase = vi.fn()
    render(() => (
      <WalletVaultSetupCard
        identities={[edIdentity]}
        onCreated={vi.fn()}
        onUsePassphrase={onUsePassphrase}
      />
    ))

    expect(screen.getByTestId("wallet-vault-mode-badge").textContent).toContain(
      "Ed25519 key derivation"
    )
    fireEvent.click(screen.getByTestId("wallet-vault-setup-sign"))

    await waitFor(() => {
      expect(
        screen.getByTestId("wallet-vault-setup-error").textContent
      ).toContain("declined")
    })
    expect(mocks.setupWallet).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId("wallet-vault-switch-passphrase"))
    expect(onUsePassphrase).toHaveBeenCalledTimes(1)
  })

  it("ignores a stale desktop-wallet probe after switching selected coldkeys", async () => {
    let resolveFirst!: (val: { ok: true; value: string }) => void
    let calls = 0
    ;(window as unknown as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
      bittensor: {
        btcliAvailable: false,
        localWallet: {
          status: vi.fn().mockResolvedValue({
            available: true,
            hasWallet: true,
            address: ALICE_ED,
          }),
          address: vi.fn(() => {
            calls += 1
            if (calls === 1) {
              return new Promise((resolve) => {
                resolveFirst = resolve
              })
            }
            return Promise.resolve({
              ok: true,
              value: "5DifferentDesktopKey11111111111111111111111111111",
            })
          }),
          signChallenge: vi.fn(),
        },
      },
    }
    try {
      render(() => (
        <WalletVaultSetupCard
          identities={[edIdentity, srIdentity]}
          onCreated={vi.fn()}
        />
      ))
      flush()
      // Switch to srIdentity before the first identity's probe settles.
      fireEvent.click(screen.getByRole("button", { name: /sr25519/i }))
      flush()
      await Promise.resolve()
      // Now resolve the older probe with a matching Ed25519 desktop key.
      resolveFirst({ ok: true, value: ALICE_ED })
      await Promise.resolve()
      flush()
      // Selected identity is srIdentity, so the button must NOT switch to local desktop key.
      expect(
        screen.getByTestId("wallet-vault-setup-sign").textContent
      ).not.toContain("Sign with this computer's TAO key")
    } finally {
      delete (window as unknown as { dittoDesktop?: unknown }).dittoDesktop
    }
  })
})
