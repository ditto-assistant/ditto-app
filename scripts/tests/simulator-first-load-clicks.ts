#!/usr/bin/env bun
/**
 * Do clicks register while a heavy account's first load lands? (DITTO-2553)
 *
 * SIMULATOR_URL=http://127.0.0.1:4173 bun scripts/tests/simulator-first-load-clicks.ts
 *   CLICK_SCENARIO=connector-heavy-account   436 connector + 30 own agents, 783 chats
 *   CLICK_PATH=/chat       start path
 *   CLICK_RUNS=3           fresh browser context per run
 *   CLICK_CPU=4            CDP CPU throttle
 *   SIM_LATENCY=300        ms per mocked API round trip
 *   CLICK_MS=6000          how long to keep clicking after the pane paints
 *   CLICK_OUT=path.json    raw records
 *
 * The report: "the app loads first panels but no clicks register until the
 * data is loaded". So from the first frame the agent pane is painted the
 * probe clicks, every CLICK_GAP_MS, alternately on Ditto's card and on the
 * first chat row in the pane, by coordinates fetched once (a page round trip per click
 * would wait for the main thread and line every click up after the long
 * task). Per click it records, from the Event Timing API (hardware
 * timestamp, so a click queued behind a long task counts its wait):
 *   - delay: how long the pointerdown/click waited before its handler ran
 *   - duration: input → next paint
 * Then, with the pane settled, it opens four chats from the pane's chat rows and times
 * each from the mouse event to the row taking aria-current and to the
 * chat's title showing in its header (both checked once per frame).
 * Finally it collects garbage and reads the retained JS heap and DOM size.
 *
 * Numbers only (exit 0); exit 1 when a run measured nothing (no click timed,
 * no agent row), so an empty run cannot read as a fast one.
 */
import { type BrowserContext, chromium, type Page } from "playwright"
import { writeFileSync } from "node:fs"

const BASE = process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173"
const SCENARIO = process.env.CLICK_SCENARIO ?? "connector-heavy-account"
const START_PATH = process.env.CLICK_PATH ?? "/chat"
const RUNS = Number(process.env.CLICK_RUNS ?? "3")
if (!Number.isInteger(RUNS) || RUNS < 1)
  throw new Error("CLICK_RUNS must be a positive integer")
const CPU = Number(process.env.CLICK_CPU ?? "4")
const LATENCY = process.env.SIM_LATENCY ?? "300"
const CLICK_MS = Number(process.env.CLICK_MS ?? "6000")
const CLICK_GAP_MS = 250
const OUT = process.env.CLICK_OUT
const PANE_CARD = ".bot-primary__card"
const AGENT_ROW = ".bot-row__open"
const CHAT_ROW = ".bot-thread__open"

interface ClickProbe {
  panePainted?: number
  tasks: [number, number][]
  events: { name: string; start: number; delay: number; duration: number }[]
}

declare global {
  interface Window {
    __clickProbe?: ClickProbe
  }
}

/** Runs in the page before any app code. */
function installClickProbe() {
  const probe: ClickProbe = { tasks: [], events: [] }
  window.__clickProbe = probe
  new PerformanceObserver((list) => {
    for (const e of list.getEntries())
      probe.tasks.push([e.startTime, e.duration])
  }).observe({ type: "longtask", buffered: true })
  new PerformanceObserver((list) => {
    for (const e of list.getEntries() as PerformanceEventTiming[]) {
      if (e.name !== "pointerdown" && e.name !== "click") continue
      probe.events.push({
        name: e.name,
        start: e.startTime,
        delay: e.processingStart - e.startTime,
        duration: e.duration,
      })
    }
  }).observe({
    type: "event",
    durationThreshold: 16,
    buffered: true,
  } as PerformanceObserverInit)
  const channel = new MessageChannel()
  channel.port1.onmessage = () => {
    if (probe.panePainted !== undefined) return
    const box = document
      .querySelector(".bot-primary__card")
      ?.getBoundingClientRect()
    if (box && box.width > 2 && box.height > 2)
      probe.panePainted = performance.now()
  }
  const loop = () => {
    channel.port2.postMessage(0)
    if (probe.panePainted === undefined) requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
}

async function cdpFor(context: BrowserContext, page: Page) {
  const cdp = await context.newCDPSession(page)
  if (CPU > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU })
  await cdp.send("Performance.enable")
  return cdp
}

interface Run {
  run: number
  panePainted?: number
  clicks: number
  maxClickDelay: number
  p95ClickDelay: number
  maxClickToPaint: number
  clickWaitSum: number
  longestTaskAfterPaint: number
  blockingAfterPaintMs: number
  longTasksAfterPaint: number
  openChatMs: number[]
  openChatPaintMs: number[]
  openChatTimeouts: number
  heapUsedMB: number
  domNodes: number
  agentRows: number
}

const pct = (xs: number[], p: number) => {
  const v = [...xs].sort((a, b) => a - b)
  return v.length ? v[Math.min(v.length - 1, Math.floor(p * v.length))] : 0
}

async function center(page: Page, selector: string, nth = 0) {
  const box = await page.locator(selector).nth(nth).boundingBox()
  return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null
}

async function oneRun(
  browser: Awaited<ReturnType<typeof chromium.launch>>,
  run: number
): Promise<Run> {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  })
  await context.addInitScript(installClickProbe)
  const page = await context.newPage()
  const cdp = await cdpFor(context, page)
  const query = new URLSearchParams({ simLatency: LATENCY })
  if (SCENARIO) query.set("scenario", SCENARIO)
  await page.goto(`${BASE}${START_PATH}?${query}`, { waitUntil: "commit" })
  await page.waitForFunction(
    () => window.__clickProbe?.panePainted !== undefined,
    undefined,
    { timeout: 180_000, polling: 16 }
  )
  const card = await center(page, PANE_CARD)
  if (!card) throw new Error("pane targets not found")
  // Click Ditto's card from the first painted frame; alternate onto the first
  // chat row once it exists, so the time the pane is painted but the chat
  // list is still pending is clicked too.
  const pending: { row: { x: number; y: number } | null } = { row: null }
  void page
    .locator(CHAT_ROW)
    .first()
    .waitFor({ timeout: 60_000 })
    .then(async () => {
      pending.row = await center(page, CHAT_ROW)
    })
    .catch(() => {})

  let sent = 0
  const until = Date.now() + CLICK_MS
  for (; Date.now() < until; sent++) {
    const at = pending.row && sent % 2 ? pending.row : card
    await page.mouse.click(at.x, at.y)
    await page.waitForTimeout(CLICK_GAP_MS)
  }
  // Settle: let the lists and the pane finish before timing chat opens.
  await page.waitForTimeout(4000)

  const openChatMs: number[] = []
  const openChatPaintMs: number[] = []
  // A chat open whose wait timed out is not a latency; such opens are
  // counted separately, once each.
  let openChatTimeouts = 0
  for (let i = 1; i <= 4; i++) {
    const target = await center(page, CHAT_ROW, i)
    if (!target) break
    const title = (await page.locator(CHAT_ROW).nth(i).textContent())?.trim()
    const t0 = Date.now()
    let timedOut = false
    await page.mouse.click(target.x, target.y)
    // The row takes aria-current and the chat's header shows its title;
    // checked once per frame, so the time is when the page could show it.
    await page
      .waitForFunction(
        ([sel, n]) =>
          document.querySelectorAll(sel)[n]?.getAttribute("aria-current") ===
          "page",
        [CHAT_ROW, i] as const,
        { polling: "raf", timeout: 30_000 }
      )
      .then(
        () => openChatMs.push(Date.now() - t0),
        () => {
          timedOut = true
        }
      )
    await page
      .waitForFunction(
        (want) =>
          !!want &&
          [...document.querySelectorAll("h1, [data-testid='chat-title']")].some(
            (e) => e.textContent?.trim() === want
          ),
        title,
        { polling: "raf", timeout: 30_000 }
      )
      .then(
        () => openChatPaintMs.push(Date.now() - t0),
        () => {
          timedOut = true
        }
      )
    if (timedOut) openChatTimeouts++
    await page.waitForTimeout(800)
  }

  await cdp.send("HeapProfiler.collectGarbage").catch(() => {})
  const metrics = (await cdp.send("Performance.getMetrics")).metrics
  const metric = (name: string) =>
    metrics.find((m) => m.name === name)?.value ?? 0
  const agentRows = await page.locator(AGENT_ROW).count()
  const probe = (await page.evaluate(() => window.__clickProbe))!
  await context.close()

  const painted = probe.panePainted ?? Infinity
  const clicks = probe.events.filter(
    (e) => e.start >= painted && e.start <= painted + CLICK_MS + 2000
  )
  const delays = clicks.map((e) => e.delay)
  const after = probe.tasks.filter(([s, d]) => s + d > painted)
  const visible = (s: number, d: number) => s + d - Math.max(s, painted)
  return {
    run,
    panePainted: probe.panePainted,
    clicks: sent,
    maxClickDelay: Math.max(0, ...delays),
    p95ClickDelay: pct(delays, 0.95),
    maxClickToPaint: Math.max(0, ...clicks.map((e) => e.duration)),
    clickWaitSum: clicks
      .filter((e) => e.name === "pointerdown")
      .reduce((a, e) => a + e.delay, 0),
    longestTaskAfterPaint: Math.max(0, ...after.map(([s, d]) => visible(s, d))),
    blockingAfterPaintMs: after.reduce(
      (a, [s, d]) => a + Math.max(0, visible(s, d) - 50),
      0
    ),
    longTasksAfterPaint: after.length,
    openChatMs,
    openChatPaintMs,
    openChatTimeouts,
    heapUsedMB: metric("JSHeapUsedSize") / 1024 / 1024,
    domNodes: metric("Nodes"),
    agentRows,
  }
}

const r0 = (v: number) => `${Math.round(v)}`
const median = (xs: number[]) => {
  const v = [...xs].sort((a, b) => a - b)
  if (!v.length) return NaN
  const m = Math.floor(v.length / 2)
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2
}

const browser = await chromium.launch()
const results: Run[] = []
try {
  for (let run = 1; run <= RUNS; run++) {
    const r = await oneRun(browser, run)
    results.push(r)
    console.log(
      `#${run} panePainted=${r0(r.panePainted ?? NaN)} clicks=${r.clicks} maxClickDelay=${r0(r.maxClickDelay)} p95ClickDelay=${r0(r.p95ClickDelay)} maxClickToPaint=${r0(r.maxClickToPaint)} clickWaitSum=${r0(r.clickWaitSum)} longestTask=${r0(r.longestTaskAfterPaint)} tbtAfterPaint=${r0(r.blockingAfterPaintMs)} longTasks=${r.longTasksAfterPaint} openChat=${r.openChatMs.join("/")} openChatPaint=${r.openChatPaintMs.join("/")} openChatTimeouts=${r.openChatTimeouts} heapMB=${r.heapUsedMB.toFixed(1)} nodes=${r.domNodes} rows=${r.agentRows}`
    )
  }
} finally {
  await browser.close()
}
const col = (f: (r: Run) => number) => r0(median(results.map(f)))
console.log(
  `\nconfig: scenario=${SCENARIO} path=${START_PATH} cpu=${CPU}x simLatency=${LATENCY} runs=${RUNS} clickMs=${CLICK_MS}`
)
console.log(
  `median: panePainted=${col((r) => r.panePainted ?? NaN)} maxClickDelay=${col((r) => r.maxClickDelay)} p95ClickDelay=${col((r) => r.p95ClickDelay)} maxClickToPaint=${col((r) => r.maxClickToPaint)} clickWaitSum=${col((r) => r.clickWaitSum)} longestTask=${col((r) => r.longestTaskAfterPaint)} tbtAfterPaint=${col((r) => r.blockingAfterPaintMs)} openChat=${col((r) => median(r.openChatMs))} openChatPaint=${col((r) => median(r.openChatPaintMs))} heapMB=${col((r) => r.heapUsedMB)} nodes=${col((r) => r.domNodes)}`
)
if (OUT) writeFileSync(OUT, JSON.stringify(results, null, 2))
const empty = results.filter(
  (r) => r.agentRows === 0 || (r.maxClickToPaint === 0 && r.maxClickDelay === 0)
)
process.exit(empty.length ? 1 : 0)
