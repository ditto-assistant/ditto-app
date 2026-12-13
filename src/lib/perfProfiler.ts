/**
 * Opt-in frontend performance profiling hooks for the Ditto PWA.
 *
 * Disabled by default. When disabled, all hooks are zero-overhead no-ops and
 * no PerformanceObservers are registered. Never collects user identifiers,
 * account IDs, emails, thread titles, or message text.
 */

export const PERF_PROFILER_STORAGE_KEY = "ditto:perf-profiler"

export type PerfFlowName =
  | "new_agent"
  | "agent_switch"
  | "thread_open"
  | "long_thread_scroll"
  | "composer_typing"

export interface PerfFlowSummary {
  count: number
  p50Ms: number
  p95Ms: number
  maxMs: number
}

export interface PerfMetricsSummary {
  enabled: boolean
  longTaskCount: number
  longTaskTotalMs: number
  longTaskMaxMs: number
  inputDelaySamples: number
  inputDelayP50Ms: number | null
  inputDelayP95Ms: number | null
  inputDelayMaxMs: number | null
  flows: Record<PerfFlowName, PerfFlowSummary>
}

const MAX_SAMPLES_PER_BUCKET = 200

const FLOW_NAMES: readonly PerfFlowName[] = [
  "new_agent",
  "agent_switch",
  "thread_open",
  "long_thread_scroll",
  "composer_typing",
]

let explicitEnabled: boolean | null = null
let observersInstalled = false
let longTaskObserver: PerformanceObserver | null = null
let eventTimingObserver: PerformanceObserver | null = null

const activeStarts = new Map<PerfFlowName, number>()
const flowDurations = new Map<PerfFlowName, number[]>()
let longTaskCount = 0
let longTaskTotalMs = 0
let longTaskMaxMs = 0
const inputDelays: number[] = []

function pushBounded(bucket: number[], value: number) {
  if (!Number.isFinite(value) || value < 0) return
  if (bucket.length >= MAX_SAMPLES_PER_BUCKET) {
    bucket.shift()
  }
  bucket.push(value)
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
  )
  return round2(sorted[idx] ?? 0)
}

export function isPerfProfilerEnabled(): boolean {
  if (explicitEnabled !== null) return explicitEnabled
  if (typeof window === "undefined") return false
  try {
    return window.localStorage.getItem(PERF_PROFILER_STORAGE_KEY) === "1"
  } catch {
    return false
  }
}

export function setPerfProfilerEnabled(enabled: boolean): void {
  explicitEnabled = enabled
  if (typeof window !== "undefined") {
    try {
      if (enabled) {
        window.localStorage.setItem(PERF_PROFILER_STORAGE_KEY, "1")
      } else {
        window.localStorage.removeItem(PERF_PROFILER_STORAGE_KEY)
      }
    } catch {
      // Ignore storage errors in restricted contexts.
    }
  }
  if (enabled) {
    installPerfObservers()
  } else {
    uninstallPerfObservers()
  }
}

export function installPerfObservers(): void {
  if (!isPerfProfilerEnabled() || observersInstalled) return
  if (typeof PerformanceObserver === "undefined") return

  observersInstalled = true
  try {
    longTaskObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.duration > 50) {
          longTaskCount += 1
          longTaskTotalMs += entry.duration
          if (entry.duration > longTaskMaxMs) {
            longTaskMaxMs = entry.duration
          }
        }
      }
    })
    longTaskObserver.observe({ type: "longtask", buffered: false })
  } catch {
    longTaskObserver = null
  }

  try {
    eventTimingObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as PerformanceEventTiming[]) {
        if (
          entry.name === "keydown" ||
          entry.name === "input" ||
          entry.name === "click"
        ) {
          const delay = Math.max(0, entry.processingStart - entry.startTime)
          pushBounded(inputDelays, delay)
        }
      }
    })
    eventTimingObserver.observe({
      type: "event",
      buffered: false,
      durationThreshold: 16,
    } as PerformanceObserverInit)
  } catch {
    eventTimingObserver = null
  }
}

export function uninstallPerfObservers(): void {
  longTaskObserver?.disconnect()
  longTaskObserver = null
  eventTimingObserver?.disconnect()
  eventTimingObserver = null
  observersInstalled = false
}

export function markPerfInteractionStart(flow: PerfFlowName): void {
  if (!isPerfProfilerEnabled()) return
  activeStarts.set(flow, performance.now())
}

export function markPerfInteractionEnd(flow: PerfFlowName): number | null {
  if (!isPerfProfilerEnabled()) return null
  const start = activeStarts.get(flow)
  if (start === undefined) return null
  activeStarts.delete(flow)
  const duration = Math.max(0, performance.now() - start)
  let bucket = flowDurations.get(flow)
  if (!bucket) {
    bucket = []
    flowDurations.set(flow, bucket)
  }
  pushBounded(bucket, duration)
  return round2(duration)
}

export function resetPerfMetrics(): void {
  activeStarts.clear()
  flowDurations.clear()
  longTaskCount = 0
  longTaskTotalMs = 0
  longTaskMaxMs = 0
  inputDelays.length = 0
}

export function getPerfMetricsSummary(): PerfMetricsSummary {
  const flows = {} as Record<PerfFlowName, PerfFlowSummary>
  for (const name of FLOW_NAMES) {
    const samples = flowDurations.get(name) ?? []
    flows[name] = {
      count: samples.length,
      p50Ms: percentile(samples, 50),
      p95Ms: percentile(samples, 95),
      maxMs: samples.length ? round2(Math.max(...samples)) : 0,
    }
  }
  return {
    enabled: isPerfProfilerEnabled(),
    longTaskCount,
    longTaskTotalMs: round2(longTaskTotalMs),
    longTaskMaxMs: round2(longTaskMaxMs),
    inputDelaySamples: inputDelays.length,
    inputDelayP50Ms: inputDelays.length ? percentile(inputDelays, 50) : null,
    inputDelayP95Ms: inputDelays.length ? percentile(inputDelays, 95) : null,
    inputDelayMaxMs: inputDelays.length
      ? round2(Math.max(...inputDelays))
      : null,
    flows,
  }
}

if (isPerfProfilerEnabled()) {
  installPerfObservers()
}
