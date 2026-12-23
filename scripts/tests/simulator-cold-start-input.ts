#!/usr/bin/env bun
/**
 * Is the composer alive while the chat lists land? (DITTO-2237)
 *
 * SIMULATOR_URL=http://127.0.0.1:4173 bun scripts/tests/simulator-cold-start-input.ts
 *   INPUT_PATHS=signin,signed-in   signin: start signed out (?simSignedOut=1) and
 *                                  sign in through the Login form, the first
 *                                  load after sign-in; signed-in: a cold load
 *                                  of an already signed-in tab
 *   INPUT_VIEWPORTS=desktop,mobile
 *   INPUT_RUNS=3                   fresh browser context per run
 *   INPUT_SCENARIO=large-account   300 agents and 2,000 chats (heavy-account:
 *                                  510 agents, 662 chats, 54 Telegram chats)
 *   INPUT_START_PATH=/chat         start path (default "/", Home)
 *   INPUT_CPU=4                    CDP CPU throttle
 *   SIM_LATENCY=563                ms per mocked API round trip (slow-4G RTT)
 *   INPUT_TYPE_MS=4000             how long to type after the composer paints
 *   INPUT_MAX_DELAY_MS=200         failure bound (INP "good" is 200 ms)
 *   INPUT_OUT=path.json            raw records
 *
 * The report was "the composer is shown but dead after sign-in": visible,
 * yet typing and clicks do nothing. So the probe types into the composer
 * from the first frame it is painted, one key every 80 ms for INPUT_TYPE_MS
 * (the lists land within that window on every run measured). Times come from the Event Timing
 * API (the key's hardware timestamp), not from a listener of our own, which
 * would start only after the main thread got round to the key. It records:
 *   - composerPainted: first painted frame with the composer textarea (on
 *     the signin path, measured from the sign-in submit)
 *   - maxInputDelay: the longest time a key waited before its handler ran
 *   - maxKeyToPaint: the longest keydown → next paint (Event Timing duration)
 *   - longestTask: the longest main-thread task after the composer painted
 *   - blockingMs: total blocking time after the composer painted (the sum of
 *     each long task's time beyond 50 ms), the time it could not respond
 *   - deadMs: total time keys spent waiting for the main thread
 *   - landed/typed: keys that reached the textarea
 * A run FAILS when any key waited longer than INPUT_MAX_DELAY_MS, any task
 * after the composer painted ran longer than that, or a key was lost.
 *
 * The simulator answers the API in-process, so the time the mock spends
 * building 2,000 chats lands on the main thread too; that work does not
 * exist in production. Read before/after differences, not absolute numbers,
 * and build with SIMULATOR_SOLID_BUILD=production (no dev diagnostics).
 */
import { type BrowserContext, chromium, type Page } from "playwright"
import { readComposerValue } from "./composerLocator"
import { writeFileSync } from "node:fs"

const BASE = process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173"
const list = (raw: string) =>
  raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
const PATHS = list(process.env.INPUT_PATHS ?? "signin,signed-in")
const VIEWPORTS = list(process.env.INPUT_VIEWPORTS ?? "desktop,mobile")
const RUNS = Number(process.env.INPUT_RUNS ?? "3")
const SCENARIO = process.env.INPUT_SCENARIO ?? "large-account"
// "/" opens on Home (the default surface); "/chat" opens the chat surface.
const START_PATH = process.env.INPUT_START_PATH ?? "/"
const CPU = Number(process.env.INPUT_CPU ?? "4")
const LATENCY = process.env.SIM_LATENCY ?? "563"
const MAX_DELAY = Number(process.env.INPUT_MAX_DELAY_MS ?? "200")
const OUT = process.env.INPUT_OUT
const SIZES: Record<string, { width: number; height: number }> = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
}
// The chat composer, or Home's own input when the app opens on Home (the
// default surface since DITTO-2332).
const COMPOSER =
  "[data-testid='chat-composer-textarea'], textarea#home-chat-input"
const KEY_GAP_MS = 80
const TYPE_MS = Number(process.env.INPUT_TYPE_MS ?? "4000")
const MAX_KEYS = 120

interface InputProbe {
  composerPainted?: number
  listsAnswered?: number
  tasks: [number, number][]
  keys: { start: number; delay: number; duration: number }[]
}

declare global {
  interface Window {
    __inputProbe?: InputProbe
  }
}

/** Runs in the page before any app code. */
function installInputProbe() {
  const probe: InputProbe = { tasks: [], keys: [] }
  window.__inputProbe = probe
  new PerformanceObserver((entries) => {
    for (const e of entries.getEntries())
      probe.tasks.push([e.startTime, e.duration])
  }).observe({ type: "longtask", buffered: true })
  new PerformanceObserver((entries) => {
    for (const e of entries.getEntries() as PerformanceEventTiming[]) {
      if (e.name !== "keydown") continue
      probe.keys.push({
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
  // After-paint sampler (rAF → MessageChannel): a frame counted here is one
  // the user could have seen.
  const channel = new MessageChannel()
  channel.port1.onmessage = () => {
    if (probe.composerPainted === undefined) {
      const el = document.querySelector(
        "[data-testid='chat-composer-textarea'], textarea#home-chat-input"
      )
      const box = el?.getBoundingClientRect()
      if (box && box.width > 2 && box.height > 2)
        probe.composerPainted = performance.now()
    }
    if (probe.listsAnswered === undefined) {
      const log = window.__dittoSimRequests ?? []
      // The lists themselves, not their /counts, /unread or per-item calls.
      const done = (match: RegExp) =>
        log.find((r) => match.test(r.path) && r.end !== undefined)?.end
      const agents = done(/\/api\/v5\/chat-agents(\?|$)/)
      const chats = done(/\/chat-sidebar(\?|$)/)
      if (agents !== undefined && chats !== undefined)
        probe.listsAnswered = Math.max(agents, chats)
    }
  }
  const loop = () => {
    channel.port2.postMessage(0)
    requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
}

async function throttle(context: BrowserContext, page: Page) {
  if (CPU <= 1) return
  const cdp = await context.newCDPSession(page)
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU })
}

interface RunResult {
  path: string
  viewport: string
  run: number
  submittedAt?: number
  composerPainted?: number
  listsAnswered?: number
  maxInputDelay: number
  maxKeyToPaint: number
  longestTask: number
  blockingMs: number
  deadMs: number
  typed: number
  landed: number
  pass: boolean
  reasons: string[]
}

async function oneRun(
  browser: Awaited<ReturnType<typeof chromium.launch>>,
  path: string,
  viewport: string,
  run: number
): Promise<RunResult> {
  const context = await browser.newContext({ viewport: SIZES[viewport] })
  await context.addInitScript(installInputProbe)
  const page = await context.newPage()
  await throttle(context, page)
  const query = new URLSearchParams({ simLatency: LATENCY })
  if (SCENARIO) query.set("scenario", SCENARIO)
  if (path === "signin") query.set("simSignedOut", "1")
  await page.goto(`${BASE}${START_PATH}?${query}`, { waitUntil: "commit" })

  let submittedAt: number | undefined
  if (path === "signin") {
    const email = page.locator('input[type="email"]').first()
    await email.waitFor({ timeout: 180_000 })
    await email.fill("qa@example.test")
    await page.locator('input[type="password"]').first().fill("sim-password")
    submittedAt = await page.evaluate(() => performance.now())
    // Do not wait for the click's own task: the probe has to be typing the
    // moment the composer paints.
    void page
      .locator('button[type="submit"]')
      .first()
      .click({ noWaitAfter: true })
      .catch(() => {})
  }

  await page.waitForFunction(
    () => window.__inputProbe?.composerPainted !== undefined,
    undefined,
    { timeout: 180_000, polling: 16 }
  )
  const textarea = page.locator(COMPOSER).first()
  await textarea.click({ timeout: 30_000 })
  // Type for a fixed window by the wall clock. No page round trip between
  // keys: a page.evaluate waits for the main thread itself, which would line
  // every key up after the long task instead of during it.
  let typed = 0
  const until = Date.now() + TYPE_MS
  for (; typed < MAX_KEYS && Date.now() < until; typed++) {
    await page.keyboard.press("a")
    await page.waitForTimeout(KEY_GAP_MS)
  }
  await page.waitForTimeout(500)
  const landed = (await readComposerValue(textarea)).length
  const probe = (await page.evaluate(() => window.__inputProbe))!
  await context.close()

  const painted = probe.composerPainted ?? Infinity
  const maxInputDelay = Math.max(0, ...probe.keys.map((k) => k.delay))
  const maxKeyToPaint = Math.max(0, ...probe.keys.map((k) => k.duration))
  const after = probe.tasks.filter(([start, dur]) => start + dur > painted)
  const longestTask = Math.max(
    0,
    ...after.map(([start, dur]) => start + dur - Math.max(start, painted))
  )
  const blockingMs = after.reduce((sum, [start, dur]) => {
    const visible = start + dur - Math.max(start, painted)
    return sum + Math.max(0, visible - 50)
  }, 0)
  const deadMs = probe.keys.reduce((sum, k) => sum + k.delay, 0)
  const reasons: string[] = []
  if (maxInputDelay > MAX_DELAY)
    reasons.push(`a key waited ${Math.round(maxInputDelay)} ms`)
  if (longestTask > MAX_DELAY)
    reasons.push(
      `a ${Math.round(longestTask)} ms task ran after the composer painted`
    )
  if (landed < typed) reasons.push(`${typed - landed} of ${typed} keys lost`)
  return {
    path,
    viewport,
    run,
    submittedAt,
    composerPainted: probe.composerPainted,
    listsAnswered: probe.listsAnswered,
    maxInputDelay,
    maxKeyToPaint,
    longestTask,
    blockingMs,
    deadMs,
    typed,
    landed,
    pass: reasons.length === 0,
    reasons,
  }
}

const fmt = (v: number | undefined) =>
  v === undefined || !Number.isFinite(v) ? "—" : `${Math.round(v)}`
const median = (xs: (number | undefined)[]) => {
  const v = xs
    .filter((x): x is number => x !== undefined && Number.isFinite(x))
    .sort((a, b) => a - b)
  if (v.length === 0) return undefined
  const mid = Math.floor(v.length / 2)
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2
}

const browser = await chromium.launch()
const results: RunResult[] = []
try {
  for (const path of PATHS)
    for (const viewport of VIEWPORTS)
      for (let run = 1; run <= RUNS; run++) {
        const r = await oneRun(browser, path, viewport, run)
        results.push(r)
        const since = (v?: number) =>
          v === undefined || r.submittedAt === undefined
            ? fmt(v)
            : `${fmt(v)}(+${fmt(v - r.submittedAt)})`
        console.log(
          `${path} ${viewport} #${run} ${r.pass ? "PASS" : "FAIL"} composerPainted=${since(r.composerPainted)} listsAnswered=${since(r.listsAnswered)} maxInputDelay=${fmt(r.maxInputDelay)} maxKeyToPaint=${fmt(r.maxKeyToPaint)} longestTask=${fmt(r.longestTask)} blockingMs=${fmt(r.blockingMs)} deadMs=${fmt(r.deadMs)} keys=${r.landed}/${r.typed}${r.reasons.length ? ` :: ${r.reasons.join("; ")}` : ""}`
        )
      }
} finally {
  await browser.close()
}

console.log(
  `\nconfig: path=${START_PATH} scenario=${SCENARIO || "default"} cpu=${CPU}x simLatency=${LATENCY} runs=${RUNS} bound=${MAX_DELAY}ms`
)
console.log(
  "| path | viewport | composer painted | lists answered | max key wait | max key→paint | longest task after composer | blocking time after composer | keys waiting (sum) | keys kept | pass |"
)
console.log("|---|---|---|---|---|---|---|---|---|---|---|")
for (const path of PATHS)
  for (const viewport of VIEWPORTS) {
    const rs = results.filter((r) => r.path === path && r.viewport === viewport)
    const rel = (r: RunResult, v?: number) =>
      v === undefined ? undefined : v - (r.submittedAt ?? 0)
    console.log(
      `| ${path} | ${viewport} | ${fmt(median(rs.map((r) => rel(r, r.composerPainted))))} | ${fmt(median(rs.map((r) => rel(r, r.listsAnswered))))} | ${fmt(median(rs.map((r) => r.maxInputDelay)))} | ${fmt(median(rs.map((r) => r.maxKeyToPaint)))} | ${fmt(median(rs.map((r) => r.longestTask)))} | ${fmt(median(rs.map((r) => r.blockingMs)))} | ${fmt(median(rs.map((r) => r.deadMs)))} | ${rs.filter((r) => r.landed >= r.typed).length}/${rs.length} | ${rs.filter((r) => r.pass).length}/${rs.length} |`
    )
  }
if (OUT) writeFileSync(OUT, JSON.stringify(results, null, 2))
const failed = results.filter((r) => !r.pass).length
console.log(
  `\nruns=${results.length} failed=${failed} (times: ms from submit on the signin path, from navigation otherwise; medians)`
)
process.exit(failed > 0 ? 1 : 0)
