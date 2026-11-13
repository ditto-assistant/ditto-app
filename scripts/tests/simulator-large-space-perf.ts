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
 * Surfaces without a composer (a Router session, scrolled history) get Shift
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
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { type CDPSession, chromium, type Page } from "playwright"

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
const CAPTURE_DIR = process.env.LS_CAPTURE_DIR
if (CAPTURE_DIR) mkdirSync(CAPTURE_DIR, { recursive: true })
const PHASE_MS = Number(process.env.LS_PHASE_MS ?? "6000")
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
const gated = (phase: string) => phase !== "home"
const PROFILE_DIR = process.env.LS_PROFILE_DIR
const OUT = process.env.LS_OUT
const COMPOSER =
  "textarea[data-testid='chat-composer-textarea'], textarea#home-chat-input"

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

interface Probe {
  tasks: [number, number][]
  keys: { start: number; delay: number; duration: number }[]
}
declare global {
  interface Window {
    __lsProbe?: Probe
  }
}

function installProbe() {
  const probe: Probe = { tasks: [], keys: [] }
  window.__lsProbe = probe
  new PerformanceObserver((list) => {
    for (const e of list.getEntries())
      probe.tasks.push([e.startTime, e.duration])
  }).observe({ type: "longtask", buffered: true })
  new PerformanceObserver((list) => {
    for (const e of list.getEntries() as PerformanceEventTiming[])
      if (e.name === "keydown")
        probe.keys.push({
          start: e.startTime,
          delay: e.processingStart - e.startTime,
          duration: e.duration,
        })
  }).observe({
    type: "event",
    durationThreshold: 16,
    buffered: true,
  } as PerformanceObserverInit)
}

interface Phase {
  name: string
  longestTask: number
  blockingMs: number
  maxKeyWait: number
  typed: number
  landed: number
  /** Keys went into a composer; false: Shift keys on a surface without one. */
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
 * scrolled history) still gets real key events: Shift, which types nothing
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
  const before = composer ? (await box.inputValue().catch(() => "")).length : 0
  const until = Date.now() + ms
  while (Date.now() < until) {
    const pressed = await page.keyboard
      .press(composer ? "a" : "Shift")
      .then(() => true)
      .catch(() => false)
    if (pressed) typed++
    await page.waitForTimeout(80)
  }
  await page.waitForTimeout(300)
  // Shift types nothing, so no key landed anywhere: keys kept does not apply.
  if (!composer) return { typed, landed: 0, composer }
  const after = (await box.inputValue().catch(() => "")).length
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
  fromNavigation = false
): Promise<Phase> {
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
  const heaps: number[] = []
  let sampling = true
  const sampler = (async () => {
    while (sampling) {
      // A navigation can destroy the old execution context. Keep missing
      // samples visible via the count rather than turning them into zeroes.
      const usage = await cdp
        .send("Runtime.getHeapUsage")
        .catch(() => undefined)
      if (usage) heaps.push(usage.usedSize)
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  })()
  let outcome: { note: string; moot?: boolean } | undefined
  let input: Awaited<ReturnType<typeof typeFor>>
  let end: number
  try {
    outcome = (await action()) || undefined
    if (fromNavigation) start = 0
    input = await typeFor(page, PHASE_MS)
    end = await pageNow(page)
  } finally {
    sampling = false
    await sampler
  }
  const { typed, landed, composer } = input
  const metricsAfter = await cdp.send("Performance.getMetrics")
  const value = (metrics: typeof metricsAfter, name: string) =>
    metrics.metrics.find((m) => m.name === name)?.value ?? NaN
  const probe = (await page.evaluate(() => window.__lsProbe))!
  let topSelf: string[] | undefined
  if (PROFILE_DIR) {
    const { profile } = await cdp.send("Profiler.stop")
    mkdirSync(PROFILE_DIR, { recursive: true })
    writeFileSync(
      join(PROFILE_DIR, `${SCENARIO}-${run}-${name}.cpuprofile`),
      JSON.stringify(profile)
    )
    topSelf = summarizeProfile(profile as never)
  }
  const tasks = probe.tasks.filter(([s, d]) => s + d > start && s < end)
  const keys = probe.keys.filter((k) => k.start >= start && k.start < end)
  return {
    name,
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
    maxKeyWait: typed > 0 ? Math.max(0, ...keys.map((k) => k.delay)) : NaN,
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

async function oneRun(
  browser: Awaited<ReturnType<typeof chromium.launch>>,
  run: number
) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  })
  await context.addInitScript(installProbe)
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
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
  })
  const phases: Phase[] = []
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
      },
      true
    )
  )
  await page.waitForFunction(
    () =>
      !!(window as unknown as { __dittoSimulator?: unknown }).__dittoSimulator,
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
      for (let i = 0; i < 8; i++) {
        await feed.hover({ timeout: 5_000 }).catch(() => {})
        await page.mouse.wheel(0, -5_000_000)
        await page.waitForTimeout(400)
      }
      const turns = await page.locator("[data-turn-key]").count()
      return { note: `${turns} turns rendered`, moot: turns === 0 }
    })
  )
  phases.push(
    await phase(page, cdp, "pane", run, async () => {
      const row = page
        .getByRole("button", {
          name: new RegExp(`inference:${SPEC.endpoints[busiest].slug}`),
        })
        .first()
      const clicked = await row
        .click({ timeout: 5_000 })
        .then(() => true)
        .catch(() => false)
      await page.waitForTimeout(800)
      await page.keyboard.press("Escape").catch(() => {})
      return clicked
        ? { note: "row clicked" }
        : { note: "ROW NOT FOUND: inconclusive", moot: true }
    })
  )
  if (CAPTURE_DIR) {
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
    await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false })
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
    const requests = await page.evaluate(() => window.__dittoSimRequests ?? [])
    writeFileSync(
      join(CAPTURE_DIR, `${SCENARIO}-${run}.requests.json`),
      JSON.stringify({ externalRequests, requests }, null, 2)
    )
  }
  await context.close()
  return phases
}

const fmt = (v: number) => (Number.isFinite(v) ? String(Math.round(v)) : "—")
const median = (xs: number[]) => {
  const v = [...xs].sort((a, b) => a - b)
  if (!v.length) return NaN
  const m = Math.floor(v.length / 2)
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2
}

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
})
const all: { run: number; phases: Phase[] }[] = []
try {
  for (let run = 1; run <= RUNS; run++) {
    const phases = await oneRun(browser, run)
    all.push({ run, phases })
    for (const p of phases) {
      console.log(
        `#${run} ${p.name.padEnd(8)} longestTask=${fmt(p.longestTask)} blockingMs=${fmt(p.blockingMs)} maxKeyWait=${p.typed > 0 ? fmt(p.maxKeyWait) : "not-measured"} keys=${p.composer ? `${p.landed}/${p.typed}` : `shift×${p.typed}`} wall=${p.wallMs}${p.note ? ` (${p.note})` : ""}${p.moot ? " INCONCLUSIVE" : ""}`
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
for (const name of all[0]?.phases.map((p) => p.name) ?? []) {
  const ps = all.map((r) => r.phases.find((p) => p.name === name)!)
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
if (OUT) {
  writeFileSync(OUT, JSON.stringify(all, null, 2))
  writeFileSync(
    `${OUT}.config.json`,
    JSON.stringify(
      {
        scenario: SCENARIO,
        graph: SPEC.alias,
        cpu: CPU,
        network: NETWORK,
        simulatorLatency: Number(LATENCY),
        runs: RUNS,
        phaseMs: PHASE_MS,
        diagnostic: !!CAPTURE_DIR,
        acceptance:
          "INCONCLUSIVE: extended DITTO-2802 budgets not yet instrumented",
      },
      null,
      2
    )
  )
}
if (inputNotMeasured.length)
  console.log(
    `input latency NOT MEASURED (inconclusive) in: ${inputNotMeasured.join(", ")}`
  )
// A measured run over the bound fails; otherwise anything not measured
// (a moot run, a phase with no key pressed) is inconclusive, never a pass.
// The old task/input gate is insufficient for the DITTO-2802 acceptance
// contract. Until RSS, scrolling, payload, parse and TTI checks are implemented,
// a bounded 20k/50k run is INCONCLUSIVE even if its measured phases pass.
const extendedBudgetPending =
  SCENARIO === "large-space-20k" || SCENARIO === "large-space-50k"
let result = extendedBudgetPending || CAPTURE_DIR ? "INCONCLUSIVE" : "PASS"
let exitCode = extendedBudgetPending || CAPTURE_DIR ? 2 : 0
if (failed > 0) {
  result = "FAIL"
  exitCode = 1
} else if (inconclusive > 0 || inputNotMeasured.length > 0) {
  result = "INCONCLUSIVE"
  exitCode = 2
}
if (extendedBudgetPending)
  console.log(
    "DITTO-2802 acceptance INCONCLUSIVE: RSS, FPS, TTI, payload/parse and idle CPU budgets not yet instrumented."
  )
console.log(
  `RESULT: ${result} (over bound: ${failed}; moot runs: ${inconclusive}; input not measured: ${inputNotMeasured.length ? inputNotMeasured.join(", ") : "none"}). Simulator evidence only, not production or device acceptance.`
)
process.exit(exitCode)
