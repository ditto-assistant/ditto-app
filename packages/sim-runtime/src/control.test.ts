import { afterEach, describe, expect, it, vi } from "vitest"
import { createClock } from "./clock"
import { installSimControl, waitForSimulatorIdle } from "./control"
import { createFlagStore } from "./flags"
import { createOverrideRegistry } from "./overrides"
import {
  beginSimulatorRequest,
  resetSimulatorLatencyCache,
  simulatorLatencyMs,
} from "./latency"

let uninstall: (() => void) | undefined

afterEach(() => {
  uninstall?.()
  uninstall = undefined
  window.sessionStorage.clear()
  window.__dittoSimRequests = []
  resetSimulatorLatencyCache()
})

describe("installSimControl", () => {
  it("installs window.__dittoSim (version 1) with aliases and extensions", () => {
    const extra = { openThread: vi.fn(), setFlags: vi.fn() }
    const handle = installSimControl({
      aliases: ["__legacySim"],
      extensions: extra,
      flags: createFlagStore({ storageKey: "t-flags" }),
    })
    uninstall = handle.uninstall
    const sim = window.__dittoSim!
    expect(sim.version).toBe(1)
    expect((window as unknown as Record<string, unknown>).__legacySim).toBe(sim)
    expect(handle.api.openThread).toBe(extra.openThread)
    // Standard members win over extensions with the same name.
    sim.setFlags({ beta: false })
    expect(extra.setFlags).not.toHaveBeenCalled()
    expect(sim.state()).toMatchObject({ flags: { beta: false } })
    handle.uninstall()
    uninstall = undefined
    expect(window.__dittoSim).toBeUndefined()
  })

  it("routes setFlags, override and clearOverrides to the stores", async () => {
    const flags = createFlagStore({
      storageKey: "t-flags",
      registry: ["beta"],
    })
    const overrides = createOverrideRegistry()
    const setFlags = vi.fn(async (f: Record<string, boolean>) => flags.set(f))
    uninstall = installSimControl({ flags, setFlags, overrides }).uninstall
    const sim = window.__dittoSim!
    await sim.setFlags({ beta: false })
    expect(setFlags).toHaveBeenCalledWith({ beta: false })
    expect(flags.isOn("beta")).toBe(false)
    expect(() => flags.set({ nope: true })).toThrow(/unknown flag/)
    expect(sim.state()).toMatchObject({
      flags: { beta: false },
      flagsEffective: { beta: false },
      flagsDefault: true,
    })
    sim.override("/api/x", { status: 404 })
    expect(overrides.match("/api/x", "GET")?.status).toBe(404)
    sim.clearOverrides()
    expect(overrides.list()).toEqual([])
  })

  it("installs the clock lazily, on the first change", () => {
    const clock = createClock({ start: "2026-03-10T09:30:00.000Z", rate: 0 })
    uninstall = installSimControl({ clock }).uninstall
    const sim = window.__dittoSim!
    expect(clock.installed()).toBe(false)
    expect(sim.clock.now()).toBe("2026-03-10T09:30:00.000Z")
    sim.clock.advance(60_000)
    expect(clock.installed()).toBe(true)
    expect(new Date().toISOString()).toBe("2026-03-10T09:31:00.000Z")
    sim.clock.set("2026-12-24T00:00:00.000Z")
    expect(Date.now()).toBe(Date.parse("2026-12-24T00:00:00.000Z"))
    sim.clock.rate(1)
    uninstall()
    uninstall = undefined
    expect(new Date().getFullYear()).toBeGreaterThanOrEqual(2026)
    expect(clock.installed()).toBe(false)
  })

  it("never patches the clock when installClock is false", () => {
    const clock = createClock({ start: 0, rate: 0 })
    uninstall = installSimControl({ clock, installClock: false }).uninstall
    window.__dittoSim!.clock.advance(5)
    expect(clock.installed()).toBe(false)
    expect(clock.ms()).toBe(5)
  })

  it("sets latency, emits events and reports state", () => {
    const handle = installSimControl({ state: () => ({ app: "ledger" }) })
    uninstall = handle.uninstall
    const seen: unknown[] = []
    handle.events.on("invoice.paid", (_event, payload) => seen.push(payload))
    const sim = window.__dittoSim!
    sim.latency(250)
    expect(simulatorLatencyMs()).toBe(250)
    sim.emit("invoice.paid", { id: "inv_1" })
    expect(seen).toEqual([{ id: "inv_1" }])
    expect(sim.state()).toMatchObject({
      version: 1,
      latencyMs: 250,
      app: "ledger",
      inFlight: 0,
    })
  })
})

describe("ready", () => {
  it("resolves once no simulated request is in flight", async () => {
    vi.useFakeTimers()
    try {
      uninstall = installSimControl().uninstall
      const record = beginSimulatorRequest("/api/a", "GET")!
      let settled = false
      const ready = window.__dittoSim!.ready().then(() => {
        settled = true
      })
      await vi.advanceTimersByTimeAsync(100)
      expect(settled).toBe(false)
      record.end = performance.now()
      await vi.advanceTimersByTimeAsync(100)
      await ready
      expect(settled).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it("times out on real time even when the simulated clock is frozen", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      const clock = createClock({ start: 0, rate: 0 })
      const restore = clock.install()
      try {
        let error: unknown
        const ready = waitForSimulatorIdle(100, () => 1).catch((e) => {
          error = e
        })
        await vi.advanceTimersByTimeAsync(200)
        await ready
        expect(String(error)).toMatch(/timed out/)
      } finally {
        restore()
      }
    } finally {
      vi.useRealTimers()
    }
  })

  it("times out on real elapsed time when poll timers are throttled", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    const fakeSetTimeout = globalThis.setTimeout
    // A background tab: every short poll timer fires a second late.
    vi.stubGlobal("setTimeout", ((fn: () => void, ms?: number) =>
      fakeSetTimeout(fn, (ms ?? 0) < 100 ? 1_000 : ms)) as typeof setTimeout)
    try {
      let error: unknown
      const ready = waitForSimulatorIdle(2_000, () => 1).catch((e) => {
        error = e
      })
      await vi.advanceTimersByTimeAsync(2_500)
      await ready
      expect(String(error)).toMatch(/timed out after 2000 ms/)
    } finally {
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })

  it("rejects after the timeout", async () => {
    await expect(waitForSimulatorIdle(30, () => 1)).rejects.toThrow(/timed out/)
  })
})
