import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { sendUntilFinalized, TX_DEADLINE_MS, type TxResult } from "./txWait"

const statusOf = (
  kind: "ready" | "inBlock" | "finalized" | "dropped" | "finalityTimeout"
): TxResult["status"] => ({
  type: kind,
  isReady: kind === "ready",
  isBroadcast: false,
  isInBlock: kind === "inBlock",
  isFinalized: kind === "finalized",
  isDropped: kind === "dropped",
  isInvalid: false,
  isUsurped: false,
  isFinalityTimeout: kind === "finalityTimeout",
  asFinalized: { toHex: () => "0xfinal" },
})

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe("sendUntilFinalized", () => {
  it("gives up on a wallet that never answers, and says nothing was sent", async () => {
    let deadline: { expired(): boolean } | undefined
    const waiting = sendUntilFinalized(
      (_callback, d) => {
        deadline = d
        return new Promise(() => undefined) // the extension never resolves
      },
      { describeFailure: () => "x" }
    )
    const settled = expect(waiting).rejects.toMatchObject({
      code: "chain_gamma_wallet_timeout",
    })
    expect(deadline?.expired()).toBe(false)
    await vi.advanceTimersByTimeAsync(TX_DEADLINE_MS)
    await settled
    // A late approval is refused through this flag (see polkadotChain mint).
    expect(deadline?.expired()).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it("never says nothing was sent once a signature exists", async () => {
    // The wallet signed in time; the deadline passes before any status.
    const waiting = sendUntilFinalized(
      (_callback, deadline) => {
        deadline.markSigned()
        return new Promise(() => undefined)
      },
      { describeFailure: () => "x", timeoutMs: 1_000 }
    )
    const settled = expect(waiting).rejects.toMatchObject({
      code: "chain_gamma_tx_pending",
    })
    await vi.advanceTimersByTimeAsync(1_000)
    await settled
  })

  it("treats a locally signed extrinsic as signed from the start", async () => {
    const waiting = sendUntilFinalized(() => new Promise(() => undefined), {
      describeFailure: () => "x",
      timeoutMs: 1_000,
      signed: true,
    })
    const settled = expect(waiting).rejects.toMatchObject({
      code: "chain_gamma_tx_pending",
    })
    await vi.advanceTimersByTimeAsync(1_000)
    await settled
  })

  it("reports a submitted transaction that timed out as possibly landing", async () => {
    const unsubscribe = vi.fn()
    const onSubmitted = vi.fn()
    const waiting = sendUntilFinalized(
      async (callback) => {
        callback({ status: statusOf("ready") })
        return unsubscribe
      },
      { describeFailure: () => "x", onSubmitted, timeoutMs: 1_000 }
    )
    const settled = expect(waiting).rejects.toMatchObject({
      code: "chain_gamma_tx_pending",
    })
    await vi.advanceTimersByTimeAsync(1_000)
    await settled
    expect(onSubmitted).toHaveBeenCalledTimes(1)
    expect(unsubscribe).toHaveBeenCalled()
  })

  it("resolves on finality and clears its timer", async () => {
    const result = await sendUntilFinalized(
      async (callback) => {
        callback({ status: statusOf("inBlock") })
        callback({ status: statusOf("finalized") })
        return () => undefined
      },
      { describeFailure: () => "x" }
    )
    expect(result).toEqual({ blockHash: "0xfinal" })
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([
    ["tao", "chain_gamma_insufficient_balance"],
    ["stake", "chain_gamma_stake_too_low"],
  ] as const)(
    "identifies insufficient funds for %s on dispatch",
    async (funding, code) => {
      await expect(
        sendUntilFinalized(
          async (callback) => {
            callback({ status: statusOf("inBlock"), dispatchError: {} })
            return () => undefined
          },
          {
            funding,
            describeFailure: () => "subtensorModule.NotEnoughBalanceToStake",
          }
        )
      ).rejects.toMatchObject({ code })
    }
  )

  it("rejects a failed or dropped extrinsic with its own code", async () => {
    await expect(
      sendUntilFinalized(
        async (callback) => {
          callback({ status: statusOf("inBlock"), dispatchError: {} })
          return () => undefined
        },
        { describeFailure: () => "SubtensorModule.SlippageTooHigh" }
      )
    ).rejects.toMatchObject({
      code: "chain_gamma_tx_failed",
      detail: "SubtensorModule.SlippageTooHigh",
    })
    await expect(
      sendUntilFinalized(
        async (callback) => {
          callback({ status: statusOf("dropped") })
          return () => undefined
        },
        { describeFailure: () => "x" }
      )
    ).rejects.toMatchObject({ code: "chain_gamma_tx_dropped" })
    expect(vi.getTimerCount()).toBe(0)
  })

  it("reports a finality timeout as may-still-land, not a retryable drop", async () => {
    await expect(
      sendUntilFinalized(
        async (callback) => {
          callback({ status: statusOf("inBlock") })
          callback({ status: statusOf("finalityTimeout") })
          return () => undefined
        },
        { describeFailure: () => "x" }
      )
    ).rejects.toMatchObject({ code: "chain_gamma_tx_pending" })
    expect(vi.getTimerCount()).toBe(0)
  })

  it("passes a wallet refusal through and clears its timer", async () => {
    const refusal = Object.assign(new Error("Cancelled"), {
      code: "bittensor_wallet_rejected",
    })
    await expect(
      sendUntilFinalized(() => Promise.reject(refusal), {
        describeFailure: () => "x",
      })
    ).rejects.toBe(refusal)
    expect(vi.getTimerCount()).toBe(0)
  })
})
