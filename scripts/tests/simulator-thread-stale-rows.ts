#!/usr/bin/env bun
/**
 * Stale-thread rows: does a chat ever paint another chat's messages while it
 * opens or rehydrates? (ditto-app#2636)
 *
 * SIMULATOR_URL=http://127.0.0.1:4173 bun scripts/tests/simulator-thread-stale-rows.ts
 *   STALE_VIEWPORTS=mobile,desktop
 *   STALE_RUNS=2           runs per scenario/viewport (fresh browser context)
 *   STALE_CPU=4            CDP CPU throttle (1 = off)
 *   STALE_HOLD_MS=1500     extra hold on the target thread's conversation read
 *   STALE_SCENARIOS=...    comma list (default: all)
 *   STALE_OUT=path.json    raw per-run records
 *
 * An init script samples after every paint (rAF → MessageChannel) and records
 * the `data-message-id` of every message row inside the chat feed. Each
 * scenario first settles on a SOURCE thread, then moves to a TARGET thread
 * whose conversation read is held by `?simSlow=` so it is uncached and slow,
 * waits for the target's own rows, and settles. A run FAILS when any frame
 * after the move painted a row that belongs to the source thread and not to
 * the target (the reported "older thread flashes" symptom), or any other row
 * that is not one of the target's own once it settles (Main, another chat).
 *
 * Scenarios:
 *   switch         in-app thread switch A → B (B uncached and slow)
 *   relaunch       reload the page at /chat/B after A was open (cold start)
 *   resume         on B, app goes hidden then visible with B's refetch slow
 *   main-to-thread Main (default) open, then the app restores B
 *
 * Exit code 1 when any run fails.
 *
 * Negative control (2026-11-07, ditto-app#2636): with the feed returning the
 * last rendered pages for an uncached key and the switch mask off, `switch`
 * and `main-to-thread` failed 8/8 (84-90 stale post-paint frames each).
 * `relaunch` and `resume` still passed under that mutation, so they are
 * observations, not tests that can fail: a reload starts a fresh JS context,
 * and on resume the target is already cached. The unit tests in
 * useConversationHistory.test.tsx cover a cold start over a restored cache.
 */
import { type BrowserContext, chromium, type Page } from "playwright"
import { writeFileSync } from "node:fs"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173").replace(
  /\/+$/,
  ""
)
const VIEWPORTS = (process.env.STALE_VIEWPORTS ?? "mobile,desktop")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean)
const RUNS = Number(process.env.STALE_RUNS ?? "2")
const CPU = Number(process.env.STALE_CPU ?? "4")
const HOLD_MS = Number(process.env.STALE_HOLD_MS ?? "1500")
const ALL = ["switch", "relaunch", "resume", "main-to-thread"] as const
type Scenario = (typeof ALL)[number]
const SCENARIOS = (process.env.STALE_SCENARIOS ?? ALL.join(","))
  .split(",")
  .map((s) => s.trim())
  .filter((s): s is Scenario => (ALL as readonly string[]).includes(s))
const OUT = process.env.STALE_OUT
const SIZES: Record<string, { width: number; height: number }> = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
}

// Source thread rows are `sim-long-*`; target rows are `sim-image-gallery-*`.
const SOURCE = "sim-history-long"
const SOURCE_ROW = "sim-long-40"
const TARGET = "sim-images-gallery"
const TARGET_ROW = "sim-image-gallery-8"

type Frame = { t: number; thread: string; ids: string[] }

declare global {
  interface Window {
    __staleFrames?: Frame[]
    __staleRecording?: boolean
  }
}

/** Runs in the page before any app code; records every painted frame. */
function installSampler() {
  window.__staleFrames = []
  window.__staleRecording = window.sessionStorage.getItem("stale.rec") === "1"
  const sample = () => {
    if (!window.__staleRecording) return
    const feed = document.querySelector(".messages-scroll-view")
    const ids: string[] = []
    if (feed) {
      for (const el of feed.querySelectorAll("[data-message-id]")) {
        const r = (el as HTMLElement).getBoundingClientRect()
        if (r.width < 1 || r.height < 1) continue
        if (el.closest("[inert], [hidden]")) continue
        const id = el.getAttribute("data-message-id")
        if (id && !ids.includes(id)) ids.push(id)
      }
    }
    window.__staleFrames!.push({
      t: performance.now(),
      thread: location.pathname,
      ids,
    })
  }
  const channel = new MessageChannel()
  channel.port1.onmessage = sample
  const loop = () => {
    channel.port2.postMessage(0)
    requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
}

async function waitRow(page: Page, id: string) {
  try {
    await page
      .locator(`[data-message-id="${id}"]`)
      .first()
      .waitFor({ state: "attached", timeout: 30_000 })
  } catch (error) {
    const diag = await page
      .evaluate(() => ({
        path: location.pathname,
        ids: [...document.querySelectorAll("[data-message-id]")]
          .slice(0, 6)
          .map((el) => el.getAttribute("data-message-id")),
        body: document.body?.innerText.slice(0, 240),
      }))
      .catch(() => null)
    throw new Error(
      `row ${id} never rendered (${String(error).slice(0, 80)}); ${JSON.stringify(diag)}`
    )
  }
}

const { version: APP_VERSION } = await import("../../package.json")

/** Accept the first-run Terms dialog and close any other modal overlay. */
async function dismissOverlays(page: Page) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const tos = page.getByRole("alertdialog").filter({
      hasText: "Terms of Service",
    })
    if (await tos.count()) {
      await page.evaluate(() => {
        const input = document.querySelector<HTMLInputElement>(
          "#tos-age-acknowledgement"
        )
        if (!input) return
        input.checked = true
        input.dispatchEvent(new Event("input", { bubbles: true }))
        input.dispatchEvent(new Event("change", { bubbles: true }))
      })
      await page
        .getByRole("button", { name: "Accept" })
        .evaluate((b) => (b as HTMLButtonElement).click())
        .catch(() => {})
      await page.waitForTimeout(300)
      continue
    }
    if (!(await page.locator('[data-slot="dialog-overlay"]').count())) return
    await page.keyboard.press("Escape")
    await page.waitForTimeout(250)
  }
}

/** Start recording in the same task as the switch, so frame 1 is post-switch. */
async function recordAndOpen(page: Page, id: string) {
  await page.evaluate((t) => {
    window.__staleFrames = []
    window.__staleRecording = true
    window.__dittoSimulator!.openThread(t)
  }, id)
}

async function openThread(page: Page, id: string) {
  await page.evaluate((t) => window.__dittoSimulator!.openThread(t), id)
}

async function startRecording(page: Page) {
  await page.evaluate(() => {
    window.__staleFrames = []
    window.__staleRecording = true
    window.sessionStorage.setItem("stale.rec", "1")
  })
}

async function settle(page: Page) {
  await waitRow(page, TARGET_ROW)
  await page.waitForTimeout(1200)
}

async function readFrames(page: Page): Promise<Frame[]> {
  return page.evaluate(() => window.__staleFrames ?? [])
}

const slowParam = () =>
  `simSlow=${encodeURIComponent(`session_id=${TARGET}:${HOLD_MS}`)}`

async function openSim(page: Page, path: string, extra = "") {
  const q = [slowParam(), extra].filter(Boolean).join("&")
  await page.goto(`${BASE}${path}?${q}`, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(() => !!window.__dittoSimulator, undefined, {
    timeout: 60_000,
  })
  await dismissOverlays(page)
}

async function runScenario(
  context: BrowserContext,
  scenario: Scenario
): Promise<{ frames: Frame[]; sourceIds: string[]; targetIds: string[] }> {
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  if (CPU > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU })
  let sourceIds: string[] = []
  const idsNow = () =>
    page.evaluate(() =>
      [
        ...document.querySelectorAll(".messages-scroll-view [data-message-id]"),
      ].map((el) => el.getAttribute("data-message-id")!)
    )

  if (scenario === "main-to-thread") {
    await openSim(page, "/chat")
    await openThread(page, "main")
    await page.waitForFunction(
      () =>
        document.querySelectorAll(".messages-scroll-view [data-message-id]")
          .length > 0,
      undefined,
      { timeout: 45_000 }
    )
    await page.waitForTimeout(800)
    sourceIds = await idsNow()
    await recordAndOpen(page, TARGET)
  } else {
    await openSim(page, `/chat/${SOURCE}`)
    await openThread(page, SOURCE)
    await page.waitForTimeout(500)
    await openThread(page, SOURCE)
    await waitRow(page, SOURCE_ROW)
    await page.waitForTimeout(800)
    sourceIds = await idsNow()
    if (scenario === "switch") {
      await recordAndOpen(page, TARGET)
    } else if (scenario === "relaunch") {
      await startRecording(page)
      // A cold start lands on the chat the user was in: the target.
      await page.goto(`${BASE}/chat/${TARGET}?${slowParam()}`, {
        waitUntil: "domcontentloaded",
      })
      await page.waitForFunction(() => !!window.__dittoSimulator, undefined, {
        timeout: 60_000,
      })
      await dismissOverlays(page)
    } else if (scenario === "resume") {
      await page.evaluate(
        (id) => window.__dittoSimulator!.openThread(id),
        TARGET
      )
      await settle(page)
      await startRecording(page)
      await page.evaluate(() => {
        const set = (state: string) => {
          Object.defineProperty(document, "visibilityState", {
            configurable: true,
            get: () => state,
          })
          Object.defineProperty(document, "hidden", {
            configurable: true,
            get: () => state === "hidden",
          })
          document.dispatchEvent(new Event("visibilitychange"))
        }
        set("hidden")
        window.dispatchEvent(new Event("blur"))
        window.dispatchEvent(new Event("pagehide"))
        setTimeout(() => {
          set("visible")
          window.dispatchEvent(new Event("pageshow"))
          window.dispatchEvent(new Event("focus"))
        }, 400)
      })
      await page.waitForTimeout(600)
    }
  }
  await settle(page)
  const targetIds = await idsNow()
  const frames = await readFrames(page)
  await page.close()
  return { frames, sourceIds, targetIds }
}

type RunRecord = {
  scenario: Scenario
  viewport: string
  run: number
  frames: number
  staleFrames: number
  staleIds: string[]
  firstStaleAt?: number
  pass: boolean
  error?: string
}

async function main() {
  const browser = await chromium.launch()
  const records: RunRecord[] = []
  for (const scenario of SCENARIOS) {
    for (const viewport of VIEWPORTS) {
      for (let run = 1; run <= RUNS; run++) {
        const context = await browser.newContext({
          viewport: SIZES[viewport] ?? SIZES.mobile,
          isMobile: viewport === "mobile",
          hasTouch: viewport === "mobile",
        })
        await context.addInitScript((v: string) => {
          localStorage.setItem(
            "whats-new-dismissed-versions",
            JSON.stringify([v])
          )
          localStorage.removeItem("show-whats-new-version")
        }, APP_VERSION)
        await context.addInitScript(installSampler)
        try {
          const { frames, sourceIds, targetIds } = await runScenario(
            context,
            scenario
          )
          // Any painted row that is not one of the target's own rows is stale:
          // the source thread's, Main's, or any other chat's.
          const target = new Set(targetIds)
          const foreign = new Set(sourceIds.filter((id) => !target.has(id)))
          const isStale = (id: string) => !target.has(id)
          const stale = frames.filter((f) => f.ids.some(isStale))
          const staleIds = [
            ...new Set(stale.flatMap((f) => f.ids.filter(isStale))),
          ]
          const t0 = frames[0]?.t ?? 0
          const rec: RunRecord = {
            scenario,
            viewport,
            run,
            frames: frames.length,
            staleFrames: stale.length,
            staleIds: staleIds.slice(0, 8),
            firstStaleAt: stale[0] ? Math.round(stale[0].t - t0) : undefined,
            pass: foreign.size > 0 && stale.length === 0 && frames.length > 0,
          }
          if (foreign.size === 0)
            rec.error = "source and target share every row: probe cannot fail"
          records.push(rec)
        } catch (error) {
          records.push({
            scenario,
            viewport,
            run,
            frames: 0,
            staleFrames: 0,
            staleIds: [],
            pass: false,
            error: String(error).slice(0, 300),
          })
        } finally {
          await context.close()
        }
        const r = records.at(-1)!
        console.log(
          `${r.pass ? "PASS" : "FAIL"} ${scenario} ${viewport} #${run} frames=${r.frames} staleFrames=${r.staleFrames}${r.firstStaleAt !== undefined ? ` firstStale=+${r.firstStaleAt}ms` : ""}${r.staleIds.length ? ` ids=${r.staleIds.join(",")}` : ""}${r.error ? ` error=${r.error}` : ""}`
        )
      }
    }
  }
  await browser.close()
  if (OUT) writeFileSync(OUT, JSON.stringify(records, null, 2))
  // A guard that inspected nothing must not read as green.
  if (records.length === 0) {
    console.error(
      "runs=0: no runs executed; check STALE_SCENARIOS, STALE_VIEWPORTS and STALE_RUNS"
    )
    process.exit(1)
  }
  const failed = records.filter((r) => !r.pass).length
  console.log(`runs=${records.length} failed=${failed}`)
  process.exit(failed ? 1 : 0)
}

void main()
