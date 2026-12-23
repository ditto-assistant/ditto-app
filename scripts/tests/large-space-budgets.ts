/** DITTO-2802 predeclared budgets. This evaluator never treats missing data as zero. */
import type { SimulatorRequestRecord } from "../../src/simulator/simulatorLatency"

type EventSample = { duration: number; delay: number; delayProbe?: boolean }
export interface BudgetPhase {
  name: string
  cpuThrottleRate?: number
  longestTask: number
  blockingMs: number
  longTaskCount?: number
  actionMs?: number
  wallMs: number
  sampledHeapPeakBytes?: number
  heapAtEndBytes?: number
  sampledBrowserRssMaxBytes?: number
  sampledTabRendererRssMaxBytes?: number
  tabRendererHwmBytes?: number
  taskTimeMs?: number
  rendererCpuPercentOneCore?: number
  allRequests?: SimulatorRequestRecord[]
  requests?: SimulatorRequestRecord[]
  interactionSamples?: EventSample[]
  countedEvents?: { delayProbe?: boolean }[]
  composer: boolean
  typed: number
  landed: number
  moot?: boolean
  note?: string
  bootstrapScriptBytes?: number
  rendererCrashCount?: number
  crashControlPassed?: boolean
}

const MIB = 1024 * 1024
export function isLargeSpaceAcceptanceProfile(
  cpu: number,
  network: string,
  latency: number
): boolean {
  return (
    (cpu === 1 && network === "native" && latency === 0) ||
    ([4, 6].includes(cpu) && network === "slow3g" && latency === 1500)
  )
}
const percentile = (values: number[], fraction: number): number | null => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.ceil(sorted.length * fraction) - 1]
}
const maximum = (values: Array<number | undefined>): number | null => {
  const finite = values.filter(
    (value): value is number =>
      typeof value === "number" && Number.isFinite(value)
  )
  return finite.length ? Math.max(...finite) : null
}

export function evaluateLargeSpaceBudgets(phases: BudgetPhase[]) {
  const failures: string[] = []
  const missing: string[] = []
  const metrics: Record<string, number | null> = {}
  const ceiling = (
    name: string,
    value: number | null | undefined,
    limit: number
  ) => {
    metrics[name] = value ?? null
    if (value === null || value === undefined || !Number.isFinite(value))
      missing.push(name)
    else if (value > limit) failures.push(`${name}: ${value} > ${limit}`)
  }
  for (const required of [
    "home",
    "chat",
    "endpoint",
    "session",
    "scroll",
    "pane",
    "scroll-frames",
    "idle-10s",
  ])
    if (!phases.some((p) => p.name === required))
      missing.push(`missing phase: ${required}`)
  const peakHeap = maximum(phases.map((p) => p.sampledHeapPeakBytes))
  const peakRss = maximum(phases.map((p) => p.sampledTabRendererRssMaxBytes))
  ceiling(
    "sampled_heap_peak_mib",
    peakHeap === null ? null : peakHeap / MIB,
    256
  )
  ceiling(
    "sampled_tab_renderer_rss_peak_mib",
    peakRss === null ? null : peakRss / MIB,
    512
  )
  const kernelRss = maximum(phases.map((p) => p.tabRendererHwmBytes))
  ceiling(
    "kernel_tab_renderer_rss_hwm_mib",
    kernelRss === null ? null : kernelRss / MIB,
    512
  )
  const home = phases.find((p) => p.name === "home")
  ceiling("cold_interactive_ms", home?.actionMs, 30_000)
  ceiling("load_longest_task_ms", home?.longestTask, 100)
  ceiling("load_tbt_ms", home?.blockingMs, 250)
  ceiling("load_long_task_count", home?.longTaskCount, 10)
  const switches = phases.filter((p) => p.name.startsWith("switch-"))
  if (switches.length !== 10) missing.push("ten space switches")
  ceiling(
    "switch_interactive_max_ms",
    maximum(switches.map((p) => p.actionMs)),
    3000
  )
  ceiling(
    "switch_longest_task_ms",
    maximum(switches.map((p) => p.longestTask)),
    100
  )
  ceiling("switch_tbt_max_ms", maximum(switches.map((p) => p.blockingMs)), 100)
  ceiling(
    "switch_long_task_count_max",
    maximum(switches.map((p) => p.longTaskCount)),
    2
  )
  const idle = phases.find((p) => p.name === "idle-10s")
  if (idle?.cpuThrottleRate === undefined)
    missing.push("idle CPU throttle rate")
  const nativeIdle =
    idle?.cpuThrottleRate === 1
      ? idle
      : phases.find(
          (p) => p.name === "idle-native-10s" && p.cpuThrottleRate === 1
        )
  if (!nativeIdle) missing.push("native idle CPU companion")
  ceiling(
    "settled_heap_mib",
    idle?.heapAtEndBytes === undefined ? null : idle.heapAtEndBytes / MIB,
    160
  )
  metrics.idle_emulated_renderer_cpu_percent_one_core =
    idle?.rendererCpuPercentOneCore ?? null
  ceiling("idle_cpu_percent_one_core", nativeIdle?.rendererCpuPercentOneCore, 1)
  const idleRequestCounts = [idle, nativeIdle].map((p) => p?.requests?.length)
  ceiling(
    "idle_new_api_requests",
    idleRequestCounts.every((n) => n !== undefined)
      ? maximum(idleRequestCounts)
      : null,
    0
  )
  const retained = idle?.note
    ? (JSON.parse(idle.note) as { retainedGrowthBytes?: number })
    : undefined
  ceiling(
    "retained_growth_mib",
    retained?.retainedGrowthBytes === undefined
      ? null
      : retained.retainedGrowthBytes / MIB,
    10
  )

  const samples = phases.flatMap((p) => p.interactionSamples ?? [])
  const counted = phases.reduce((n, p) => n + (p.countedEvents?.length ?? 0), 0)
  if (counted < samples.length || counted === 0)
    missing.push("valid trusted-input census")
  // Event Timing omits durations <16ms. Count every trusted keydown/click,
  // include omitted entries at their conservative 16ms upper bound, and add
  // 8ms to reported event durations for the browser's rounding interval.
  const censored = Array.from(
    { length: Math.max(0, counted - samples.length) },
    () => 16
  )
  const delays = [...samples.map((e) => e.delay), ...censored]
  // Non-printing driver keys measure event-loop availability. Their wait for
  // an unrelated later paint is not the typing/click presentation proxy.
  const census = phases.flatMap((p) => p.countedEvents ?? [])
  if (
    samples.some((e) => e.delayProbe === undefined) ||
    census.some((e) => e.delayProbe === undefined)
  )
    missing.push("input role classification")
  const responseSamples = samples.filter((e) => e.delayProbe === false)
  const responseCount = census.filter((e) => e.delayProbe === false).length
  if (responseCount === 0 || responseCount < responseSamples.length)
    missing.push("valid typing/click census")
  const durations = [
    ...responseSamples.map((e) => e.duration + 8),
    ...Array.from(
      { length: Math.max(0, responseCount - responseSamples.length) },
      () => 16
    ),
  ]
  ceiling("input_delay_p95_upper_ms", percentile(delays, 0.95), 50)
  ceiling("input_delay_max_upper_ms", maximum(delays), 100)
  ceiling("event_duration_p95_upper_ms", percentile(durations, 0.95), 100)
  ceiling("event_duration_max_upper_ms", maximum(durations), 200)
  for (const p of phases) {
    if (
      !["idle-10s", "idle-native-10s"].includes(p.name) &&
      !Number.isFinite(p.sampledTabRendererRssMaxBytes)
    )
      missing.push(`${p.name}: tab RSS not measured`)
    if (p.composer && p.landed < p.typed)
      failures.push(`${p.name}: lost ${p.typed - p.landed} typed characters`)
    if (p.moot) missing.push(`${p.name}: action did not exercise its target`)
  }

  const requests = phases.at(-1)?.allRequests
  if (!requests?.length) missing.push("completed API corpus")
  if (requests?.some((r) => r.measurementError))
    missing.push("API measurement coverage")
  const jsonRequests = (requests ?? []).filter(
    (r) => !r.aborted && r.bodyBytes !== undefined && r.bodyBytes > 0
  )
  ceiling(
    "api_decoded_body_max_bytes",
    maximum(jsonRequests.map((r) => r.bodyBytes)),
    512 * 1024
  )
  const parseTimes = jsonRequests
    .map((r) => r.jsonParseMs)
    .filter((n): n is number => n !== undefined)
  if (parseTimes.length !== jsonRequests.length)
    missing.push("JSON parse measurement for every JSON response")
  if (requests?.some((r) => r.end === undefined))
    missing.push("API requests still pending at end of run")
  ceiling("json_parse_p95_ms", percentile(parseTimes, 0.95), 10)
  ceiling("json_parse_max_ms", maximum(parseTimes), 25)

  const scroll = phases.find((p) => p.name === "scroll-frames")
  const trials = scroll?.note
    ? (JSON.parse(scroll.note) as Record<
        string,
        Array<{
          moved: number
          fps: number
          p95FrameMs: number | null
          maxFrameMs: number | null
        }>
      >)
    : {}
  for (const surface of ["sidebar", "chat", "memory"]) {
    const values = trials[surface] ?? []
    const valid = values.filter((t) => t.moved >= 50)
    if (values.length !== 3 || valid.length !== 3)
      missing.push(`${surface}: three real scroll trials`)
    const fps = valid.length ? Math.min(...valid.map((t) => t.fps)) : null
    metrics[`${surface}_fps_min`] = fps
    if (fps !== null && fps < 55)
      failures.push(`${surface}_fps_min: ${fps} < 55`)
    ceiling(
      `${surface}_frame_p95_ms`,
      maximum(valid.map((t) => t.p95FrameMs ?? undefined)),
      25
    )
    ceiling(
      `${surface}_frame_max_ms`,
      maximum(valid.map((t) => t.maxFrameMs ?? undefined)),
      100
    )
  }
  const last = phases.at(-1)
  ceiling(
    "bootstrap_script_wire_bytes",
    last?.bootstrapScriptBytes,
    1024 * 1024
  )
  ceiling("renderer_crashes", last?.rendererCrashCount, 0)
  if (!last?.crashControlPassed)
    missing.push("isolated renderer crash positive control")
  return {
    metrics,
    failures,
    missing,
    verdict: failures.length
      ? "FAIL"
      : missing.length
        ? "INCONCLUSIVE"
        : "PASS",
  }
}
