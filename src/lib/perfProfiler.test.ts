import { afterEach, describe, expect, it, vi } from "vitest"
import {
  getPerfMetricsSummary,
  isPerfProfilerEnabled,
  markPerfInteractionEnd,
  markPerfInteractionStart,
  PERF_PROFILER_STORAGE_KEY,
  resetPerfMetrics,
  setPerfProfilerEnabled,
} from "./perfProfiler"

describe("perfProfiler", () => {
  afterEach(() => {
    setPerfProfilerEnabled(false)
    resetPerfMetrics()
  })

  it("is disabled by default and treats interaction marks as no-ops", () => {
    expect(isPerfProfilerEnabled()).toBe(false)
    markPerfInteractionStart("new_agent")
    expect(markPerfInteractionEnd("new_agent")).toBeNull()
    const summary = getPerfMetricsSummary()
    expect(summary.enabled).toBe(false)
    expect(summary.flows.new_agent.count).toBe(0)
  })

  it("records sanitized numeric flow timings when explicitly enabled", () => {
    setPerfProfilerEnabled(true)
    expect(isPerfProfilerEnabled()).toBe(true)

    markPerfInteractionStart("new_agent")
    const elapsed = markPerfInteractionEnd("new_agent")
    expect(elapsed).not.toBeNull()
    expect(elapsed).toBeGreaterThanOrEqual(0)

    const summary = getPerfMetricsSummary()
    expect(summary.enabled).toBe(true)
    expect(summary.flows.new_agent.count).toBe(1)
    expect(summary.flows.new_agent.maxMs).toBeGreaterThanOrEqual(0)
  })

  it("resets collected metrics cleanly", () => {
    setPerfProfilerEnabled(true)
    markPerfInteractionStart("agent_switch")
    markPerfInteractionEnd("agent_switch")
    expect(getPerfMetricsSummary().flows.agent_switch.count).toBe(1)

    resetPerfMetrics()
    expect(getPerfMetricsSummary().flows.agent_switch.count).toBe(0)
  })

  it("restores observers on module load when persisted opt-in is enabled", async () => {
    const observe = vi.fn()
    const disconnect = vi.fn()
    const MockObserver = vi.fn(function MockPerformanceObserver() {
      return { observe, disconnect }
    })
    vi.stubGlobal("PerformanceObserver", MockObserver)
    window.localStorage.setItem(PERF_PROFILER_STORAGE_KEY, "1")
    vi.resetModules()
    try {
      const reloaded = await import("./perfProfiler")
      expect(reloaded.isPerfProfilerEnabled()).toBe(true)
      expect(observe).toHaveBeenCalled()
      reloaded.setPerfProfilerEnabled(false)
    } finally {
      vi.unstubAllGlobals()
      window.localStorage.removeItem(PERF_PROFILER_STORAGE_KEY)
    }
  })
})
