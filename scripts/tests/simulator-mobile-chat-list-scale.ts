#!/usr/bin/env bun
/**
 * The phone chats/agents list at a heavy account's size (ditto-app#2646):
 * what opening it, scrolling it to the end and reopening it costs.
 *
 * SIMULATOR_URL=http://127.0.0.1:4173 bun scripts/tests/simulator-mobile-chat-list-scale.ts
 *   LIST_RUNS=3                     runs (fresh browser context each)
 *   LIST_CPU=4                      CDP CPU throttle (1 = off)
 *   LIST_SCENARIO=connector-heavy-account   436 connector chats, 30 own agents, 783 chats
 *   LIST_SCROLL_STEPS=60            wheel-sized scroll steps to the end
 *   LIST_OUT=path.json              write every run's raw record here
 *   LIST_SHOT=dir                   save a screenshot of the open list per run
 *
 * Each run opens /chat at 390x844 (mobile, touch), opens the menu drawer
 * (the phone's chats and agents list), then:
 *   - openMs: tap → first agent row painted
 *   - settleMs: row count unchanged for 2 s, measured from the tap
 *   - open long tasks / TBT from the tap to settle
 *   - rows / nodes in the list at settle
 *   - scroll: LIST_SCROLL_STEPS steps of 600 px every 100 ms, then held at
 *     the end until rows stop growing: frame durations sampled AFTER paint
 *     (rAF → MessageChannel), long tasks, rows and nodes at the end
 *   - reopen: close the drawer and tap it open again: tap → rows painted,
 *     long tasks, and whether the reading position came back
 *
 * It asserts nothing about speed; it exits 1 only when a run rendered no
 * rows, so an empty run cannot read as a fast one.
 */
import { type Browser, chromium, type Page } from "playwright"
import { mkdirSync, writeFileSync } from "node:fs"

const BASE = process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173"
const RUNS = Number(process.env.LIST_RUNS ?? "3")
if (!Number.isInteger(RUNS) || RUNS < 1)
  throw new Error("LIST_RUNS must be a positive integer")
const CPU = Number(process.env.LIST_CPU ?? "4")
if (!Number.isFinite(CPU) || CPU < 1)
  throw new Error("LIST_CPU must be a number >= 1")
const SCENARIO = process.env.LIST_SCENARIO ?? "connector-heavy-account"
const STEPS = Number(process.env.LIST_SCROLL_STEPS ?? "60")
if (!Number.isInteger(STEPS) || STEPS < 1)
  throw new Error("LIST_SCROLL_STEPS must be a positive integer")
const OUT = process.env.LIST_OUT
const SHOT = process.env.LIST_SHOT

const TRIGGER = process.env.LIST_TRIGGER ?? '[aria-controls="mobile-sidebar"]'
const pane = ".studio-sidebar.is-mobile .studio-sidebar-scroll"
const row = `${pane} .bot-row__line, ${pane} .bot-primary__card`

const INIT = `
  window.__listProbe = { longTasks: [] };
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries())
        window.__listProbe.longTasks.push({ start: e.startTime, dur: e.duration });
    }).observe({ type: "longtask", buffered: true });
  } catch {}
`

type Tasks = { count: number; ms: number; tbt: number; max: number }

const tasksBetween = async (page: Page, from: number, to: number) => {
  const all = await page.evaluate(
    () =>
      (
        window as unknown as {
          __listProbe: { longTasks: Array<{ start: number; dur: number }> }
        }
      ).__listProbe.longTasks
  )
  const xs = all.filter((t) => t.start >= from - 1 && t.start <= to)
  return {
    count: xs.length,
    ms: Math.round(xs.reduce((n, t) => n + t.dur, 0)),
    tbt: Math.round(xs.reduce((n, t) => n + Math.max(0, t.dur - 50), 0)),
    max: Math.round(xs.reduce((n, t) => Math.max(n, t.dur), 0)),
  } satisfies Tasks
}

const counts = (page: Page) =>
  page.evaluate(
    ({ pane, row }) => {
      const root = document.querySelector<HTMLElement>(pane)
      return {
        now: performance.now(),
        rows: document.querySelectorAll(row).length,
        nodes: root ? root.querySelectorAll("*").length : 0,
        scrollTop: root ? Math.round(root.scrollTop) : -1,
        scrollHeight: root ? root.scrollHeight : -1,
      }
    },
    { pane, row }
  )

async function openDrawer(page: Page) {
  const t0 = await page.evaluate(() => performance.now())
  await page.locator(TRIGGER).first().click()
  let first: number | null = null
  let last = -1
  let lastChange = t0
  let s = await counts(page)
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    s = await counts(page)
    if (s.rows > 0 && first === null) first = s.now
    if (s.rows !== last) {
      last = s.rows
      lastChange = s.now
    }
    if (s.rows > 0 && s.now - lastChange >= 2000) break
    await page.waitForTimeout(50)
  }
  return { t0, first, settle: lastChange, s }
}

async function runOnce(index: number) {
  const browser = await chromium.launch()
  // A failed goto or wait must not leave Chromium running.
  try {
    return await measure(browser, index)
  } finally {
    await browser.close()
  }
}

async function measure(browser: Browser, index: number) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  })
  await context.addInitScript(INIT)
  const page = await context.newPage()
  const errors: string[] = []
  page.on("pageerror", (e) => errors.push(e.message))
  const cdp = await context.newCDPSession(page)
  await page.goto(`${BASE}/chat?scenario=${SCENARIO}`, {
    waitUntil: "commit",
    timeout: 120_000,
  })
  await page.waitForSelector("#main-content", { timeout: 120_000 })
  await page.waitForTimeout(3000)
  if (SHOT) {
    mkdirSync(SHOT, { recursive: true })
    await page.screenshot({ path: `${SHOT}/before-${index}.png` })
  }
  if (CPU > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU })

  const open = await openDrawer(page)
  const openTasks = await tasksBetween(page, open.t0, open.settle)
  if (SHOT) {
    mkdirSync(SHOT, { recursive: true })
    await page.screenshot({ path: `${SHOT}/open-${index}.png` })
  }

  // Scroll to the end. Frames are sampled after paint, so a frame that
  // built rows on scroll is counted where the reader would see it.
  const scrollFrom = await page.evaluate(() => performance.now())
  const frames = await page.evaluate(
    async ({ pane, steps }) => {
      const root = document.querySelector<HTMLElement>(pane)
      if (!root) return [] as number[]
      const out: number[] = []
      let last = performance.now()
      let on = true
      const channel = new MessageChannel()
      channel.port1.onmessage = () => {
        const now = performance.now()
        out.push(now - last)
        last = now
      }
      const tick = () => {
        if (!on) return
        channel.port2.postMessage(0)
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
      for (let i = 0; i < steps; i++) {
        root.scrollTop += 600
        await new Promise((r) => setTimeout(r, 100))
      }
      let prev = -1
      for (let i = 0; i < 40; i++) {
        root.scrollTop = root.scrollHeight
        await new Promise((r) => setTimeout(r, 250))
        const n = root.scrollHeight
        if (n === prev) break
        prev = n
      }
      on = false
      return out.slice(1)
    },
    { pane, steps: STEPS }
  )
  const scrolled = await counts(page)
  const scrollTasks = await tasksBetween(page, scrollFrom, scrolled.now)
  const sorted = [...frames].sort((a, b) => a - b)
  const pct = (q: number) =>
    sorted.length
      ? Math.round(
          sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]
        )
      : null

  // Reopen: close the drawer, then tap it open again.
  await page.keyboard.press("Escape")
  await page.waitForTimeout(1500)
  const closedOpen = await page
    .locator(pane)
    .count()
    .catch(() => 0)
  const re = await openDrawer(page)
  const reTasks = await tasksBetween(page, re.t0, re.settle)

  return {
    openMs: open.first === null ? null : Math.round(open.first - open.t0),
    settleMs: Math.round(open.settle - open.t0),
    openRows: open.s.rows,
    openNodes: open.s.nodes,
    openLongTasks: openTasks.count,
    openLongTaskMs: openTasks.ms,
    openTbtMs: openTasks.tbt,
    openMaxTaskMs: openTasks.max,
    scrollFrames: frames.length,
    scrollP95FrameMs: pct(0.95),
    scrollMaxFrameMs: pct(1),
    scrollJankFrames: frames.filter((f) => f > 50).length,
    scrollLongTasks: scrollTasks.count,
    scrollLongTaskMs: scrollTasks.ms,
    scrollTbtMs: scrollTasks.tbt,
    endRows: scrolled.rows,
    endNodes: scrolled.nodes,
    endScrollTop: scrolled.scrollTop,
    endScrollHeight: scrolled.scrollHeight,
    listMountedWhileClosed: closedOpen,
    reopenMs: re.first === null ? null : Math.round(re.first - re.t0),
    reopenLongTaskMs: reTasks.ms,
    reopenTbtMs: reTasks.tbt,
    reopenRows: re.s.rows,
    reopenScrollTop: re.s.scrollTop,
    errors,
  }
}

type Run = Awaited<ReturnType<typeof runOnce>>
const runs: Run[] = []
for (let i = 0; i < RUNS; i++) {
  const run = await runOnce(i)
  runs.push(run)
  console.log(`run ${i + 1}: ${JSON.stringify(run)}`)
}
const med = (xs: Array<number | null>) => {
  const v = xs.filter((x): x is number => x !== null).sort((a, b) => a - b)
  if (!v.length) return null
  const mid = Math.floor(v.length / 2)
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2
}
const keys = Object.keys(runs[0]!).filter(
  (k) => typeof (runs[0] as Record<string, unknown>)[k] === "number"
) as Array<keyof Run>
console.log(
  `median over ${runs.length} runs @${CPU}x CPU, scenario=${SCENARIO}: ` +
    JSON.stringify(
      Object.fromEntries(
        keys.map((k) => [k, med(runs.map((r) => r[k] as number | null))])
      )
    )
)
if (OUT)
  writeFileSync(
    OUT,
    JSON.stringify({ cpu: CPU, scenario: SCENARIO, runs }, null, 2)
  )
if (runs.some((r) => r.openRows === 0 || r.reopenRows === 0)) {
  console.error("a run rendered no rows: nothing was measured")
  process.exit(1)
}
