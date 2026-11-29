import { afterEach, describe, expect, it, vi } from "vitest"
import {
  connectMatchingBrowserWallet,
  findMatchingWalletAccount,
  recommendedWalletEncryptionMode,
  signVaultSetupWithBrowserWallet,
  signVaultSetupWithDesktopLocalWallet,
  signVaultUnlockWithBrowserWallet,
  startBtcliVaultFlow,
} from "./bittensorVault"
import { resetWalletConnections, type WalletAccount } from "./bittensorWallet"

const apiMocks = vi.hoisted(() => ({
  createBittensorChallenge: vi.fn(),
}))

vi.mock("@/api/bittensorAuth", async () => {
  const actual = await vi.importActual<typeof import("@/api/bittensorAuth")>(
    "@/api/bittensorAuth"
  )
  return {
    ...actual,
    createBittensorChallenge: apiMocks.createBittensorChallenge,
  }
})

const ALICE_SR = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
const ALICE_SR_PREFIX0 = "15oF4uVJwmo4TdGW7VfQxNLavjCXviqxT9S1MgbjMNHr6Sp5"
const ALICE_ED = "5FA9nQDVg267DEd8m1ZypXLBnvN7SFxYwV7ndqSYGiN9TTpu"
const SIG_A = `0x${"aa".repeat(64)}`
const SIG_B = `0x${"bb".repeat(64)}`

afterEach(() => {
  apiMocks.createBittensorChallenge.mockReset()
  resetWalletConnections()
  delete window.injectedWeb3
  delete window.dittoDesktop
})

describe("bittensorVault cryptographic invariants", () => {
  it("NEVER selects ed25519_hkdf for sr25519 coldkeys", () => {
    expect(recommendedWalletEncryptionMode("sr25519")).toBe("wallet_challenge")
    expect(recommendedWalletEncryptionMode("ed25519")).toBe("ed25519_hkdf")
  })

  it("matches coldkeys across SS58 prefixes while requiring exact cryptoType", () => {
    const accounts: WalletAccount[] = [
      {
        address: ALICE_SR_PREFIX0,
        name: "Crucible Coldkey",
        source: "crucible-wallet",
        cryptoType: "sr25519",
      },
    ]
    expect(
      findMatchingWalletAccount(accounts, {
        address: ALICE_SR,
        cryptoType: "sr25519",
      })?.source
    ).toBe("crucible-wallet")
    expect(
      findMatchingWalletAccount(accounts, {
        address: ALICE_SR,
        cryptoType: "ed25519",
      })
    ).toBeUndefined()
  })

  it("forces wallet_challenge for sr25519 even if a backend challenge misreports ed25519_hkdf", async () => {
    window.injectedWeb3 = {
      "crucible-wallet": {
        enable: async () => ({
          accounts: {
            get: async () => [
              { address: ALICE_SR, name: "Crucible", type: "sr25519" },
            ],
          },
          signer: {
            signRaw: async () => ({ signature: SIG_A }),
          },
        }),
      },
    }
    apiMocks.createBittensorChallenge.mockResolvedValue({
      challengeId: "ch-sr",
      message: "Unlock encrypted Ditto vault",
      expiresAt: "2026-11-29T21:00:00Z",
      mode: "ed25519_hkdf", // hostile / misconfigured answer
    })
    const account = await connectMatchingBrowserWallet(
      { address: ALICE_SR, cryptoType: "sr25519" },
      { source: "crucible-wallet" }
    )
    const payload = await signVaultSetupWithBrowserWallet(account)
    expect(payload.mode).toBe("wallet_challenge")
    expect(payload.challengeId).toBe("ch-sr")
    expect(payload.signature).toBe(SIG_A)
  })

  it("throws wallet_mismatch when connected wallet holds a different coldkey", async () => {
    window.injectedWeb3 = {
      "crucible-wallet": {
        enable: async () => ({
          accounts: {
            get: async () => [
              { address: ALICE_ED, name: "Other", type: "ed25519" },
            ],
          },
          signer: { signRaw: async () => ({ signature: SIG_A }) },
        }),
      },
    }
    await expect(
      connectMatchingBrowserWallet({
        address: ALICE_SR,
        cryptoType: "sr25519",
      })
    ).rejects.toMatchObject({ code: "wallet_mismatch" })
  })

  it("double-signs Desktop local Ed25519 wallet and sends confirmSignature when deterministic", async () => {
    const signChallenge = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, value: SIG_A })
      .mockResolvedValueOnce({ ok: true, value: SIG_A })
    window.dittoDesktop = {
      bittensor: {
        btcliAvailable: async () => false,
        localWallet: {
          status: async () => ({
            available: true,
            hasWallet: true,
            freshInstall: false,
          }),
          address: async () => ({ ok: true, value: ALICE_ED }),
          signChallenge,
        },
      },
    } as unknown as Window["dittoDesktop"]
    apiMocks.createBittensorChallenge.mockResolvedValue({
      challengeId: "ch-ed",
      message: "Unlock encrypted Ditto vault derivation",
      expiresAt: "2026-11-29T21:00:00Z",
      mode: "ed25519_hkdf",
    })
    const payload = await signVaultSetupWithDesktopLocalWallet()
    expect(signChallenge).toHaveBeenCalledTimes(2)
    expect(payload).toEqual({
      challengeId: "ch-ed",
      signature: SIG_A,
      confirmSignature: SIG_A,
      mode: "ed25519_hkdf",
    })
  })

  it("falls back safely to wallet_challenge if Desktop Ed25519 ever produces non-deterministic bytes", async () => {
    const signChallenge = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, value: SIG_A })
      .mockResolvedValueOnce({ ok: true, value: SIG_B })
    window.dittoDesktop = {
      bittensor: {
        btcliAvailable: async () => false,
        localWallet: {
          status: async () => ({
            available: true,
            hasWallet: true,
            freshInstall: false,
          }),
          address: async () => ({ ok: true, value: ALICE_ED }),
          signChallenge,
        },
      },
    } as unknown as Window["dittoDesktop"]
    apiMocks.createBittensorChallenge.mockResolvedValue({
      challengeId: "ch-hedged",
      message: "Unlock encrypted Ditto vault derivation",
      expiresAt: "2026-11-29T21:00:00Z",
      mode: "ed25519_hkdf",
    })
    const payload = await signVaultSetupWithDesktopLocalWallet()
    expect(payload).toEqual({
      challengeId: "ch-hedged",
      signature: SIG_A,
      mode: "wallet_challenge",
    })
  })

  it("requests vault-unlock challenge and returns WalletUnlockProof", async () => {
    window.injectedWeb3 = {
      taostats: {
        enable: async () => ({
          accounts: {
            get: async () => [
              { address: ALICE_SR, name: "Taostats", type: "sr25519" },
            ],
          },
          signer: { signRaw: async () => ({ signature: SIG_B }) },
        }),
      },
    }
    apiMocks.createBittensorChallenge.mockResolvedValue({
      challengeId: "ch-unlock",
      message: "Unlock encrypted Ditto vault",
      expiresAt: "2026-11-29T21:00:00Z",
      mode: "wallet_challenge",
    })
    const proof = await signVaultUnlockWithBrowserWallet({
      address: ALICE_SR,
      name: "Taostats",
      source: "taostats",
      cryptoType: "sr25519",
    })
    expect(apiMocks.createBittensorChallenge).toHaveBeenCalledWith({
      address: ALICE_SR,
      cryptoType: "sr25519",
      purpose: "vault-unlock",
    })
    expect(proof).toEqual({ challengeId: "ch-unlock", signature: SIG_B })
  })

  it("builds a btcli sign command for vault setup", async () => {
    apiMocks.createBittensorChallenge.mockResolvedValue({
      challengeId: "ch-cli",
      message: "Set up encrypted Ditto vault",
      expiresAt: "2026-11-29T21:00:00Z",
      mode: "wallet_challenge",
    })
    const flow = await startBtcliVaultFlow({
      address: ALICE_SR,
      cryptoType: "sr25519",
      purpose: "vault-setup",
      shell: "posix",
    })
    expect(flow.command).toBe(
      "btcli wallet sign --message 'Set up encrypted Ditto vault'"
    )
    expect(flow.mode).toBe("wallet_challenge")
  })
})
