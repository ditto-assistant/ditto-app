#!/usr/bin/env bun
/**
 * Agent pane at a heavy account's size: what loading it costs, and whether
 * Ditto (Main) stays findable.
 *
 * SIMULATOR_URL=http://127.0.0.1:4173 bun scripts/tests/simulator-agent-pane-scale.ts
 *   PANE_RUNS=3            runs (fresh browser context each)
 *   PANE_CPU=4             CDP CPU throttle (1 = off)
 *   PANE_SCENARIO=heavy-account   510 agents / 662 chats (DITTO-2237 shape)
 *   PANE_PATH=/chat        start path
 *   PANE_SETTLE_MS=2500    row count must hold this long to call the pane settled
 *   PANE_WINDOW_MS=30000   fixed window from navigation for windowed long tasks
 *   PANE_OUT=path.json     write every run's raw record here
 *
 * Every run starts from a NEW browser context. An init script records long
 * tasks (PerformanceObserver "longtask") and Event Timing entries for key
 * presses on the navigation clock. The probe then reports, per run:
 *   - firstAgentMs: first agent row painted in the pane
 *   - settledMs: agent row count unchanged for PANE_SETTLE_MS and no
 *     directory read in flight (the pane's data-directory-fetching mark) (the time is when the count last changed)
 *   - agentRows / paneNodes: agent rows and DOM elements in the pane at settle
 *   - directoryReads: agent-directory requests and the agentLimit each asked
 *   - longTasks / longTaskMs / tbtMs: long tasks from first paint of the
 *     pane to settle (TBT = sum of each task's time over 50 ms)
 *   - windowLongTasks / windowLongTaskMs / windowTbtMs: the same over the
 *     fixed PANE_WINDOW_MS from navigation, before the probe scrolls
 *   - keyMaxMs / keyP95Ms: Event Timing durations of keys typed into the
 *     composer while the pane was loading (hardware timestamp start)
 *   - scroll: the pane scrolled to its end in 12 steps, the longest frame
 *   - mainVisibleAtEnd: with the pane scrolled to its end, Ditto's card is
 *     still inside the pane's visible box
 *   - mainFirst: Ditto's card is the first agent entry in the pane
 *
 * It asserts nothing about speed (exit 0 with numbers); it exits 1 only when
 * the run measured nothing (no agent rows), so an empty run cannot read as a
 * fast one.
 */
import { chromium, type Page } from "playwright"
import { writeFileSync } from "node:fs"

const BASE = process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173"
const RUNS = Number(process.env.PANE_RUNS ?? "3")
if (!Number.isInteger(RUNS) || RUNS < 1)
  throw new Error("PANE_RUNS must be a positive integer")
const CPU = Number(process.env.PANE_CPU ?? "4")
const SCENARIO = process.env.PANE_SCENARIO ?? "heavy-account"
const START_PATH = process.env.PANE_PATH ?? "/chat"
const SETTLE_MS = Number(process.env.PANE_SETTLE_MS ?? "2500")
const OUT = process.env.PANE_OUT
// Long tasks are also totalled over this fixed window from navigation, so a
// build that settles early is not measured over a shorter window than one
// that keeps building rows for twenty seconds.
const WINDOW_MS = Number(process.env.PANE_WINDOW_MS ?? "30000")

type Run = {
  firstAgentMs: number | null
  settledMs: number | null
  agentRows: number
  paneNodes: number
  directoryReads: string[]
  longTasks: number
  longTaskMs: number
  tbtMs: number
  windowLongTasks: number
  windowLongTaskMs: number
  windowTbtMs: number
  keyCount: number
  keyMaxMs: number | null
  keyP95Ms: number | null
  scrollMaxFrameMs: number | null
  mainVisibleAtEnd: boolean
  mainFirst: boolean
}

const INIT = `
  window.__paneProbe = { longTasks: [], keys: [] };
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries())
        window.__paneProbe.longTasks.push({ start: e.startTime, dur: e.duration });
    }).observe({ type: "longtask", buffered: true });
  } catch {}
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries())
        if (e.name === "keydown" || e.name === "keypress" || e.name === "keyup")
          window.__paneProbe.keys.push({ name: e.name, start: e.startTime, dur: e.duration });
    }).observe({ type: "event", buffered: true, durationThreshold: 16 });
  } catch {}
`

const pane = ".studio-sidebar-scroll"
const agentRow = `${pane} .bot-list .bot-row__line`

async function sample(page: Page) {
  return page.evaluate(
    ({ pane, agentRow }) => {
      const root = document.querySelector(pane)
      const reqs =
        (
          window as unknown as {
            __dittoSimulator?: {
              sidebarRequests?: () => Array<{ path: string }>
            }
          }
        ).__dittoSimulator?.sidebarRequests?.() ?? []
      return {
        now: performance.now(),
        rows: document.querySelectorAll(agentRow).length,
        nodes: root ? root.querySelectorAll("*").length : 0,
        reads: reqs
          .map((r) => r.path)
          .filter((p) => /[?&]view=agents/.test(p))
          .map(
            (p) =>
              new URL(p, location.origin).searchParams.get("agentLimit") ?? "?"
          ),
      }
    },
    { pane, agentRow }
  )
}

async function runOnce(): Promise<Run> {
  const browser = await chromium.launch()
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  })
  await context.addInitScript(INIT)
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  if (CPU > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU })
  const sep = START_PATH.includes("?") ? "&" : "?"
  await page.goto(`${BASE}${START_PATH}${sep}scenario=${SCENARIO}`, {
    waitUntil: "commit",
    timeout: 120_000,
  })

  // Type into the composer as soon as it takes input, while the pane loads.
  const typing = (async () => {
    const box = page.locator("textarea").first()
    await box.waitFor({ state: "visible", timeout: 60_000 }).catch(() => {})
    await box.click().catch(() => {})
    for (let i = 0; i < 12; i++) {
      await page.keyboard.type("x")
      await page.waitForTimeout(120)
    }
  })()

  let firstAgentMs: number | null = null
  let lastRows = -1
  let lastChange = 0
  let s = await sample(page)
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline) {
    s = await sample(page)
    if (s.rows > 0 && firstAgentMs === null) firstAgentMs = s.now
    if (s.rows !== lastRows) {
      lastRows = s.rows
      lastChange = s.now
    }
    // The pane marks itself while a directory page is in flight.
    const busy = await page.evaluate(
      () => !!document.querySelector(".bot-sidebar[data-directory-fetching]")
    )
    if (s.rows > 0 && !busy && s.now - lastChange >= SETTLE_MS) break
    await page.waitForTimeout(100)
  }
  await typing
  const settledMs = s.rows > 0 ? lastChange : null
  // Sit out the rest of the fixed window before scrolling.
  const elapsed = await page.evaluate(() => performance.now())
  if (elapsed < WINDOW_MS) await page.waitForTimeout(WINDOW_MS - elapsed)

  const probe = await page.evaluate(
    () =>
      (
        window as unknown as {
          __paneProbe: {
            longTasks: Array<{ start: number; dur: number }>
            keys: Array<{ name: string; start: number; dur: number }>
          }
        }
      ).__paneProbe
  )
  const from = firstAgentMs ?? 0
  const to = settledMs ?? Number.POSITIVE_INFINITY
  const tasks = probe.longTasks.filter(
    (t) => t.start >= from - 1 && t.start <= to
  )
  const windowTasks = probe.longTasks.filter((t) => t.start <= WINDOW_MS)
  const keyDurs = probe.keys
    .filter((k) => k.name === "keydown")
    .map((k) => k.dur)
    .sort((a, b) => a - b)

  const mainFirst = await page.evaluate((pane) => {
    const root = document.querySelector(pane)
    const first = root?.querySelector(
      ".bot-primary__card, .bot-list .bot-row__open"
    )
    return !!first?.classList.contains("bot-primary__card")
  }, pane)

  // Scroll the pane to its end in steps; record the longest frame.
  const scrollMaxFrameMs = await page.evaluate(async (pane) => {
    const root = document.querySelector<HTMLElement>(pane)
    if (!root) return null
    let last = performance.now()
    let max = 0
    let raf = 0
    const tick = () => {
      const now = performance.now()
      max = Math.max(max, now - last)
      last = now
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    for (let i = 1; i <= 12; i++) {
      root.scrollTop = (root.scrollHeight * i) / 12
      await new Promise((r) => setTimeout(r, 80))
    }
    root.scrollTop = root.scrollHeight
    await new Promise((r) => setTimeout(r, 400))
    // Pages and rows that mount on scroll get a chance to land, then settle at the end.
    for (let i = 0; i < 20; i++) {
      root.scrollTop = root.scrollHeight
      await new Promise((r) => setTimeout(r, 150))
    }
    cancelAnimationFrame(raf)
    return Math.round(max)
  }, pane)

  const mainVisibleAtEnd = await page.evaluate((pane) => {
    const root = document.querySelector<HTMLElement>(pane)
    const card = root?.querySelector<HTMLElement>(".bot-primary__card")
    if (!root || !card) return false
    const a = root.getBoundingClientRect()
    const b = card.getBoundingClientRect()
    return b.height > 0 && b.top >= a.top - 1 && b.bottom <= a.bottom + 1
  }, pane)

  await browser.close()
  return {
    firstAgentMs: firstAgentMs === null ? null : Math.round(firstAgentMs),
    settledMs: settledMs === null ? null : Math.round(settledMs),
    agentRows: s.rows,
    paneNodes: s.nodes,
    directoryReads: s.reads,
    longTasks: tasks.length,
    longTaskMs: Math.round(tasks.reduce((n, t) => n + t.dur, 0)),
    tbtMs: Math.round(tasks.reduce((n, t) => n + Math.max(0, t.dur - 50), 0)),
    windowLongTasks: windowTasks.length,
    windowLongTaskMs: Math.round(windowTasks.reduce((n, t) => n + t.dur, 0)),
    windowTbtMs: Math.round(
      windowTasks.reduce((n, t) => n + Math.max(0, t.dur - 50), 0)
    ),
    keyCount: keyDurs.length,
    keyMaxMs: keyDurs.length ? Math.round(keyDurs[keyDurs.length - 1]) : null,
    keyP95Ms: keyDurs.length
      ? Math.round(
          keyDurs[
            Math.min(keyDurs.length - 1, Math.floor(keyDurs.length * 0.95))
          ]
        )
      : null,
    scrollMaxFrameMs,
    mainVisibleAtEnd,
    mainFirst,
  }
}

const runs: Run[] = []
for (let i = 0; i < RUNS; i++) {
  const run = await runOnce()
  runs.push(run)
  console.log(`run ${i + 1}: ${JSON.stringify(run)}`)
}
const med = (xs: Array<number | null>) => {
  const v = xs.filter((x): x is number => x !== null).sort((a, b) => a - b)
  if (!v.length) return null
  const mid = Math.floor(v.length / 2)
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2
}
const keys: Array<keyof Run> = [
  "firstAgentMs",
  "settledMs",
  "agentRows",
  "paneNodes",
  "longTasks",
  "longTaskMs",
  "tbtMs",
  "windowLongTasks",
  "windowLongTaskMs",
  "windowTbtMs",
  "keyMaxMs",
  "scrollMaxFrameMs",
]
console.log(
  `median over ${runs.length} runs @${CPU}x CPU, scenario=${SCENARIO}: ` +
    JSON.stringify(
      Object.fromEntries(
        keys.map((k) => [k, med(runs.map((r) => r[k] as number | null))])
      )
    )
)
console.log(
  `mainFirst=${runs.map((r) => r.mainFirst).join(",")} mainVisibleAtEnd=${runs
    .map((r) => r.mainVisibleAtEnd)
    .join(",")}`
)
if (OUT)
  writeFileSync(
    OUT,
    JSON.stringify({ cpu: CPU, scenario: SCENARIO, runs }, null, 2)
  )
if (runs.some((r) => r.agentRows === 0)) {
  console.error("a run rendered no agent rows: nothing was measured")
  process.exit(1)
}
