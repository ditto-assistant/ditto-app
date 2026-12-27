#!/usr/bin/env bun
/**
 * Does a space full of Ditto Router data keep the page responsive? (DITTO-2529)
 *
 * SIMULATOR_URL=http://127.0.0.1:4173 bun scripts/tests/simulator-large-space-perf.ts
 *   LS_SCENARIO=large-space-subnet   or large-space-ditto (src/simulator/scenarios/largeSpace.ts)
 *   LS_RUNS=3                        fresh browser context per run
 *   LS_CPU=4                         CDP CPU throttle
 *   SIM_LATENCY=300                  ms per mocked API round trip
 *   LS_PHASE_MS=6000                 how long each phase types and watches
 *   LS_MAX_TASK_MS=1000              gate: longest task or key wait allowed in
 *                                    the in-space phases (not Home)
 *   LS_PROFILE_DIR=dir               also write a CPU profile per phase and
 *                                    print the top self-time functions
 *   LS_OUT=path.json                 raw records
 *   LS_NETWORK=native|slow3g         CDP assets: 400ms, 50,000 bytes/s
 *   LS_CAPTURE_DIR=dir               separate heap/timeline/trace diagnostics
 *
 * DITTO-2802 adds large-space-20k / large-space-50k. See
 * docs/qa/ditto-2802-budgets.md: their broader acceptance contract remains
 * INCONCLUSIVE until every metric there is implemented and measured.
 *
 * A run walks the path the freeze was reported on, in the space:
 *   home      open the app on Home in the space (?graph=<alias>)
 *   chat      open a small ordinary chat ("Public Comms")
 *   endpoint  open the busiest endpoint agent (inference:screener / glm-for-claude)
 *   session   open its longest Router session (3,424 / 7,426 turns)
 *   scroll    page that session's history back 8 times
 *   pane      drill into the endpoint in the Agents pane and back
 * Each phase types into the visible composer one key every 80 ms (Event
 * Timing gives each key's real wait) and records every long task that
 * overlaps it. It reports per phase: longest task, total blocking time (the
 * time beyond 50 ms of each long task), the longest key wait, and keys lost.
 * Two outcomes are INCONCLUSIVE, never a pass:
 *   - a moot run: the action could not do its job (the pane row was not
 *     found, or scrolling rendered no turns). It is left out of the gate's
 *     count, labelled in the table, and the probe exits 2 when nothing failed.
 *   - a phase where a run pressed no key: its input latency is unknown, its
 *     key wait reads "not measured", the result line names it, and the probe
 *     exits 2 when nothing failed. Its long tasks are still measured and gated.
 * Surfaces without a composer (a Router session, scrolled history) get Pause
 * key presses instead of typing: real key events whose wait Event Timing
 * measures, with "keys kept" shown as n/a.
 * Exit codes: 1 a measured run went over the bound, 2 inconclusive (a moot
 * run or unmeasured input, nothing over), 0 every gated run measured, input
 * included, and under the bound.
 *
 * A run FAILS when a task or key wait in any phase after Home exceeds
 * LS_MAX_TASK_MS. Home includes the cold app load, which is reported but
 * not gated here (DITTO-2237 owns first-load cost). The default 1,000 ms
 * separates the builds measured for DITTO-2529: every run before the Solid
 * fix had a 1,984–2,719 ms task in the space, every run after stayed at or
 * below 770 ms (docs/qa/large-space-scenarios.md).
 *
 * The simulator answers the API in-process, so building and serialising
 * mocked pages also costs main-thread time that production does not spend.
 * Compare before/after on the same build mode; build with
 * SIMULATOR_SOLID_BUILD=production for numbers and use LS_PROFILE_DIR on a
 * build without minification for attribution (see the doc above).
 */
import { createHash } from "node:crypto"
import { cpus, totalmem } from "node:os"
import { execFileSync } from "node:child_process"
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { type CDPSession, chromium, type Page } from "playwright"
import { readComposerValue } from "./composerLocator"

import {
  evaluateLargeSpaceBudgets,
  isLargeSpaceAcceptanceProfile,
} from "./large-space-budgets"

import {
  LARGE_SPACE_SPECS,
  type LargeSpaceScenario,
  largeSpaceSessionId,
} from "../../src/simulator/scenarios/largeSpace"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173").replace(
  /\/$/,
  ""
)
const SCENARIO = (process.env.LS_SCENARIO ??
  "large-space-subnet") as LargeSpaceScenario
const SPEC = LARGE_SPACE_SPECS[SCENARIO]
if (!SPEC) throw new Error(`Unknown LS_SCENARIO: ${SCENARIO}`)
if (
  process.env.BENCHMARK_SHA &&
  !/^[0-9a-f]{40}$/.test(process.env.BENCHMARK_SHA)
)
  throw new Error("BENCHMARK_SHA must be a full commit SHA")
const RUNS = Number(process.env.LS_RUNS ?? "3")
// Zero runs would report nothing and exit 0, a gate that cannot fail.
if (!Number.isInteger(RUNS) || RUNS < 1)
  throw new Error(
    `LS_RUNS must be a positive integer, got ${process.env.LS_RUNS}`
  )
const CPU = Number(process.env.LS_CPU ?? "4")
const LATENCY = process.env.SIM_LATENCY ?? "300"
const NETWORK = process.env.LS_NETWORK ?? "native"
if (!["native", "slow3g"].includes(NETWORK))
  throw new Error("LS_NETWORK must be native or slow3g")
const DEBUG_CDP = process.env.LS_DEBUG_CDP === "1"
const CAPTURE_DIR = process.env.LS_CAPTURE_DIR
if (CAPTURE_DIR) mkdirSync(CAPTURE_DIR, { recursive: true })
const PHASE_MS = Number(process.env.LS_PHASE_MS ?? "6000")
const HISTORY_TIMEOUT_MS = Number(process.env.LS_HISTORY_TIMEOUT_MS ?? "240000")
if (!Number.isFinite(HISTORY_TIMEOUT_MS) || HISTORY_TIMEOUT_MS < 1000)
  throw new Error("LS_HISTORY_TIMEOUT_MS must be at least 1000")
const MAX_TASK = Number(process.env.LS_MAX_TASK_MS ?? "1000")
if (!Number.isFinite(CPU) || CPU < 1 || CPU > 6)
  throw new Error("LS_CPU must be between 1 and 6")
if (
  !Number.isFinite(Number(LATENCY)) ||
  Number(LATENCY) < 0 ||
  Number(LATENCY) > 10_000
)
  throw new Error("SIM_LATENCY must be between 0 and 10000")
if (!Number.isFinite(PHASE_MS) || PHASE_MS < 1000)
  throw new Error("LS_PHASE_MS must be at least 1000")
if (!Number.isFinite(MAX_TASK) || MAX_TASK <= 0)
  throw new Error("LS_MAX_TASK_MS must be positive")
/** Phases the gate applies to: everything after the cold load. */
const gated = (phase: string) =>
  !["home", "idle-10s", "idle-native-10s", "scroll-frames"].includes(phase)
const PROFILE_DIR = process.env.LS_PROFILE_DIR
const OUT = process.env.LS_OUT
const COMPOSER =
  "[data-testid='chat-composer-textarea'], textarea#home-chat-input"

// The busiest endpoint is the one holding the longest session.
const busiest = SPEC.endpoints.reduce(
  (best, e, i) =>
    Math.max(...e.sessions) > Math.max(...SPEC.endpoints[best].sessions)
      ? i
      : best,
  0
)
const endpointAgent = `external:inference-sim-${SPEC.key}-${busiest}`
const longest = SPEC.endpoints[busiest].sessions.indexOf(
  Math.max(...SPEC.endpoints[busiest].sessions)
)
const sessionThread = largeSpaceSessionId(SPEC, busiest, longest)
const smallChat = `sim-${SPEC.key}-chat-${Math.max(
  1,
  SPEC.chats.findIndex((c) => c.turns <= 4) + 1
)}-main`

let browserPID = 0
let tabRendererPIDs = new Set<number>()
let lastRssProcesses: { pid: number; parent: number; rssBytes: number }[] = []
/** Conservative sum for this dedicated browser tree, including browser/GPU.
 * RSS includes shared pages more than once; report this as a sampled ceiling.
 */
function browserRssBytes(): number {
  const rows = execFileSync("ps", ["-eo", "pid=,ppid=,rss="], {
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number))
  const owned = new Set([browserPID])
  for (let changed = true; changed; ) {
    changed = false
    for (const [pid, parent] of rows)
      if (owned.has(parent) && !owned.has(pid)) {
        owned.add(pid)
        changed = true
      }
  }
  lastRssProcesses = rows
    .filter(([pid]) => owned.has(pid))
    .map(([pid, parent, rss]) => ({ pid, parent, rssBytes: rss * 1024 }))
  return lastRssProcesses.reduce((sum, process) => sum + process.rssBytes, 0)
}

let clockTicksPerSecond: number | undefined
function rendererCpuSample() {
  if (process.platform !== "linux" || !tabRendererPIDs.size) return undefined
  clockTicksPerSecond ??= Number(
    execFileSync("getconf", ["CLK_TCK"], { encoding: "utf8" }).trim()
  )
  if (!Number.isFinite(clockTicksPerSecond) || clockTicksPerSecond <= 0)
    throw new Error("Kernel CPU clock rate unavailable")
  const ticks = [...tabRendererPIDs].reduce((sum, pid) => {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8")
    const fields = stat
      .slice(stat.lastIndexOf(")") + 2)
      .trim()
      .split(/\s+/)
    const value = Number(fields[11]) + Number(fields[12])
    if (!Number.isFinite(value))
      throw new Error("Kernel renderer CPU sample unavailable")
    return sum + value
  }, 0)
  return { ticks, at: performance.now(), hz: clockTicksPerSecond }
}

interface Probe {
  tasks: [number, number][]
  keys: { start: number; delay: number; duration: number }[]
  frames: number[]
  events: {
    name: string
    start: number
    delay: number
    duration: number
    delayProbe?: boolean
  }[]
  countedEvents: { name: string; start: number; delayProbe: boolean }[]
  frameHandle: number
}
declare global {
  interface Window {
    __lsProbe?: Probe
    __lsPersistWrites?: {
      start: number
      durationMs: number
      chars: number
      queryCount: number
      roots: Record<string, number>
      directories?: {
        key: unknown[]
        agents: {
          id: string
          name: string
          kind: string
          endpointId?: string
        }[]
      }[]
    }[]
  }
}

/**
 * DITTO-2802: was the chat transcript on screen when each conversation
 * request started and when it ended? Marks the simulator's own request
 * records. One geometry read per conversation request, none while idle.
 */
function installHistoryVisibilityProbe() {
  const transcriptVisible = () => {
    if (document.visibilityState === "hidden") return false
    const view = document.querySelector<HTMLElement>(".messages-scroll-view")
    if (!view?.isConnected || view.clientHeight <= 0) return false
    if (view.closest('[aria-hidden="true"], [inert]')) return false
    return !!view.querySelector(
      ".message-pair[data-message-id], [data-turn-key]"
    )
  }
  type Marked = Record<string, unknown> & { path?: unknown }
  const log: Marked[] = []
  const push = log.push.bind(log)
  log.push = (...records: Marked[]) => {
    for (const record of records) {
      if (
        typeof record?.path !== "string" ||
        !record.path.includes("/conversations?")
      )
        continue
      record.visibleAtStart = transcriptVisible()
      let end: unknown
      Object.defineProperty(record, "end", {
        enumerable: true,
        configurable: true,
        get: () => end,
        set: (value: unknown) => {
          end = value
          record.visibleAtEnd = transcriptVisible()
        },
      })
    }
    return push(...records)
  }
  ;(window as unknown as { __dittoSimRequests: Marked[] }).__dittoSimRequests =
    log
}

type MarkedRequest = {
  path: string
  end?: number
  aborted?: boolean
  bodyBytes?: number
  visibleAtStart?: boolean
  visibleAtEnd?: boolean
}
/** Older-history pages (cursor reads) relative to the transcript's visibility. */
function hiddenHistory(requests: MarkedRequest[]) {
  const older = requests.filter(
    (r) =>
      /\/conversations\?/.test(r.path) &&
      !!new URLSearchParams(r.path.split("?")[1] ?? "").get("cursor") &&
      r.visibleAtStart !== undefined
  )
  const startedHidden = older.filter((r) => r.visibleAtStart === false)
  const landedHidden = older.filter(
    (r) => r.end !== undefined && !r.aborted && r.visibleAtEnd === false
  )
  return {
    olderPages: older.length,
    startedHidden: startedHidden.length,
    startedHiddenBytes: startedHidden.reduce(
      (n, r) => n + (r.bodyBytes ?? 0),
      0
    ),
    landedHidden: landedHidden.length,
    landedHiddenBytes: landedHidden.reduce((n, r) => n + (r.bodyBytes ?? 0), 0),
    aborted: older.filter((r) => r.aborted).length,
  }
}

function installProbe() {
  const keyRoles = new Map<number, boolean>()
  const probe: Probe = {
    tasks: [],
    keys: [],
    frames: [],
    events: [],
    countedEvents: [],
    frameHandle: 0,
  }
  const frame = (at: number) => {
    probe.frames.push(at)
    probe.frameHandle = requestAnimationFrame(frame)
  }
  probe.frameHandle = requestAnimationFrame(frame)
  for (const name of ["keydown", "click"])
    document.addEventListener(
      name,
      (event) => {
        if (event.isTrusted) {
          const delayProbe =
            event instanceof KeyboardEvent && event.key.length !== 1
          probe.countedEvents.push({
            name,
            start: event.timeStamp,
            delayProbe,
          })
          if (name === "keydown") keyRoles.set(event.timeStamp, delayProbe)
        }
      },
      { capture: true }
    )
  window.__lsProbe = probe
  new PerformanceObserver((list) => {
    for (const e of list.getEntries())
      probe.tasks.push([e.startTime, e.duration])
  }).observe({ type: "longtask", buffered: true })
  new PerformanceObserver((list) => {
    for (const e of list.getEntries() as PerformanceEventTiming[]) {
      if (e.name === "keydown")
        probe.keys.push({
          start: e.startTime,
          delay: e.processingStart - e.startTime,
          duration: e.duration,
        })
      if (e.name === "keydown" || e.name === "click")
        probe.events.push({
          name: e.name,
          start: e.startTime,
          delay: e.processingStart - e.startTime,
          duration: e.duration,
          delayProbe: e.name === "click" ? false : keyRoles.get(e.startTime),
        })
    }
  }).observe({
    type: "event",
    durationThreshold: 16,
    buffered: true,
  } as PerformanceObserverInit)
}

/** Diagnostic only: time the native persister serialization without walking
 * or copying its memory bodies. Never installed in acceptance runs. */
type PersistDirectoryAgent = {
  id: string
  name: string
  kind: string
  metadata?: { inference?: { endpointId?: string } }
}
type PersistProbeQuery = {
  queryKey: unknown[]
  state: { data?: { pages?: { agents?: PersistDirectoryAgent[] }[] } }
}

function installPersistProbe() {
  window.__lsPersistWrites = []
  JSON.stringify = new Proxy(JSON.stringify, {
    apply(target, thisArg, args) {
      const start = performance.now()
      const result = Reflect.apply(target, thisArg, args) as string | undefined
      const durationMs = performance.now() - start
      const value = args[0]
      if (
        result !== undefined &&
        value &&
        typeof value === "object" &&
        Object.hasOwn(value, "clientState") &&
        Array.isArray(value.clientState?.queries)
      ) {
        const queries = value.clientState.queries as PersistProbeQuery[]
        const roots: Record<string, number> = {}
        for (const query of queries)
          if (Array.isArray(query.queryKey)) {
            const root = String(query.queryKey[0])
            roots[root] = (roots[root] ?? 0) + 1
          }
        window.__lsPersistWrites!.push({
          start,
          durationMs,
          directories: queries
            .filter(
              (query) =>
                query.queryKey?.[0] === "sessions" &&
                query.queryKey?.[3] === "agent-directory"
            )
            .map((query) => ({
              key: query.queryKey,
              agents: (query.state.data?.pages ?? [])
                .flatMap((page) => page.agents ?? [])
                .map((agent) => ({
                  id: agent.id,
                  name: agent.name,
                  kind: agent.kind,
                  endpointId: agent.metadata?.inference?.endpointId,
                })),
            })),
          chars: result.length,
          queryCount: queries.length,
          roots,
        })
      }
      return result
    },
  })
}

interface Phase {
  name: string
  cpuThrottleRate?: number
  longestTask: number
  blockingMs: number
  maxKeyWait: number
  typed: number
  landed: number
  /** Keys went into a composer; false: Pause keys on a surface without one. */
  composer: boolean
  wallMs: number
  /** What the action did, e.g. "row clicked" or "40 turns rendered". */
  note?: string
  /** The action could not do its job, so this run measured nothing useful. */
  moot?: boolean
  topSelf?: string[]
  sampledHeapPeakBytes?: number
  heapAtEndBytes?: number
  heapSampleCount?: number
  /** Renderer CPU task time / wall time. Not host-wide CPU. */
  taskTimeMs?: number
  rendererCpuPercentOneCore?: number
  sampledBrowserRssMaxBytes?: number
  sampledTabRendererRssMaxBytes?: number
  tabRendererHwmBytes?: number
  perProcessRssPeaks?: { pid: number; rssBytes: number }[]
  peakRssProcesses?: {
    pid: number
    parent: number
    rssBytes: number
    type?: string
  }[]
  longTaskCount?: number
  actionMs?: number
  requests?: import("../../src/simulator/simulatorLatency").SimulatorRequestRecord[]
  allRequests?: import("../../src/simulator/simulatorLatency").SimulatorRequestRecord[]
  keySamples?: Probe["keys"]
  actionKeyCount?: number
  bootstrapScriptBytes?: number
  rendererCrashCount?: number
  crashControlPassed?: boolean
  networkResources?: {
    url: string
    type: string
    start: number
    encodedBytes?: number
    contentEncoding?: string
  }[]
  interactionSamples?: Probe["events"]
  countedEvents?: Probe["countedEvents"]
}

class FailedPhase extends Error {
  constructor(
    error: unknown,
    readonly phase: Phase
  ) {
    super(String(error), { cause: error })
  }
}

function rendererHighWaterBytes(): number | undefined {
  if (process.platform !== "linux" || !tabRendererPIDs.size) return undefined
  return [...tabRendererPIDs].reduce((sum, pid) => {
    const status = readFileSync(`/proc/${pid}/status`, "utf8")
    const value = status.match(/^VmHWM:\s+(\d+) kB$/m)
    if (!value)
      throw new Error(`Renderer ${pid} RSS high-water mark unavailable`)
    return sum + Number(value[1]) * 1024
  }, 0)
}

/** Wall-clock now in the page's performance timeline, read from Node. */
async function pageNow(page: Page): Promise<number> {
  // evaluate waits for the main thread; that delay is itself the evidence,
  // so the phase start is taken before the action, never after.
  return page.evaluate(() => performance.now())
}

/**
 * Keys pressed in a phase. On a surface with a composer, "a" is typed into it
 * and `landed` counts what arrived. A surface without one (a Router session,
 * scrolled history) still gets real key events: Pause, which types nothing
 * and triggers no app shortcut, so Event Timing still measures each key's
 * wait. `composer: false` marks those, where "keys kept" does not apply.
 */
async function typeFor(
  page: Page,
  ms: number
): Promise<{ typed: number; landed: number; composer: boolean }> {
  const box = page.locator(COMPOSER).first()
  let typed = 0
  const composer = await box
    .click({ timeout: Math.max(1000, ms) })
    .then(() => true)
    .catch(() => false)
  const before = composer
    ? (await readComposerValue(box).catch(() => "")).length
    : 0
  const until = Date.now() + ms
  while (Date.now() < until) {
    const pressed = await page.keyboard
      .press(composer ? "a" : "Pause")
      .then(() => true)
      .catch(() => false)
    if (pressed) typed++
    await page.waitForTimeout(80)
  }
  await page.waitForTimeout(300)
  // Pause types nothing, so no key landed anywhere: keys kept does not apply.
  if (!composer) return { typed, landed: 0, composer }
  const after = (await readComposerValue(box).catch(() => "")).length
  await box.fill("").catch(() => {})
  return { typed, landed: Math.max(0, after - before), composer }
}

function summarizeProfile(profile: {
  nodes: {
    id: number
    callFrame: { functionName: string; url: string; lineNumber: number }
  }[]
  samples: number[]
  timeDeltas: number[]
}): string[] {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]))
  const self = new Map<string, number>()
  profile.samples.forEach((id, i) => {
    const frame = byId.get(id)?.callFrame
    if (!frame) return
    const file = frame.url.split("/").pop()?.split("?")[0] || "(native)"
    const key = `${frame.functionName || "(anon)"} ${file}:${frame.lineNumber + 1}`
    self.set(key, (self.get(key) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000)
  })
  return [...self]
    .filter(([k]) => !/^\((idle|program|garbage collector)\)/.test(k))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([k, v]) => `${Math.round(v)}ms ${k}`)
}

async function phase(
  page: Page,
  cdp: CDPSession,
  name: string,
  run: number,
  action: () => Promise<{ note: string; moot?: boolean } | void>,
  /** The action navigates: count from the new document's time origin. */
  fromNavigation = false,
  noInput = false,
  cpuThrottleRate = CPU
): Promise<Phase> {
  console.log(`PHASE ${run} ${name} start`)
  if (PROFILE_DIR) {
    await cdp.send("Profiler.enable")
    await cdp.send("Profiler.start")
  }
  // performance.now() restarts with each document, so a phase that
  // navigates measures from the new document's origin (0), not from a time
  // read in the page it left.
  let start = await pageNow(page)
  const wall = Date.now()
  const metricsBefore = await cdp.send("Performance.getMetrics")
  const idle = name === "idle-10s" || name === "idle-native-10s"
  const cpuBefore = idle ? rendererCpuSample() : undefined
  const heaps: number[] = []
  const rss: number[] = []
  let peakRssProcesses: typeof lastRssProcesses = []
  let peakRss = 0
  const perProcessRssPeaks = new Map<number, number>()
  let actionMs = 0
  let actionKeyCount = 0
  let sampling = true
  let samplerError: unknown
  const sampler = (async () => {
    while (sampling && !idle) {
      const sampleRss = browserRssBytes()
      rss.push(sampleRss)
      for (const p of lastRssProcesses)
        perProcessRssPeaks.set(
          p.pid,
          Math.max(perProcessRssPeaks.get(p.pid) ?? 0, p.rssBytes)
        )
      if (sampleRss > peakRss) {
        peakRss = sampleRss
        peakRssProcesses = lastRssProcesses
      }
      // A navigation can destroy the old execution context. Keep missing
      // samples visible via the count rather than turning them into zeroes.
      const usage = await cdp
        .send("Runtime.getHeapUsage")
        .catch(() => undefined)
      if (usage) heaps.push(usage.usedSize)
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  })().catch((error) => {
    samplerError = error
    console.error("RSS/heap sampler failed", String(error))
  })
  let outcome: { note: string; moot?: boolean } | undefined
  let input: Awaited<ReturnType<typeof typeFor>>
  let end: number
  let topSelf: string[] | undefined
  const incomplete = (error: unknown) =>
    new FailedPhase(error, {
      name,
      longestTask: NaN,
      blockingMs: NaN,
      maxKeyWait: NaN,
      typed: 0,
      landed: 0,
      composer: false,
      wallMs: Date.now() - wall,
      note: `INCOMPLETE: ${String(error)}`,
      moot: true,
      sampledHeapPeakBytes: heaps.length ? Math.max(...heaps) : NaN,
      heapSampleCount: heaps.length,
      sampledBrowserRssMaxBytes: rss.length ? Math.max(...rss) : undefined,
      perProcessRssPeaks: [...perProcessRssPeaks].map(([pid, rssBytes]) => ({
        pid,
        rssBytes,
      })),
      peakRssProcesses,
      actionKeyCount,
    })
  try {
    // Keep real hardware-timestamped input arriving WHILE the action blocks.
    // Pause is a non-modifier with no app shortcut or text effect; it cannot redirect a scroll or
    // click's focus. Then type normally into the settled surface as before.
    let actionDone = false
    const actionPromise = action().finally(() => {
      actionDone = true
    })
    const inputDuringAction = (async () => {
      while (!actionDone && !noInput) {
        await page.keyboard
          .press("Pause")
          .then(() => {
            actionKeyCount++
          })
          .catch(() => {})
        await page.waitForTimeout(80).catch(() => {
          actionDone = true
        })
      }
    })()
    try {
      outcome = (await actionPromise) || undefined
    } finally {
      actionDone = true
      await inputDuringAction.catch(() => {})
    }
    if (fromNavigation) start = 0
    actionMs = (await pageNow(page)) - start
    input = noInput
      ? { typed: 0, landed: 0, composer: false }
      : await typeFor(page, PHASE_MS)
    end = await pageNow(page)
  } catch (error) {
    sampling = false
    await sampler
    throw incomplete(error)
  } finally {
    sampling = false
    await sampler
    if (PROFILE_DIR) {
      await (async () => {
        const { profile } = await cdp.send("Profiler.stop")
        mkdirSync(PROFILE_DIR, { recursive: true })
        writeFileSync(
          join(PROFILE_DIR, `${SCENARIO}-${run}-${name}.cpuprofile`),
          JSON.stringify(profile)
        )
        topSelf = summarizeProfile(profile as never)
      })().catch((error) =>
        console.error("CPU diagnostic capture failed", String(error))
      )
    }
  }
  if (samplerError) throw incomplete(samplerError)
  const { typed, landed, composer } = input
  const cpuAfter = idle ? rendererCpuSample() : undefined
  const metricsAfter = await cdp.send("Performance.getMetrics")
  const value = (metrics: typeof metricsAfter, name: string) =>
    metrics.metrics.find((m) => m.name === name)?.value ?? NaN
  const probe = (await page.evaluate(() => window.__lsProbe))!
  const requests = await page.evaluate(
    ({ start, end }) =>
      (window.__dittoSimRequests ?? []).filter(
        (r) => r.start >= start && r.start < end
      ),
    { start, end }
  )
  const tasks = probe.tasks.filter(([s, d]) => s + d > start && s < end)
  const keys = probe.keys.filter((k) => k.start >= start && k.start < end)
  const { processInfo } = await browserCDP.send("SystemInfo.getProcessInfo")
  const processTypes = new Map(processInfo.map((p) => [p.id, p.type]))
  return {
    name,
    cpuThrottleRate,
    rendererCpuPercentOneCore:
      cpuBefore && cpuAfter
        ? (100 * ((cpuAfter.ticks - cpuBefore.ticks) / cpuBefore.hz)) /
          ((cpuAfter.at - cpuBefore.at) / 1000)
        : undefined,
    perProcessRssPeaks: [...perProcessRssPeaks].map(([pid, rssBytes]) => ({
      pid,
      rssBytes,
    })),
    peakRssProcesses: peakRssProcesses.map((p) => ({
      ...p,
      type: processTypes.get(p.pid),
    })),
    actionMs,
    actionKeyCount,
    keySamples: keys,
    interactionSamples: probe.events.filter(
      (e) => e.start >= start && e.start < end
    ),
    countedEvents: probe.countedEvents.filter(
      (e) => e.start >= start && e.start < end
    ),
    sampledBrowserRssMaxBytes: rss.length
      ? Math.max(...rss)
      : browserRssBytes(),
    requests,
    longTaskCount: tasks.length,
    sampledHeapPeakBytes: heaps.length ? Math.max(...heaps) : NaN,
    heapAtEndBytes: value(metricsAfter, "JSHeapUsedSize"),
    heapSampleCount: heaps.length,
    taskTimeMs:
      (value(metricsAfter, "TaskDuration") -
        value(metricsBefore, "TaskDuration")) *
      1000,
    longestTask: Math.max(0, ...tasks.map(([, d]) => d)),
    blockingMs: tasks.reduce((sum, [, d]) => sum + Math.max(0, d - 50), 0),
    // No typing means no key wait was measured, not a zero wait.
    maxKeyWait: typed > 0 ? Math.max(16, ...keys.map((k) => k.delay)) : NaN,
    typed,
    landed,
    composer,
    wallMs: Date.now() - wall,
    note: outcome?.note,
    moot: outcome?.moot,
    topSelf,
  }
}

const openThread = (page: Page, id: string) =>
  page.evaluate(
    (threadId) =>
      (
        window as unknown as {
          __dittoSimulator: { openThread: (id: string) => void }
        }
      ).__dittoSimulator.openThread(threadId),
    id
  )

/** Query data can lead Solid's rendered rows. Observe after paint before
 * the next user gesture, so a wheel cannot target the previous page's range. */
async function afterPaint(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          const channel = new MessageChannel()
          channel.port1.onmessage = () => {
            channel.port1.close()
            channel.port2.close()
            resolve()
          }
          channel.port2.postMessage(null)
        })
      })
  )
}

async function closeLauncher(page: Page) {
  if (
    await page
      .locator(".launcher__label:visible")
      .first()
      .isVisible()
      .catch(() => false)
  ) {
    // Selection may close the menu between the visibility read and this
    // action. Escape is idempotent; clicking its toggle can reopen it.
    await page.keyboard.press("Escape")
    await page
      .locator(".launcher__label:visible")
      .first()
      .waitFor({ state: "hidden", timeout: 10000 })
  }
}

async function readTrace(cdp: CDPSession): Promise<string> {
  const completed = new Promise<{ stream?: string }>((resolve) =>
    cdp.once("Tracing.tracingComplete", resolve)
  )
  await cdp.send("Tracing.end")
  const { stream } = await completed
  if (!stream) throw new Error("Trace stream missing")
  let text = ""
  while (true) {
    const part = await cdp.send("IO.read", { handle: stream })
    text += part.base64Encoded
      ? Buffer.from(part.data, "base64").toString()
      : part.data
    if (part.eof) break
  }
  await cdp.send("IO.close", { handle: stream })
  return text
}
async function identifyTabRenderers(page: Page) {
  await browserCDP.send("Tracing.start", {
    categories: "devtools.timeline",
    transferMode: "ReturnAsStream",
  })
  for (const frame of page.frames())
    await frame.evaluate(() => console.timeStamp("DITTO2802-RENDERER"))
  const trace = JSON.parse(await readTrace(browserCDP)) as {
    traceEvents: Array<{
      name: string
      pid: number
      args?: { data?: { message?: string } }
    }>
  }
  const pids = new Set(
    trace.traceEvents
      .filter(
        (e) =>
          e.name === "TimeStamp" &&
          e.args?.data?.message === "DITTO2802-RENDERER"
      )
      .map((e) => e.pid)
  )
  const { processInfo } = await browserCDP.send("SystemInfo.getProcessInfo")
  if (
    !pids.size ||
    [...pids].some(
      (pid) => !processInfo.some((p) => p.id === pid && p.type === "renderer")
    )
  )
    throw new Error("Tab renderer PID control failed")
  return pids
}

async function scrollTrials(page: Page, selector: string, direction: number) {
  const nominal = page.locator(`${selector}:visible`).first()
  await nominal.waitFor({ state: "visible", timeout: 30_000 })
  const scrollId = `ls-scroll-${selector.replace(/[^a-z]/gi, "")}`
  await nominal.evaluate((element, id) => {
    let node: Element | null = element
    while (
      node &&
      (node.scrollHeight - node.clientHeight < 50 ||
        !/(auto|scroll)/.test(getComputedStyle(node).overflowY))
    )
      node = node.parentElement
    const target = node ?? document.scrollingElement
    if (!target || target.scrollHeight - target.clientHeight < 50)
      throw new Error("Surface has no scrollable range")
    target.setAttribute("data-ls-scroll-probe", id)
  }, scrollId)
  const feed = page.locator(`[data-ls-scroll-probe="${scrollId}"]`)
  const trials = []
  for (let trial = 0; trial < 3; trial++) {
    await feed.hover({ position: { x: 4, y: 4 } })
    const start = await pageNow(page)
    const before = await feed.evaluate((e) => ({
      top: e.scrollTop,
      height: e.clientHeight,
      range: e.scrollHeight - e.clientHeight,
    }))
    const positions: number[] = []
    for (let i = 0; i < 50; i++) {
      await page.mouse.wheel(0, direction * (i % 20 < 10 ? 180 : -180))
      positions.push(await feed.evaluate((e) => e.scrollTop))
      await page.waitForTimeout(100)
    }
    const end = await pageNow(page)
    const frames = await page.evaluate(
      ({ start, end }) =>
        window.__lsProbe!.frames.filter((at) => at >= start && at <= end),
      { start, end }
    )
    const gaps = frames.slice(1).map((at, i) => at - frames[i])
    gaps.sort((a, b) => a - b)
    const moved =
      Math.max(before.top, ...positions) - Math.min(before.top, ...positions)
    trials.push({
      before,
      moved,
      frames: frames.length,
      wallMs: end - start,
      fps: (frames.length * 1000) / (end - start),
      p95FrameMs: gaps[Math.ceil(gaps.length * 0.95) - 1] ?? null,
      maxFrameMs: gaps.at(-1) ?? null,
    })
  }
  return trials
}

class IncompleteRun extends Error {
  constructor(
    message: string,
    readonly phases: Phase[]
  ) {
    super(message)
  }
}

async function oneRun(
  browser: Awaited<ReturnType<typeof chromium.launch>>,
  run: number
) {
  tabRendererPIDs = new Set()
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  })
  await context.addInitScript(installProbe)
  await context.addInitScript(installHistoryVisibilityProbe)
  if (PROFILE_DIR || CAPTURE_DIR)
    await context.addInitScript(installPersistProbe)
  let watchdogExpired = false
  const watchdog = setTimeout(
    () => {
      watchdogExpired = true
      console.error(`RUN #${run}: 20-minute watchdog closing its context`)
      void context.close().catch(() => {})
    },
    20 * 60 * 1000
  )
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  let rendererCrashCount = 0
  page.on("crash", () => {
    rendererCrashCount++
  })
  let bootstrapEnd = Infinity
  const resources = new Map<
    string,
    {
      url: string
      type: string
      start: number
      encodedBytes?: number
      contentEncoding?: string
    }
  >()
  cdp.on("Network.requestWillBeSent", (event) => {
    resources.set(event.requestId, {
      url: event.request.url,
      type: event.type ?? "Other",
      start: Date.now(),
    })
  })
  cdp.on("Network.responseReceived", (event) => {
    const resource = resources.get(event.requestId)
    if (resource)
      resource.contentEncoding = String(
        event.response.headers["content-encoding"] ??
          event.response.headers["Content-Encoding"] ??
          "none"
      )
  })
  cdp.on("Network.loadingFinished", (event) => {
    const resource = resources.get(event.requestId)
    if (resource) resource.encodedBytes = event.encodedDataLength
  })
  await cdp.send("Performance.enable")
  if (CPU > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU })
  await cdp.send("Network.enable")
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: NETWORK === "slow3g" ? 400 : 0,
    downloadThroughput: NETWORK === "slow3g" ? 50_000 : -1,
    uploadThroughput: NETWORK === "slow3g" ? 50_000 : -1,
    connectionType: NETWORK === "slow3g" ? "cellular3g" : "none",
  })
  // API mocks are in-process. This blocks all real off-origin network, so a
  // missing mock cannot quietly reach an API, auth service or telemetry host.
  const externalRequests: string[] = []
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url())
    if (
      ["http:", "https:"].includes(url.protocol) &&
      url.origin !== new URL(BASE).origin
    ) {
      externalRequests.push(url.origin + url.pathname)
      await route.abort("blockedbyclient")
    } else await route.continue()
  })
  if (CAPTURE_DIR) {
    await cdp.send("HeapProfiler.enable")
    await cdp.send("HeapProfiler.startTrackingHeapObjects", {
      trackAllocations: true,
    })
    await cdp.send("Tracing.start", {
      categories:
        "devtools.timeline,v8,disabled-by-default-v8.cpu_profiler,disabled-by-default-v8.gc",
      transferMode: "ReturnAsStream",
    })
  }
  const query = new URLSearchParams({
    simLatency: LATENCY,
    scenario: SCENARIO,
    graph: SPEC.alias,
    simWire:
      SCENARIO === "large-space-20k" || SCENARIO === "large-space-50k"
        ? "1"
        : "0",
    simBytesPerSecond: NETWORK === "slow3g" ? "50000" : "0",
  })
  const phases: Phase[] = []
  const annotateRss = () => {
    for (const p of phases) {
      if (p.perProcessRssPeaks?.length && tabRendererPIDs.size) {
        const rows = p.perProcessRssPeaks.filter((row) =>
          tabRendererPIDs.has(row.pid)
        )
        if (rows.length)
          p.sampledTabRendererRssMaxBytes = rows.reduce(
            (n, row) => n + row.rssBytes,
            0
          )
      }
    }
  }
  try {
    phases.push(
      await phase(
        page,
        cdp,
        "home",
        run,
        async () => {
          await page.goto(`${BASE}/?${query}`, { waitUntil: "commit" })
          await page
            .locator(COMPOSER)
            .first()
            .waitFor({ state: "visible", timeout: 180_000 })
          const box = page.locator(COMPOSER).first()
          await box.fill("cold probe")
          if ((await readComposerValue(box)) !== "cold probe")
            throw new Error("Cold composer did not accept text")
          await box.fill("")
          await page
            .getByRole("button", { name: /^Tools/ })
            .first()
            .click()
          await page
            .locator(".launcher__label:visible")
            .first()
            .waitFor({ state: "visible" })
          await closeLauncher(page)
          bootstrapEnd = Date.now()
        },
        true
      )
    )
    tabRendererPIDs = CAPTURE_DIR ? new Set() : await identifyTabRenderers(page)
    const controlStart = await page.evaluate(() => {
      const start = performance.now()
      document.addEventListener(
        "keydown",
        () => {
          const until = performance.now() + 100
          while (performance.now() < until) {
            /* deliberate instrumentation control */
          }
        },
        { once: true, capture: true }
      )
      return start
    })
    await page.keyboard.press("Pause")
    await page.waitForTimeout(350)
    const controlSeen = await page.evaluate((start) => {
      const p = window.__lsProbe!
      return (
        p.tasks.some(([at, duration]) => at >= start && duration >= 80) &&
        p.keys.some((key) => key.start >= start && key.duration >= 80) &&
        p.events.some(
          (event) => event.start >= start && event.delayProbe === true
        )
      )
    }, controlStart)
    if (!controlSeen)
      throw new Error("Long-task/Event Timing positive control failed")
    await page.waitForFunction(
      () =>
        !!(window as unknown as { __dittoSimulator?: unknown })
          .__dittoSimulator,
      undefined,
      { timeout: 60_000 }
    )
    phases.push(
      await phase(page, cdp, "chat", run, () => openThread(page, smallChat))
    )
    phases.push(
      await phase(page, cdp, "endpoint", run, () =>
        openThread(page, endpointAgent)
      )
    )
    phases.push(
      await phase(page, cdp, "session", run, () =>
        openThread(page, sessionThread)
      )
    )
    phases.push(
      await phase(page, cdp, "scroll", run, async () => {
        const feed = page.locator(".messages-scroll-view").first()
        const loaded = () =>
          page.evaluate(
            (session) =>
              window
                .__dittoSimulator!.queryStates()
                .find(
                  (query) =>
                    query.queryKey[0] === "conversations" &&
                    query.queryKey[3] === session
                )?.itemCount ?? 0,
            sessionThread
          )
        await page.waitForFunction(
          (session) =>
            (window
              .__dittoSimulator!.queryStates()
              .find(
                (query) =>
                  query.queryKey[0] === "conversations" &&
                  query.queryKey[3] === session
              )?.itemCount ?? 0) >= 5,
          sessionThread,
          { timeout: HISTORY_TIMEOUT_MS }
        )
        await afterPaint(page)
        for (let i = 0; i < 8; i++) {
          const before = await loaded()
          const deadline = Date.now() + HISTORY_TIMEOUT_MS
          // Newly rendered rows can grow after query data arrives. Continue a
          // real scroll gesture until the next page lands, as a reader would.
          while ((await loaded()) <= before) {
            if (Date.now() >= deadline)
              throw new Error(
                `History pagination stalled after ${before} cached pairs`
              )
            await feed.hover({ timeout: 5000, position: { x: 4, y: 4 } })
            await page.mouse.wheel(0, -5_000_000)
            await page.waitForTimeout(200)
          }
          await afterPaint(page)
        }
        const count = await loaded()
        const turns = await page.locator("[data-turn-key]").count()
        return {
          note: `${count} cached pairs; ${turns} turns rendered`,
          moot: count < 45 || turns === 0,
        }
      })
    )
    phases.push(
      await phase(page, cdp, "pane", run, async () => {
        // Code is in the Tools launcher (DITTO-4076).
        await page.locator(".launcher__trigger:visible").first().click()
        await page
          .locator(".launcher__cell:visible")
          .filter({ hasText: /^\s*Code\s*$/ })
          .click()
        const toggle = page.locator(
          ".code-routers-section .studio-section-toggle:visible"
        )
        if ((await toggle.getAttribute("aria-expanded")) === "false")
          await toggle.click()
        const row = page
          .locator(".code-router-toggle:visible")
          .filter({ hasText: SPEC.endpoints[busiest].slug })
          .first()
        const clicked = await row
          .click({ timeout: 10_000 })
          .then(() => true)
          .catch(() => false)
        if (!clicked && OUT)
          writeFileSync(`${OUT}.pane-failure.html`, await page.content())
        const menuItems = clicked
          ? []
          : await page
              .getByRole("menuitem")
              .allTextContents()
              .catch(() => [])
        await page.waitForTimeout(800)
        return clicked
          ? { note: "row clicked" }
          : {
              note: `ROW NOT FOUND: inconclusive; menu=${JSON.stringify(menuItems)}`,
              moot: true,
            }
      })
    )
    if (SCENARIO === "large-space-20k" || SCENARIO === "large-space-50k") {
      phases.push(
        await phase(
          page,
          cdp,
          "scroll-frames",
          run,
          async () => {
            const scrollResults: Record<
              string,
              Awaited<ReturnType<typeof scrollTrials>>
            > = {}
            const scrollErrors: Record<string, string> = {}
            const collectScroll = async (
              surface: string,
              action: () => Promise<Awaited<ReturnType<typeof scrollTrials>>>
            ) => {
              try {
                scrollResults[surface] = await action()
              } catch (error) {
                scrollResults[surface] = []
                scrollErrors[surface] = String(error)
              }
            }
            // Missing surfaces remain inconclusive; retain independent metrics.
            await collectScroll("sidebar", () =>
              scrollTrials(page, ".studio-sidebar-scroll", 1)
            )
            await openThread(page, sessionThread)
            await page
              .locator("[data-turn-key]")
              .first()
              .waitFor({ timeout: 180_000 })
            await collectScroll("chat", () =>
              scrollTrials(page, ".messages-scroll-view", -1)
            )
            await page.evaluate(() =>
              window.__dittoSimulator!.openMemoriesSurface()
            )
            await page
              .getByRole("button", { name: "Back to memories", exact: true })
              .click({ timeout: 30_000 })
            // The list has an explicit Load more control; hydrate 45 rows before
            // measuring, rather than reporting 60fps for an immobile first page.
            for (let load = 0; load < 2; load++) {
              const before = await page
                .locator(".memory-subject-row:visible")
                .count()
              await page
                .getByRole("button", { name: "Load more", exact: true })
                .click({ timeout: 30_000 })
              await page.waitForFunction(
                (count) =>
                  [...document.querySelectorAll(".memory-subject-row")].filter(
                    (e) => e.getBoundingClientRect().height > 0
                  ).length > count,
                before,
                { timeout: 60_000 }
              )
            }
            await collectScroll("memory", () =>
              scrollTrials(page, ".memory-directory-scroll", 1)
            )
            return {
              note: JSON.stringify({ ...scrollResults, errors: scrollErrors }),
              moot: Object.values(scrollResults).some(
                (trials) =>
                  trials.length !== 3 ||
                  trials.some((t) => t.moved < 50 || t.frames < 2)
              ),
            }
          },
          false,
          true
        )
      )
      await page.evaluate(() => {
        window.__dittoSimulator!.selectDittosGraph("omniaura/ditto")
        window.__dittoSimulator!.openMainThread()
      })
      await page
        .locator(COMPOSER)
        .first()
        .waitFor({ state: "visible", timeout: 180_000 })
      await cdp.send("HeapProfiler.collectGarbage")
      const retainedBefore = (await cdp.send("Runtime.getHeapUsage")).usedSize
      for (let switchIndex = 0; switchIndex < 10; switchIndex++) {
        phases.push(
          await phase(page, cdp, `switch-${switchIndex + 1}`, run, async () => {
            await page.evaluate(() =>
              window.__dittoSimulator!.selectDittosGraph("main")
            )
            await page
              .getByRole("button", { name: /^Memory: (Personal Space|Main)/ })
              .waitFor({ state: "visible", timeout: 30_000 })
            await page.evaluate(() =>
              window.__dittoSimulator!.selectDittosGraph("omniaura/ditto")
            )
            await page
              .getByRole("button", { name: /^Memory: ditto/ })
              .waitFor({ state: "visible", timeout: 30_000 })
            const box = page.locator(COMPOSER).first()
            await box.fill("switch probe")
            if ((await readComposerValue(box)) !== "switch probe")
              throw new Error("Composer did not accept input after switching")
            await box.fill("")
            await page
              .getByRole("button", { name: /^Tools/ })
              .first()
              .click()
            await closeLauncher(page)
            return {
              note: "Main → ditto; composer accepted text and launcher opened",
            }
          })
        )
      }
      // Fixed quieting period; the idle window must begin after active fetches
      // finish, rather than measuring an in-flight history response as idle.
      await page.waitForFunction(
        () =>
          window
            .__dittoSimulator!.queryStates()
            .every((query) => query.fetchStatus !== "fetching"),
        undefined,
        { timeout: 240_000 }
      )
      await page.waitForTimeout(5_000)
      await cdp.send("HeapProfiler.collectGarbage")
      const retainedAfter = (await cdp.send("Runtime.getHeapUsage")).usedSize
      await page.evaluate(() =>
        cancelAnimationFrame(window.__lsProbe!.frameHandle)
      )
      phases.push(
        await phase(
          page,
          cdp,
          "idle-10s",
          run,
          async () => {
            await page.waitForTimeout(10_000)
            return {
              note: JSON.stringify({
                retainedBefore,
                retainedAfter,
                retainedGrowthBytes: retainedAfter - retainedBefore,
              }),
            }
          },
          false,
          true
        )
      )
      if (CPU > 1) {
        // POSIX CDP throttling busy-spins inside the renderer. Preserve the
        // emulated total above, then measure app idle CPU without that spin.
        // This is a companion window, not a subtraction or an app speedup.
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 })
        await page.waitForTimeout(5000)
        phases.push(
          await phase(
            page,
            cdp,
            "idle-native-10s",
            run,
            async () => {
              await page.waitForTimeout(10000)
            },
            false,
            true,
            1
          )
        )
      }
    }
    annotateRss()
    const last = phases.at(-1)
    if (last) {
      // Kernel lifetime high-water marks cover spikes while CDP is blocked.
      // Summing frame-process peaks is conservative if peaks did not coincide.
      try {
        last.tabRendererHwmBytes = rendererHighWaterBytes()
      } catch (memoryError) {
        console.error("Run RSS high-water unavailable", String(memoryError))
      }
    }
    if (last) {
      last.allRequests = await page.evaluate(
        () => window.__dittoSimRequests ?? []
      )
      last.networkResources = [...resources.values()]
      const bootstrapScripts = last.networkResources.filter(
        (r) => r.type === "Script" && r.start <= bootstrapEnd
      )
      if (
        bootstrapScripts.length &&
        bootstrapScripts.every((r) => r.encodedBytes !== undefined)
      )
        last.bootstrapScriptBytes = bootstrapScripts.reduce(
          (n, r) => n + r.encodedBytes!,
          0
        )
      last.rendererCrashCount = rendererCrashCount
      last.crashControlPassed = crashControlPassed
    }
    return phases
  } catch (error) {
    if (error instanceof FailedPhase) phases.push(error.phase)
    annotateRss()
    try {
      const last = phases.at(-1)
      if (last) last.tabRendererHwmBytes = rendererHighWaterBytes()
    } catch (memoryError) {
      console.error(
        "Failed-run RSS high-water unavailable",
        String(memoryError)
      )
    }
    const failureState = await page
      .evaluate(() => ({
        queries: window.__dittoSimulator?.queryStates(),
        requests: window.__dittoSimRequests,
        scroll: [
          ...document.querySelectorAll<HTMLElement>(".messages-scroll-view"),
        ].map((element) => ({
          top: element.scrollTop,
          height: element.clientHeight,
          range: element.scrollHeight - element.clientHeight,
          turns: element.querySelectorAll("[data-turn-key]").length,
        })),
      }))
      .catch(() => undefined)
    const last = phases.at(-1)
    if (last) {
      last.rendererCrashCount = rendererCrashCount
      last.crashControlPassed = crashControlPassed
      last.allRequests = failureState?.requests
    }
    if (OUT) {
      writeFileSync(
        `${OUT}.failed-${run}.json`,
        JSON.stringify(
          {
            scenario: SCENARIO,
            run,
            phases,
            rendererCrashCount,
            failureState,
            watchdogExpired,
            error: String(error),
          },
          null,
          2
        )
      )
      await page
        .content()
        .then((html) => writeFileSync(`${OUT}.failed-${run}.html`, html))
        .catch(() => {})
      await page
        .screenshot({ path: `${OUT}.failed-${run}.png` })
        .catch(() => {})
    }
    throw new IncompleteRun(
      watchdogExpired
        ? `20-minute watchdog expired: ${String(error)}`
        : String(error),
      phases
    )
  } finally {
    clearTimeout(watchdog)
    if (PROFILE_DIR || CAPTURE_DIR) {
      await (async () => {
        const directory = PROFILE_DIR ?? CAPTURE_DIR!
        mkdirSync(directory, { recursive: true })
        const writes = await page.evaluate(() => window.__lsPersistWrites ?? [])
        writeFileSync(
          join(directory, `${SCENARIO}-${run}.persist.json`),
          JSON.stringify(writes, null, 2)
        )
      })().catch((error) =>
        console.error("Persist diagnostics unavailable", String(error))
      )
    }
    if (CAPTURE_DIR) {
      await (async () => {
        // Diagnostics are separate from acceptance: tracking and snapshotting alter
        // allocation/CPU behavior. Never compare these timings with a normal run.
        const snapshot: string[] = []
        const onChunk = ({ chunk }: { chunk: string }) => snapshot.push(chunk)
        cdp.on("HeapProfiler.addHeapSnapshotChunk", onChunk)
        await cdp.send("HeapProfiler.stopTrackingHeapObjects", {
          reportProgress: false,
        })
        cdp.off("HeapProfiler.addHeapSnapshotChunk", onChunk)
        writeFileSync(
          join(CAPTURE_DIR, `${SCENARIO}-${run}.heaptimeline`),
          snapshot.join("")
        )
        const chunks: string[] = []
        cdp.on(
          "HeapProfiler.addHeapSnapshotChunk",
          ({ chunk }: { chunk: string }) => chunks.push(chunk)
        )
        await cdp.send("HeapProfiler.takeHeapSnapshot", {
          reportProgress: false,
        })
        writeFileSync(
          join(CAPTURE_DIR, `${SCENARIO}-${run}.heapsnapshot`),
          chunks.join("")
        )
        const completed = new Promise<{ stream?: string }>((resolve) =>
          cdp.once("Tracing.tracingComplete", resolve)
        )
        await cdp.send("Tracing.end")
        const { stream } = await completed
        if (!stream) throw new Error("Trace did not return a stream")
        let trace = ""
        while (true) {
          const data = await cdp.send("IO.read", { handle: stream })
          trace += data.base64Encoded
            ? Buffer.from(data.data, "base64").toString()
            : data.data
          if (data.eof) break
        }
        await cdp.send("IO.close", { handle: stream })
        writeFileSync(join(CAPTURE_DIR, `${SCENARIO}-${run}.trace.json`), trace)
        const requests = await page.evaluate(
          () => window.__dittoSimRequests ?? []
        )
        writeFileSync(
          join(CAPTURE_DIR, `${SCENARIO}-${run}.requests.json`),
          JSON.stringify({ externalRequests, requests }, null, 2)
        )
      })().catch((error) => {
        writeFileSync(
          join(CAPTURE_DIR!, `${SCENARIO}-${run}.capture-error.txt`),
          String(error)
        )
        console.error("Diagnostic capture failed", String(error))
      })
    }

    await context.close()
  }
}

const fmt = (v: number) => (Number.isFinite(v) ? String(Math.round(v)) : "—")
const median = (xs: number[]) => {
  const v = [...xs].sort((a, b) => a - b)
  if (!v.length) return NaN
  const m = Math.floor(v.length / 2)
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2
}

const hash = (url: URL) =>
  createHash("sha256").update(readFileSync(url)).digest("hex")
let sourceSHA = process.env.BENCHMARK_SHA
if (!sourceSHA) {
  try {
    sourceSHA = execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim()
  } catch {
    sourceSHA = "unknown"
  }
}
const measurementRevision = {
  sourceSHA,
  harnessSHA256: hash(new URL(import.meta.url)),
  evaluatorSHA256: hash(new URL("./large-space-budgets.ts", import.meta.url)),
}

console.log("Launching dedicated browser")
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
  args: DEBUG_CDP
    ? ["--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1"]
    : [],
})
const browserCDP = await browser.newBrowserCDPSession()
const { processInfo } = await browserCDP.send("SystemInfo.getProcessInfo")
browserPID = processInfo.find((process) => process.type === "browser")?.id ?? 0
if (!browserPID) throw new Error("Browser process PID unavailable for RSS")
const browserVersion = browser.version()
console.log(`Browser ready: ${browserVersion}; pid=${browserPID}`)
const independentRss =
  DEBUG_CDP && OUT
    ? setInterval(() => {
        try {
          browserRssBytes()
          appendFileSync(
            `${OUT}.rss.jsonl`,
            JSON.stringify({ at: Date.now(), processes: lastRssProcesses }) +
              "\n"
          )
        } catch (error) {
          console.error("Independent RSS sampling failed", String(error))
        }
      }, 1000)
    : undefined
const crashTestPage = await browser.newPage()
const crashTestCDP = await crashTestPage.context().newCDPSession(crashTestPage)
let crashControlPassed = false
const crashSeen = new Promise<void>((resolve) =>
  crashTestPage.once("crash", () => {
    crashControlPassed = true
    resolve()
  })
)
await Promise.race([crashTestCDP.send("Page.crash").catch(() => {}), crashSeen])
await Promise.race([
  crashSeen,
  new Promise((resolve) => setTimeout(resolve, 5000)),
])
await crashTestPage.close().catch(() => {})
if (!crashControlPassed) {
  await browser.close()
  throw new Error("Isolated renderer crash positive control failed")
}
const all: { run: number; phases: Phase[]; error?: string }[] = []
try {
  for (let run = 1; run <= RUNS; run++) {
    let phases: Phase[]
    try {
      phases = await oneRun(browser, run)
      all.push({ run, phases })
    } catch (error) {
      phases = error instanceof IncompleteRun ? error.phases : []
      all.push({ run, phases, error: String(error) })
      console.error(`RUN #${run} INCOMPLETE: ${String(error)}`)
    }
    for (const p of phases) {
      console.log(
        `#${run} ${p.name.padEnd(8)} longestTask=${fmt(p.longestTask)} blockingMs=${fmt(p.blockingMs)} maxKeyWait=${p.typed > 0 ? fmt(p.maxKeyWait) : "not-measured"} keys=${p.composer ? `${p.landed}/${p.typed}` : `Pause×${p.typed}`} wall=${p.wallMs}${p.note ? ` (${p.note})` : ""}${p.moot ? " INCONCLUSIVE" : ""}`
      )
      for (const line of p.topSelf ?? []) console.log(`      ${line}`)
    }
  }
} catch (error) {
  if (OUT)
    writeFileSync(
      OUT,
      JSON.stringify(
        { status: "INCOMPLETE", completedRuns: all, error: String(error) },
        null,
        2
      )
    )
  throw error
} finally {
  if (independentRss) clearInterval(independentRss)
  await browser.close()
}

console.log(
  `\nconfig: scenario=${SCENARIO} graph=${SPEC.alias} cpu=${CPU}x network=${NETWORK} diagnostics=${!!CAPTURE_DIR} simLatency=${LATENCY} runs=${RUNS} phase=${PHASE_MS}ms bound=${MAX_TASK}ms`
)
console.log(
  "| phase | longest task | blocking time | longest key wait | keys kept | runs over bound |"
)
console.log("|---|---|---|---|---|---|")
/** Keys kept, over the runs that typed into a composer. */
const keysKept = (ps: Phase[]) => {
  const typed = ps.filter((p) => p.composer && p.typed > 0)
  if (typed.length)
    return `${typed.filter((p) => p.landed >= p.typed).length}/${typed.length}`
  return ps.some((p) => p.typed > 0) ? "n/a (no composer)" : "not measured"
}
let failed = 0
let inconclusive = 0
const inputNotMeasured: string[] = []
for (const name of new Set(all.flatMap((r) => r.phases.map((p) => p.name)))) {
  const ps = all.flatMap((r) => r.phases.filter((p) => p.name === name))
  inconclusive += all.length - ps.length
  const measured = ps.filter((p) => !p.moot)
  const moot = ps.length - measured.length
  const typedRuns = measured.filter((p) => p.typed > 0)
  const over = gated(name)
    ? measured.filter(
        (p) =>
          p.longestTask > MAX_TASK || (p.typed > 0 && p.maxKeyWait > MAX_TASK)
      ).length
    : 0
  failed += over
  if (gated(name)) {
    inconclusive += moot
    // A run that pressed no key measured no input: the phase's input
    // latency is unknown, which is inconclusive, not a pass.
    if (typedRuns.length < measured.length || measured.length === 0)
      inputNotMeasured.push(name)
  }
  const keyWait = typedRuns.length
    ? fmt(median(typedRuns.map((p) => p.maxKeyWait)))
    : "not measured"
  const gate = !gated(name)
    ? "not gated"
    : `${over}/${measured.length}${moot ? `, ${moot} INCONCLUSIVE` : ""}`
  console.log(
    `| ${name} | ${fmt(median(measured.map((p) => p.longestTask)))} | ${fmt(median(measured.map((p) => p.blockingMs)))} | ${keyWait} | ${keysKept(measured)} | ${gate} |`
  )
}
console.log("(ms, medians across measured runs)")
for (const r of all) {
  const requests = r.phases.at(-1)?.allRequests as MarkedRequest[] | undefined
  console.log(
    `HIDDEN-HISTORY #${r.run}: ${requests ? JSON.stringify(hiddenHistory(requests)) : "not measured (run captured no request log)"}`
  )
}
if (OUT) {
  writeFileSync(OUT, JSON.stringify(all, null, 2))
}
const budgetResults =
  SCENARIO === "large-space-20k" || SCENARIO === "large-space-50k"
    ? all.map((r) => ({ run: r.run, ...evaluateLargeSpaceBudgets(r.phases) }))
    : []
if (OUT && budgetResults.length)
  writeFileSync(`${OUT}.budgets.json`, JSON.stringify(budgetResults, null, 2))
for (const result of budgetResults)
  console.log(`BUDGET #${result.run}: ${JSON.stringify(result)}`)
failed += budgetResults.reduce((n, r) => n + r.failures.length, 0)
if (inputNotMeasured.length)
  console.log(
    `input latency NOT MEASURED (inconclusive) in: ${inputNotMeasured.join(", ")}`
  )
// A measured run over the bound fails; otherwise anything not measured
// (a moot run, a phase with no key pressed) is inconclusive, never a pass.
// A calibrated protocol and complete instruments are both required.
const extendedBudget =
  SCENARIO === "large-space-20k" || SCENARIO === "large-space-50k"
const budgetIncomplete =
  budgetResults.some((result) => result.missing.length > 0) ||
  all.some((run) => run.error) ||
  (extendedBudget &&
    (RUNS !== 3 ||
      PHASE_MS !== 6000 ||
      HISTORY_TIMEOUT_MS !== 240000 ||
      !isLargeSpaceAcceptanceProfile(CPU, NETWORK, Number(LATENCY))))
const diagnostic = !!(CAPTURE_DIR || PROFILE_DIR || DEBUG_CDP)
let result = budgetIncomplete || diagnostic ? "INCONCLUSIVE" : "PASS"
let exitCode = budgetIncomplete || diagnostic ? 2 : 0
if (failed > 0) {
  result = "FAIL"
  exitCode = 1
} else if (inconclusive > 0 || inputNotMeasured.length > 0) {
  result = "INCONCLUSIVE"
  exitCode = 2
}
if (budgetIncomplete)
  console.log(
    "Acceptance incomplete: inspect per-run budget missing fields and runtime errors; baseline requires exactly 3 attempts."
  )
if (OUT) {
  writeFileSync(
    `${OUT}.config.json`,
    JSON.stringify(
      {
        ...measurementRevision,
        browserVersion,
        runtime: {
          bun: Bun.version,
          nodeCompatibilityVersion: process.version,
          nodeExecutableVersion: execFileSync("node", ["--version"], {
            encoding: "utf8",
          }).trim(),
        },
        hardware: {
          platform: process.platform,
          arch: process.arch,
          cpu: cpus()[0]?.model,
          cores: cpus().length,
          totalMemoryBytes: totalmem(),
        },
        scenario: SCENARIO,
        graph: SPEC.alias,
        cpu: CPU,
        network: NETWORK,
        simulatorLatency: Number(LATENCY),
        runs: RUNS,
        phaseMs: PHASE_MS,
        diagnostic,
        debugCDP: DEBUG_CDP,
        acceptance: result,
        acceptanceEligible: !diagnostic && !budgetIncomplete,
      },
      null,
      2
    )
  )
}
console.log(
  `RESULT: ${result} (over bound: ${failed}; moot runs: ${inconclusive}; input not measured: ${inputNotMeasured.length ? inputNotMeasured.join(", ") : "none"}). Simulator evidence only, not production or device acceptance.`
)
process.exit(exitCode)
