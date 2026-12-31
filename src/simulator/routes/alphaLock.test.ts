import { beforeEach, describe, expect, it, vi } from "vitest"

// The real API module against the simulator, so every reply goes through the
// schema the app parses.
const sim = vi.hoisted(() => ({
  api: {} as Record<string, (...args: never[]) => unknown>,
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: never[]) => sim.api.fetchDittoAPI!(...args),
  fetchDittoAPIOrThrow: (...args: never[]) =>
    sim.api.fetchDittoAPIOrThrow!(...args),
  parseDittoErrorResponse: (...args: never[]) =>
    sim.api.parseDittoErrorResponse!(...args),
}))

import { fetchAlphaLockStatus, refreshAlphaLock } from "@/api/alphaLock"
import * as simulatorFetchDittoAPI from "../mockFetchDittoAPI"
import { resetSimulatorFlags, setSimulatorFlags } from "../simulatorFlags"
import { setAlphaLockSimulatorState } from "./alphaLock"

Object.assign(sim.api, simulatorFetchDittoAPI)

beforeEach(() => {
  resetSimulatorFlags()
  setAlphaLockSimulatorState(null)
})

describe("Lock to subscribe in the simulator", () => {
  it("is hidden while the flag is off", async () => {
    setSimulatorFlags({ alpha_lock_subscriptions: false })
    expect(await fetchAlphaLockStatus()).toBeNull()
    expect(await refreshAlphaLock()).toBeNull()
  })

  it("offers both tiers and reports an empty wallet", async () => {
    setSimulatorFlags({ alpha_lock_subscriptions: true })
    const status = await fetchAlphaLockStatus()
    expect(status?.tiers.map((tier) => tier.name)).toEqual(["Plus", "Pro"])
    expect((await refreshAlphaLock())?.result).toBe("not_locked")
  })
})
