import { afterEach, describe, expect, it } from "vitest"
import {
  getPerfMetricsSummary,
  isPerfProfilerEnabled,
  markPerfInteractionEnd,
  markPerfInteractionStart,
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
})
