import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// The real API module against the simulator dispatchers, so every reply goes
// through the schema the app parses.
const sim = vi.hoisted(() => {
  type Table = Record<string, (...args: never[]) => unknown>
  const api: Table = {}
  const forward =
    (name: string) =>
    (...args: never[]) =>
      api[name]!(...args)
  return { api, forward }
})
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: sim.forward("fetchDittoAPI"),
  fetchDittoAPIOrThrow: sim.forward("fetchDittoAPIOrThrow"),
  parseDittoErrorResponse: sim.forward("parseDittoErrorResponse"),
}))

import { z } from "zod"
import {
  fetchChainGammaQuote,
  fetchChainGammaStakeQuote,
  fetchChainGammaStatus,
  refreshChainGamma,
} from "@/api/chainGamma"
import {
  CREDIT_POLL_DELAYS_MS,
  CREDIT_RATE_LIMIT_FLOOR_MS,
  finishPendingDeposit,
} from "@/lib/chainGamma/payment"
import * as simulatorFetchDittoAPI from "../mockFetchDittoAPI"
import { resetSimulatorFlags, setSimulatorFlags } from "../simulatorFlags"
import {
  CHAIN_GAMMA_FLAG,
  resetChainGammaSimulatorState,
  setChainGammaRefreshScript,
  setChainGammaSimulatorState,
  SIMULATOR_GAMMA_PER_TAO,
} from "./chainGamma"

Object.assign(sim.api, simulatorFetchDittoAPI)
const { fetchDittoAPI } = simulatorFetchDittoAPI

const networkGuard = vi.fn().mockRejectedValue(new Error("Network escaped"))

beforeEach(() => {
  resetSimulatorFlags()
  resetChainGammaSimulatorState()
  networkGuard.mockClear()
  vi.stubGlobal("fetch", networkGuard)
})
afterEach(() => {
  resetSimulatorFlags()
  vi.unstubAllGlobals()
})

describe("simulator Pay with TAO", () => {
  it("advertises the flag and answers a status the app parses", async () => {
    const features = await fetchDittoAPI(
      () => "/api/v5/features",
      z.object({ features: z.record(z.string(), z.boolean()) })
    )
    expect(features.ok?.features[CHAIN_GAMMA_FLAG]).toBe(true)

    const status = await fetchChainGammaStatus()
    expect(status).toMatchObject({ netuid: 118, chainAvailable: true })
    expect(status?.keys).toEqual([])
    expect(await refreshChainGamma()).toEqual(status)
    expect(networkGuard).not.toHaveBeenCalled()
  })

  it("quotes TAO and staked $DITTO for the amount asked", async () => {
    const half = 500_000_000n
    const tao = await fetchChainGammaQuote(half)
    expect(tao.gammaUnits).toBeGreaterThan(0n)
    expect(tao.gammaUnits).toBeLessThan(SIMULATOR_GAMMA_PER_TAO / 2n + 1n)
    expect(tao.minGammaUnits).toBe((tao.gammaUnits * 95n) / 100n)

    const stake = await fetchChainGammaStakeQuote(half)
    expect(stake.gammaUnits).toBe(tao.gammaUnits)
  })

  it("hides the card like the backend when the flag is off", async () => {
    setSimulatorFlags({ [CHAIN_GAMMA_FLAG]: false })
    expect(await fetchChainGammaStatus()).toBeNull()
    expect(await refreshChainGamma()).toBeNull()
    await expect(fetchChainGammaQuote(1n)).rejects.toBeTruthy()
  })

  it("models lagging refreshes, 429 rate limiting, and eventual crediting", async () => {
    const alice = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
    const bob = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty"
    const spent = 2_180_899_698n
    setChainGammaSimulatorState({
      keys: [
        {
          id: "k1",
          address: alice,
          cryptoType: "ed25519",
          createdAt: "2026-12-15T14:00:00Z",
          creditedGamma: "0",
          creditedUnits: "0",
          uncreditedGamma: "0",
          uncreditedUnits: "0",
          deposit: {
            coldkey: bob,
            balanceGamma: "2.180899698",
            balanceUnits: spent.toString(),
            spendableGamma: "2.180899698",
            spendableUnits: spent.toString(),
          },
        },
      ],
    })
    setChainGammaRefreshScript([
      "lagging",
      "rate_limited",
      { creditUnits: spent, keyAddress: alice, block: 9_729_754 },
    ])

    const lagging = await refreshChainGamma()
    expect(lagging?.creditedUnits).toBe("0")
    expect(lagging?.keys[0]?.deposit?.spendableUnits).toBe(spent.toString())

    await expect(refreshChainGamma()).rejects.toMatchObject({
      status: 429,
      payload: { code: "chain_gamma_rate_limited", retryAfterMs: 5_000 },
    })

    const credited = await refreshChainGamma()
    expect(credited?.creditedUnits).toBe(spent.toString())
    expect(credited?.creditedGamma).toBe("2.180899698")
    expect(credited?.lastScanBlock).toBe(9_729_754)
    expect(credited?.keys[0]?.creditedUnits).toBe(spent.toString())
    expect(credited?.keys[0]?.deposit).toBeNull()

    expect(await fetchChainGammaStatus()).toEqual(credited)
  })

  it("drives finishPendingDeposit through a lagging refresh and 429 to real credit", async () => {
    const alice = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
    const bob = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty"
    const spent = 2_180_899_698n
    setChainGammaSimulatorState({
      keys: [
        {
          id: "k1",
          address: alice,
          cryptoType: "ed25519",
          createdAt: "2026-12-15T14:00:00Z",
          creditedGamma: "0",
          creditedUnits: "0",
          uncreditedGamma: "0",
          uncreditedUnits: "0",
          deposit: {
            coldkey: bob,
            balanceGamma: "2.180899698",
            balanceUnits: spent.toString(),
            spendableGamma: "2.180899698",
            spendableUnits: spent.toString(),
          },
        },
      ],
    })
    // Refresh 1: pre-spend deposit check (lagging returns the pending deposit).
    // Refresh 2: lagging post-spend refresh.
    // Refresh 3: 429 rate limit.
    // Refresh 4: credited.
    setChainGammaRefreshScript([
      "lagging",
      "lagging",
      "rate_limited",
      { creditUnits: spent, keyAddress: alice, block: 9_729_754 },
    ])

    const initial = await fetchChainGammaStatus()
    expect(initial).not.toBeNull()
    const slept: number[] = []
    const localKey = {
      uid: "user-1",
      address: alice,
      publicKey: "0x00",
      cryptoType: "ed25519" as const,
      createdAt: "",
      sign: async () => `0x${"ab".repeat(64)}`,
      seed: () => new Uint8Array(32),
    }
    const chain = {
      quote: vi.fn(async () => spent),
      deposit: vi.fn(async () => ({ balance: spent, spendable: spent })),
      mint: vi.fn(async () => ({ blockHash: "0x1" })),
      quoteWithStake: vi.fn(async () => spent),
      mintFee: async () => 663046n,
      balances: async () => new Map<string, bigint>(),
      stakePositions: vi.fn(async () => []),
      mintWithStake: vi.fn(async () => ({ blockHash: "0x2" })),
      spend: vi.fn(async () => ({ blockHash: "0x3" })),
      disconnect: vi.fn(async () => undefined),
    }

    const result = await finishPendingDeposit(
      { uid: "user-1", status: initial! },
      () => undefined,
      {
        loadOrCreateKey: async () => localKey,
        loadKey: async () => localKey,
        linkKey: async () => undefined,
        connect: async () => chain,
        transactionSigner: async () => ({ signPayload: vi.fn() }),
        refresh: refreshChainGamma,
        backendQuote: fetchChainGammaQuote,
        backendStakeQuote: fetchChainGammaStakeQuote,
        sleep: async (ms) => {
          slept.push(ms)
        },
      }
    )

    expect(result.credited).toBe(true)
    expect(result.creditedUnits).toBe(spent)
    expect(result.status?.creditedUnits).toBe(spent.toString())
    expect(result.status?.keys[0]?.deposit).toBeNull()
    expect(slept).toEqual([
      CREDIT_POLL_DELAYS_MS[0],
      CREDIT_RATE_LIMIT_FLOOR_MS,
    ])
  })

  it("does not advance account credit or scan block when a credit step matches no key", async () => {
    const alice = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
    const bob = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty"
    setChainGammaSimulatorState({
      lastScanBlock: 5_120_000,
      keys: [
        {
          id: "k1",
          address: alice,
          cryptoType: "ed25519",
          createdAt: "2026-12-15T14:00:00Z",
          creditedGamma: "0",
          creditedUnits: "0",
          uncreditedGamma: "0",
          uncreditedUnits: "0",
          deposit: null,
        },
        {
          id: "k2",
          address: bob,
          cryptoType: "ed25519",
          createdAt: "2026-12-15T14:00:00Z",
          creditedGamma: "0",
          creditedUnits: "0",
          uncreditedGamma: "0",
          uncreditedUnits: "0",
          deposit: null,
        },
      ],
    })
    // Omitted keyAddress with multiple keys matches neither key.
    setChainGammaRefreshScript([
      { creditUnits: 1_000_000_000n, block: 9_999_999 },
    ])

    const refreshed = await refreshChainGamma()
    expect(refreshed?.creditedUnits).toBe("0")
    expect(refreshed?.creditedGamma).toBe("0")
    expect(refreshed?.lastScanBlock).toBe(5_120_000)
    expect(refreshed?.keys.every((k) => k.creditedUnits === "0")).toBe(true)
  })
})
