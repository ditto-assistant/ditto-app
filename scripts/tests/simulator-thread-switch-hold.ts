#!/usr/bin/env bun
/**
 * Does opening a chat commit at once, or wait for its data? (DITTO-2553)
 *
 * SIMULATOR_URL=http://127.0.0.1:4173 bun scripts/tests/simulator-thread-switch-hold.ts
 *   HOLD_SCENARIO=connector-heavy-account
 *   HOLD_SLOW_MS=1500      delay for the slowed request(s)
 *   HOLD_MAX_MS=300        failure bound for click → the row's aria-current
 *   HOLD_RUNS=3            rows clicked per case (fresh context each)
 *
 * The report: on a heavy production account the first panels paint but no
 * click registers until the data has loaded. Production measured it: an
 * uncached chat produced no DOM change at all for 547 ms after the click, then
 * everything (row highlight, header, URL, feed) at once, the moment its
 * requests answered. Solid 2 keeps a write's consistent view until every async
 * read it affects settles, so one secondary read of one slow request held the
 * whole switch: the composer's chat-queue read (`/chat/messages`).
 *
 * Cases (each a fresh browser context, clicking a different chat row):
 *   - queue-slow: only `/chat/messages` slowed, after the app settled
 *   - first-load: EVERY request slowed, clicking as soon as the rows paint
 * Per click: time from pointerdown to the clicked row taking aria-current
 * (MutationObserver in the page). A run FAILS above HOLD_MAX_MS or when the
 * row never took aria-current within the observation window; on the unfixed
 * build queue-slow measured ~1550 ms and first-load ~1040 ms (at 1000 ms).
 */
import { chromium } from "playwright"

const BASE = process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173"
const SCENARIO = process.env.HOLD_SCENARIO ?? "connector-heavy-account"
const SLOW = Number(process.env.HOLD_SLOW_MS ?? "1500")
const MAX = Number(process.env.HOLD_MAX_MS ?? "300")
const RUNS = Number(process.env.HOLD_RUNS ?? "3")
const ROW = ".bot-thread__open"

type Case = { name: string; params: Record<string, string>; settleMs: number }
const CASES: Case[] = [
  {
    name: "queue-slow",
    params: { simLatency: "20", simSlow: `chat/messages:${SLOW}` },
    settleMs: 5000,
  },
  {
    name: "first-load",
    params: { simLatency: String(SLOW) },
    settleMs: 0,
  },
]

const browser = await chromium.launch()
let failed = 0
let measured = 0
try {
  for (const c of CASES) {
    const times: string[] = []
    for (let nth = 1; nth <= RUNS; nth++) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      })
      const page = await context.newPage()
      const q = new URLSearchParams({ scenario: SCENARIO, ...c.params })
      await page.goto(`${BASE}/chat?${q}`)
      await page.locator(ROW).nth(nth).waitFor({ timeout: 120_000 })
      if (c.settleMs) await page.waitForTimeout(c.settleMs)
      await page.evaluate(
        ([sel, n]) => {
          const w = window as unknown as { __hold?: { cur?: number } }
          w.__hold = {}
          const row = document.querySelectorAll(sel)[n]!
          row.addEventListener(
            "pointerdown",
            () => {
              const t0 = performance.now()
              new MutationObserver(() => {
                if (
                  w.__hold!.cur === undefined &&
                  row.getAttribute("aria-current") === "page"
                )
                  w.__hold!.cur = Math.round(performance.now() - t0)
              }).observe(document.body, {
                subtree: true,
                attributes: true,
                childList: true,
              })
            },
            { once: true, capture: true }
          )
        },
        [ROW, nth] as const
      )
      const box = await page.locator(ROW).nth(nth).boundingBox()
      if (!box) throw new Error(`row ${nth} has no box`)
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      await page.waitForTimeout(SLOW * 2 + 1000)
      const cur = await page.evaluate(
        () => (window as unknown as { __hold?: { cur?: number } }).__hold?.cur
      )
      await context.close()
      measured++
      const ok = cur !== undefined && cur <= MAX
      if (!ok) failed++
      times.push(`${cur ?? "never"}${ok ? "" : "!"}`)
    }
    console.log(
      `${c.name.padEnd(11)} click→row current ms: ${times.join(" / ")}`
    )
  }
} finally {
  await browser.close()
}
console.log(
  `\nscenario=${SCENARIO} slow=${SLOW}ms bound=${MAX}ms clicks=${measured} failed=${failed}`
)
process.exit(failed > 0 || measured === 0 ? 1 : 0)
