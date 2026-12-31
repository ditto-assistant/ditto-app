import { describe, expect, it, vi } from "vitest"
import { alphaLockFixture } from "@/simulator/routes/alphaLock"
import {
  type AlphaLockChain,
  asLockError,
  formatAlpha,
  formatUsage,
  lockAlpha,
  lockOffer,
} from "./alphaLock"
import { ChainGammaError } from "./chainGamma/chainCodec"

const alpha = (whole: number) => BigInt(whole) * 1_000_000_000n
const status = alphaLockFixture()

describe("what a lock gives", () => {
  // Same numbers as the backend's alpha_lock_apply.
  it.each([
    [2_999, null, null],
    [3_000, "solo", "$10"],
    [3_999, "solo", "$10"],
    [4_000, "solo", "$14"],
    [14_999, "solo", "$54"],
    [15_000, "pro", "$60"],
    [20_000, "pro", "$80"],
    [50_000, "pro", "$200"],
    [90_000, "pro", "$200"],
  ])("%i alpha", (amount, planKey, usage) => {
    const offer = lockOffer(status, alpha(amount))
    expect(offer?.planKey ?? null).toBe(planKey)
    expect(offer ? formatUsage(offer.usageUnits) : null).toBe(usage)
  })

  it("counts no more than the program has room for", () => {
    const tight = { ...status, roomRao: alpha(5_000).toString() }
    expect(lockOffer(tight, alpha(15_000))?.planKey).toBe("solo")
  })

  it("rounds usage to the nearest cent", () => {
    expect(formatUsage(1_059_000_000n)).toBe("$1.06")
  })

  it("reads amounts the way people write them", () => {
    expect(formatAlpha(alpha(15_000))).toBe("15,000")
    expect(formatAlpha(3_000_559_000_000n)).toBe("3,000.55")
  })
})

describe("locking", () => {
  const chain = (
    staked: bigint,
    lock = vi.fn(async () => ({ blockHash: "0x1" }))
  ) => ({
    stakedUnits: vi.fn(async () => staked),
    // Locked elsewhere since the card loaded: the fixture says 0.
    lockedUnits: vi.fn(async () => alpha(3_000)),
    lock,
    disconnect: vi.fn(async () => undefined),
  })
  const input = {
    coldkey: status.wallets[0].address,
    signer: {} as never,
    targetUnits: alpha(15_000),
  }

  it("locks only what the chain says is missing, to Ditto's hotkey", async () => {
    const fake = chain(alpha(20_000))
    await lockAlpha(status, input, { connect: async () => fake })
    expect(fake.lock.mock.calls[0]).toEqual([
      expect.objectContaining({
        hotkey: status.lockHotkey,
        addUnits: alpha(12_000),
      }),
      expect.any(Function),
    ])
    expect(fake.disconnect).toHaveBeenCalledOnce()
  })

  it("never asks the wallet when the stake is too small", async () => {
    const fake = chain(alpha(14_999))
    await expect(
      lockAlpha(status, input, { connect: async () => fake })
    ).rejects.toMatchObject({ code: "alpha_lock_not_enough_stake" })
    expect(fake.lock).not.toHaveBeenCalled()
    expect(fake.disconnect).toHaveBeenCalledOnce()
  })

  it.each([
    [
      "chain_gamma_tx_failed",
      "subtensorModule.LockHotkeyMismatch",
      "alpha_lock_other_hotkey",
    ],
    ["chain_gamma_tx_failed", "", "alpha_lock_tx_failed"],
    ["chain_gamma_insufficient_balance", "", "alpha_lock_no_fee"],
    ["chain_gamma_tx_pending", "", "alpha_lock_tx_pending"],
    ["chain_gamma_wallet_timeout", "", "alpha_lock_wallet_timeout"],
    ["chain_gamma_unavailable", "", "alpha_lock_chain_unavailable"],
  ] as const)(
    "says %s (%s) about a lock, not a payment",
    (code, detail, want) => {
      expect(asLockError(new ChainGammaError(code, detail))).toMatchObject({
        code: want,
      })
    }
  )

  it.each([
    [new Error("socket closed"), "alpha_lock_tx_pending"],
    [new ChainGammaError("chain_gamma_unavailable"), "alpha_lock_tx_pending"],
    [new ChainGammaError("chain_gamma_tx_failed"), "alpha_lock_tx_failed"],
  ])("after sending, treats %s as %s", async (error, code) => {
    const fake: AlphaLockChain = {
      ...chain(alpha(20_000)),
      lock: async (_, sent) => {
        sent?.()
        throw error
      },
    }
    await expect(
      lockAlpha(status, input, { connect: async () => fake })
    ).rejects.toMatchObject({ code })
  })

  it("leaves a wallet's own error alone", () => {
    const cancelled = new Error("Cancelled")
    expect(asLockError(cancelled)).toBe(cancelled)
  })
})
