import { describe, expect, it } from "vitest"
import {
  type BudgetPhase,
  evaluateLargeSpaceBudgets,
  isLargeSpaceAcceptanceProfile,
} from "../../../scripts/tests/large-space-budgets"

const phase = (name: string): BudgetPhase => ({
  name,
  cpuThrottleRate: 1,
  longestTask: 0,
  blockingMs: 0,
  longTaskCount: 0,
  wallMs: 10000,
  actionMs: 100,
  sampledHeapPeakBytes: 100 * 2 ** 20,
  heapAtEndBytes: 100 * 2 ** 20,
  sampledBrowserRssMaxBytes: 1400 * 2 ** 20,
  sampledTabRendererRssMaxBytes: 400 * 2 ** 20,
  taskTimeMs: 0,
  rendererCpuPercentOneCore: 0,
  typed: 1,
  landed: 1,
  composer: true,
  countedEvents: [{ delayProbe: false }],
  interactionSamples: [],
})
function fixture() {
  const phases = [
    phase("home"),
    ...["chat", "endpoint", "session", "scroll", "pane"].map(phase),
    ...Array.from({ length: 10 }, (_, i) => phase(`switch-${i + 1}`)),
  ]
  const scroll = phase("scroll-frames")
  scroll.note = JSON.stringify(
    Object.fromEntries(
      ["sidebar", "chat", "memory"].map((name) => [
        name,
        Array.from({ length: 3 }, () => ({
          moved: 100,
          fps: 60,
          p95FrameMs: 17,
          maxFrameMs: 20,
        })),
      ])
    )
  )
  phases.push(scroll)
  const idle = phase("idle-10s")
  idle.actionMs = 10000
  idle.requests = []
  idle.note = JSON.stringify({ retainedGrowthBytes: 0 })
  idle.allRequests = [
    {
      path: "/api/test",
      method: "GET",
      start: 0,
      end: 10,
      bodyBytes: 100,
      jsonParseMs: 1,
    },
  ]
  idle.tabRendererHwmBytes = 400 * 2 ** 20
  idle.bootstrapScriptBytes = 100
  idle.rendererCrashCount = 0
  idle.crashControlPassed = true
  phases.push(idle)
  return phases
}

describe("large-space budget evaluator (synthetic test records, not measurements)", () => {
  it("accepts only the predeclared native and worst-case profiles", () => {
    expect(isLargeSpaceAcceptanceProfile(1, "native", 0)).toBe(true)
    expect(isLargeSpaceAcceptanceProfile(4, "slow3g", 1500)).toBe(true)
    expect(isLargeSpaceAcceptanceProfile(6, "slow3g", 1500)).toBe(true)
    expect(isLargeSpaceAcceptanceProfile(2, "slow3g", 1500)).toBe(false)
    expect(isLargeSpaceAcceptanceProfile(4, "native", 1500)).toBe(false)
    expect(isLargeSpaceAcceptanceProfile(6, "slow3g", 300)).toBe(false)
  })
  it("passes a complete within-budget record, including censored fast input", () => {
    const result = evaluateLargeSpaceBudgets(fixture())
    expect(result.verdict).toBe("PASS")
    expect(result.metrics.input_delay_p95_upper_ms).toBe(16)
  })
  it("fails measured CPU, heap, payload, crash and input regressions", () => {
    const phases = fixture()
    phases[0].sampledHeapPeakBytes = 257 * 2 ** 20
    phases[0].landed = 0
    const idle = phases.at(-1)!
    idle.taskTimeMs = 200
    idle.rendererCpuPercentOneCore = 2
    idle.rendererCrashCount = 1
    idle.tabRendererHwmBytes = 600 * 2 ** 20
    idle.allRequests![0].bodyBytes = 513 * 1024
    const result = evaluateLargeSpaceBudgets(phases)
    expect(result.verdict).toBe("FAIL")
    expect(result.failures.length).toBeGreaterThanOrEqual(5)
  })
  it("never converts missing instruments or a short sample set into zeroes", () => {
    const phases = fixture()
    phases.pop()
    phases.splice(
      phases.findIndex((phase) => phase.name.startsWith("switch-")),
      1
    )
    const result = evaluateLargeSpaceBudgets(phases)
    expect(result.verdict).toBe("INCONCLUSIVE")
    expect(result.metrics.idle_cpu_percent_one_core).toBeNull()
    expect(result.missing).toContain("ten space switches")
  })
  it("does not turn immobile frame samples into a measured scroll failure", () => {
    const phases = fixture()
    const phase = phases.find((p) => p.name === "scroll-frames")!
    const scroll = JSON.parse(phase.note!)
    scroll.memory[0] = {
      moved: 0,
      fps: 1,
      p95FrameMs: 10000,
      maxFrameMs: 10000,
    }
    phase.note = JSON.stringify(scroll)
    const result = evaluateLargeSpaceBudgets(phases)
    expect(result.verdict).toBe("INCONCLUSIVE")
    expect(result.missing).toContain("memory: three real scroll trials")
    expect(result.metrics.memory_fps_min).toBe(60)
  })
  it("requires a tab RSS sample in every timed non-idle phase", () => {
    const phases = fixture()
    phases[0].sampledTabRendererRssMaxBytes = undefined
    const result = evaluateLargeSpaceBudgets(phases)
    expect(result.verdict).toBe("INCONCLUSIVE")
    expect(result.missing).toContain("home: tab RSS not measured")
  })
  it("keeps measured memory failures when an action is incomplete", () => {
    const phases = fixture()
    const failed = phases.find((p) => p.name === "scroll")!
    failed.moot = true
    failed.longestTask = NaN
    failed.blockingMs = NaN
    failed.sampledHeapPeakBytes = 300 * 2 ** 20
    failed.sampledTabRendererRssMaxBytes = 600 * 2 ** 20
    failed.composer = false
    failed.typed = 0
    const result = evaluateLargeSpaceBudgets(phases)
    expect(result.verdict).toBe("FAIL")
    expect(result.metrics.sampled_heap_peak_mib).toBe(300)
    expect(result.metrics.sampled_tab_renderer_rss_peak_mib).toBe(600)
    expect(result.missing).toContain(
      "scroll: action did not exercise its target"
    )
  })
  it("keeps Pause input delay but excludes its unrelated later paint", () => {
    const phases = fixture()
    phases[0].countedEvents = [{ delayProbe: true }, { delayProbe: false }]
    phases[0].interactionSamples = [
      { duration: 6000, delay: 150, delayProbe: true },
      { duration: 40, delay: 20, delayProbe: false },
    ]
    const result = evaluateLargeSpaceBudgets(phases)
    expect(result.metrics.input_delay_max_upper_ms).toBe(150)
    expect(result.metrics.event_duration_max_upper_ms).toBe(48)
    expect(result.failures.some((f) => f.startsWith("input_delay_max"))).toBe(
      true
    )
    expect(result.failures.some((f) => f.startsWith("event_duration"))).toBe(
      false
    )
  })
  it("cannot pass event duration without classifying the measured input", () => {
    const phases = fixture()
    phases[0].interactionSamples = [{ duration: 40, delay: 20 }]
    expect(evaluateLargeSpaceBudgets(phases).missing).toContain(
      "input role classification"
    )
  })
  it("requires a native idle companion and never subtracts emulation cost", () => {
    const phases = fixture()
    const idle = phases.at(-1)!
    idle.cpuThrottleRate = 4
    idle.rendererCpuPercentOneCore = 82
    let result = evaluateLargeSpaceBudgets(phases)
    expect(result.missing).toContain("native idle CPU companion")
    expect(result.metrics.idle_cpu_percent_one_core).toBeNull()
    const native = {
      ...idle,
      name: "idle-native-10s",
      cpuThrottleRate: 1,
      rendererCpuPercentOneCore: 2,
    }
    phases.push(native)
    result = evaluateLargeSpaceBudgets(phases)
    expect(result.metrics.idle_emulated_renderer_cpu_percent_one_core).toBe(82)
    expect(result.metrics.idle_cpu_percent_one_core).toBe(2)
    expect(
      result.failures.some((f) => f.startsWith("idle_cpu_percent_one_core"))
    ).toBe(true)
    native.rendererCpuPercentOneCore = 0
    native.requests = [{ path: "/api/poll", method: "GET", start: 0 }]
    result = evaluateLargeSpaceBudgets(phases)
    expect(result.failures).toContain("idle_new_api_requests: 1 > 0")
  })
  it("cannot pass an HTTP response whose JSON measurements are missing", () => {
    const phases = fixture()
    phases.at(-1)!.allRequests!.push({
      path: "/api/unregistered-json",
      method: "GET",
      start: 1,
      end: 2,
      measurementError: "missing byte metadata",
    })
    const result = evaluateLargeSpaceBudgets(phases)
    expect(result.verdict).toBe("INCONCLUSIVE")
    expect(result.missing).toContain("API measurement coverage")
  })
  it("cannot pass when the renderer kernel high-water counter is unavailable", () => {
    const phases = fixture()
    phases.at(-1)!.tabRendererHwmBytes = undefined
    const result = evaluateLargeSpaceBudgets(phases)
    expect(result.verdict).toBe("INCONCLUSIVE")
    expect(result.metrics.kernel_tab_renderer_rss_hwm_mib).toBeNull()
  })
})
