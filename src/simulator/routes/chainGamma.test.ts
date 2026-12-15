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
import * as simulatorFetchDittoAPI from "../mockFetchDittoAPI"
import { resetSimulatorFlags, setSimulatorFlags } from "../simulatorFlags"
import {
  CHAIN_GAMMA_FLAG,
  resetChainGammaSimulatorState,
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
})
