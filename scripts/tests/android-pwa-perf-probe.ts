#!/usr/bin/env bun
/**
 * Android PWA frontend performance probe (ditto-app simulator).
 *
 * Measures five mobile Android PWA flows under CPU throttling:
 *   1. new-agent button click -> new-agent sheet visible
 *   2. agent switching -> target agent chat visible
 *   3. thread open -> long thread rows visible
 *   4. scroll in long threads -> frame deltas, jank (>32ms, >50ms), long tasks
 *   5. composer typing -> key-to-paint p50/p95/max, Event Timing input delay, long tasks
 *
 * Usage:
 *   bun scripts/tests/android-pwa-perf-probe.ts <simulator-url> [--cpu 4] [--runs 3] [--json]
 */

import { type Browser, type CDPSession, chromium, type Page } from "playwright"

interface LongTaskEntry {
  startTime: number
  duration: number
}

interface EventTimingEntry {
  name: string
  startTime: number
  processingStart: number
  duration: number
  inputDelay: number
}

interface FlowMetrics {
  clickToVisibleMs: number | null
  longTaskCount: number
  longTaskTotalMs: number
  longTaskMaxMs: number
  note?: string
}

interface ScrollMetrics {
  domRows: number
  scrollSteps: number
  frameCount: number
  jankFramesOver32ms: number
  jankFramesOver50ms: number
  maxFrameDeltaMs: number
  p95FrameDeltaMs: number
  longTaskCount: number
  longTaskTotalMs: number
  longTaskMaxMs: number
}

interface TypingMetrics {
  domRows: number
  keystrokes: number
  scriptKeyToPaintP50Ms: number
  scriptKeyToPaintP95Ms: number
  scriptKeyToPaintMaxMs: number
  eventTimingSamples: number
  inputDelayP50Ms: number | null
  inputDelayP95Ms: number | null
  inputDelayMaxMs: number | null
  longTaskCount: number
  longTaskTotalMs: number
  longTaskMaxMs: number
}

interface RunResult {
  run: number
  cpuThrottle: number
  viewport: { width: number; height: number }
  newAgentButton: FlowMetrics
  agentSwitching: FlowMetrics
  threadOpen: FlowMetrics
  longThreadScroll: ScrollMetrics
  composerTyping: TypingMetrics
}

function parseArgs(argv: string[]) {
  const args = argv.slice(2)
  let url = ""
  let cpu = 4
  let runs = 3
  let json = false
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === "--cpu" && args[i + 1]) {
      cpu = Number(args[++i])
    } else if (a === "--runs" && args[i + 1]) {
      runs = Number(args[++i])
    } else if (a === "--json") {
      json = true
    } else if (!a.startsWith("--") && !url) {
      url = a
    }
  }
  if (!url) {
    console.error(
      "Usage: bun scripts/tests/android-pwa-perf-probe.ts <simulator-url> [--cpu 4] [--runs 3] [--json]"
    )
    process.exit(1)
  }
  return { url, cpu, runs, json }
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
  )
  return Math.round(sorted[idx] * 100) / 100
}

function median(values: number[]): number {
  return percentile(values, 50)
}

function medianOrNull(values: Array<number | null>): number | null {
  const valid = values.filter((v): v is number => v !== null)
  return valid.length > 0 ? median(valid) : null
}

function summarizeLongTasks(tasks: LongTaskEntry[]) {
  const count = tasks.length
  const totalMs =
    Math.round(tasks.reduce((s, t) => s + t.duration, 0) * 100) / 100
  const maxMs =
    Math.round(tasks.reduce((m, t) => Math.max(m, t.duration), 0) * 100) / 100
  return {
    longTaskCount: count,
    longTaskTotalMs: totalMs,
    longTaskMaxMs: maxMs,
  }
}

async function installObservers(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>
    const longTasks: Array<{ startTime: number; duration: number }> = []
    const eventTimings: Array<{
      name: string
      startTime: number
      processingStart: number
      duration: number
      inputDelay: number
    }> = []

    const ltObs = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.duration > 50) {
          longTasks.push({
            startTime: entry.startTime,
            duration: entry.duration,
          })
        }
      }
    })
    try {
      ltObs.observe({ type: "longtask", buffered: true })
    } catch {
      // ignore if unsupported
    }

    const etObs = new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as Array<PerformanceEventTiming>) {
        if (
          entry.name === "keydown" ||
          entry.name === "keypress" ||
          entry.name === "input" ||
          entry.name === "click"
        ) {
          eventTimings.push({
            name: entry.name,
            startTime: entry.startTime,
            processingStart: entry.processingStart,
            duration: entry.duration,
            inputDelay: Math.max(0, entry.processingStart - entry.startTime),
          })
        }
      }
    })
    try {
      etObs.observe({
        type: "event",
        buffered: false,
        durationThreshold: 16,
      } as PerformanceObserverInit)
    } catch {
      // ignore
    }

    w.__perfLongTasks = longTasks
    w.__perfEventTimings = eventTimings
    w.__perfReset = () => {
      longTasks.length = 0
      eventTimings.length = 0
    }
    w.__perfRead = () => ({
      longTasks: longTasks.slice(),
      eventTimings: eventTimings.slice(),
    })
  })
}

async function resetPerf(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __perfReset?: () => void }
    w.__perfReset?.()
  })
}

async function readPerf(
  page: Page
): Promise<{ longTasks: LongTaskEntry[]; eventTimings: EventTimingEntry[] }> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __perfRead?: () => {
        longTasks: LongTaskEntry[]
        eventTimings: EventTimingEntry[]
      }
    }
    return w.__perfRead ? w.__perfRead() : { longTasks: [], eventTimings: [] }
  })
}

async function openMobileDrawerIfNeeded(page: Page): Promise<boolean> {
  const newAgentBtn = page.getByRole("button", { name: "New agent" }).first()
  if (await newAgentBtn.isVisible().catch(() => false)) {
    return true
  }
  const candidates = [
    page
      .locator(
        'button[aria-label*="sidebar" i], button[aria-label*="menu" i], button[aria-label*="navigation" i], button[aria-label*="agents" i]'
      )
      .first(),
    page
      .locator(
        '[data-testid="mobile-sidebar-toggle"], [data-testid="sidebar-toggle"], [data-testid="open-sidebar"]'
      )
      .first(),
    page.locator("header button").first(),
  ]
  for (const btn of candidates) {
    if (await btn.isVisible().catch(() => false)) {
      await btn.click()
      await page.waitForTimeout(250)
      if (await newAgentBtn.isVisible().catch(() => false)) {
        return true
      }
    }
  }
  return await newAgentBtn.isVisible().catch(() => false)
}

async function measureOneRun(
  browser: Browser,
  url: string,
  cpuThrottle: number,
  runIndex: number
): Promise<RunResult> {
  const viewport = { width: 412, height: 915 }
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2.625,
    isMobile: true,
    hasTouch: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  })
  const page = await context.newPage()
  const cdp: CDPSession = await context.newCDPSession(page)

  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 })
  await page.waitForFunction(
    () =>
      Boolean(
        (window as unknown as { __dittoSimulator?: unknown }).__dittoSimulator
      ),
    { timeout: 20_000 }
  )
  await page.waitForTimeout(800)

  await installObservers(page)
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuThrottle })

  let newAgentButton: FlowMetrics = {
    clickToVisibleMs: null,
    longTaskCount: 0,
    longTaskTotalMs: 0,
    longTaskMaxMs: 0,
  }
  {
    const drawerReady = await openMobileDrawerIfNeeded(page)
    const btn = page.getByRole("button", { name: "New agent" }).first()
    if (drawerReady && (await btn.isVisible().catch(() => false))) {
      await resetPerf(page)
      const t0 = performance.now()
      await btn.click()
      const nameInput = page
        .locator('#thread-editor-name, [data-testid="v2-new-agent-name"]')
        .first()
      await nameInput
        .waitFor({ state: "visible", timeout: 10_000 })
        .catch(() => {})
      const t1 = performance.now()
      await page.waitForTimeout(150)
      const perf = await readPerf(page)
      newAgentButton = {
        clickToVisibleMs: Math.round((t1 - t0) * 100) / 100,
        ...summarizeLongTasks(perf.longTasks),
      }
      await page.keyboard.press("Escape")
      await page.waitForTimeout(250)
      const backdrop = page.locator(".top-drawer-backdrop").first()
      if (await backdrop.isVisible().catch(() => false)) {
        const cancelBtn = page
          .locator(
            '#v2-top-drawer-root [role="dialog"]:not([inert]) button:has-text("Cancel"), #v2-top-drawer-root [role="dialog"]:not([inert]) button[aria-label*="Close" i]'
          )
          .first()
        if (await cancelBtn.isVisible().catch(() => false)) {
          await cancelBtn.click().catch(() => {})
        } else {
          await backdrop.dispatchEvent("click").catch(() => {})
        }
        await backdrop
          .waitFor({ state: "hidden", timeout: 5_000 })
          .catch(() => {})
      }
    } else {
      newAgentButton.note = "New agent button not visible on mobile viewport"
    }
  }

  let agentSwitching: FlowMetrics = {
    clickToVisibleMs: null,
    longTaskCount: 0,
    longTaskTotalMs: 0,
    longTaskMaxMs: 0,
  }
  {
    await openMobileDrawerIfNeeded(page)
    const agentButtons = page
      .locator('.bot-row button, [data-testid*="agent-row"] button, nav button')
      .filter({
        hasNotText: /New agent|Settings|Memory|Memories|Files/i,
      })
    const count = await agentButtons.count()
    let targetIdx = -1
    for (let i = 0; i < Math.min(count, 10); i++) {
      if (
        await agentButtons
          .nth(i)
          .isVisible()
          .catch(() => false)
      ) {
        targetIdx = i
        if (i > 0) break
      }
    }
    if (targetIdx >= 0) {
      await resetPerf(page)
      const t0 = performance.now()
      await agentButtons.nth(targetIdx).click()
      const composer = page
        .locator(
          '[data-testid="chat-composer-textarea"], [data-testid="message-textarea"], textarea'
        )
        .first()
      await composer
        .waitFor({ state: "visible", timeout: 10_000 })
        .catch(() => {})
      const t1 = performance.now()
      await page.waitForTimeout(200)
      const perf = await readPerf(page)
      agentSwitching = {
        clickToVisibleMs: Math.round((t1 - t0) * 100) / 100,
        ...summarizeLongTasks(perf.longTasks),
      }
    } else {
      agentSwitching.note = "No switchable agent row found"
    }
  }

  let threadOpen: FlowMetrics = {
    clickToVisibleMs: null,
    longTaskCount: 0,
    longTaskTotalMs: 0,
    longTaskMaxMs: 0,
  }
  {
    await resetPerf(page)
    const t0 = performance.now()
    await page.evaluate(async () => {
      const sim = (
        window as unknown as {
          __dittoSimulator?: {
            openThread?: (id: string) => Promise<void> | void
          }
        }
      ).__dittoSimulator
      await sim?.openThread?.("sim-history-long")
    })
    await page
      .waitForFunction(
        () =>
          document.querySelectorAll(
            '[data-message-id], .chat-message-item, [data-testid="chat-message"]'
          ).length >= 1,
        { timeout: 10_000 }
      )
      .catch(() => {})
    const t1 = performance.now()
    await page.waitForTimeout(300)
    const perf = await readPerf(page)
    threadOpen = {
      clickToVisibleMs: Math.round((t1 - t0) * 100) / 100,
      ...summarizeLongTasks(perf.longTasks),
    }
  }

  let longThreadScroll: ScrollMetrics = {
    domRows: 0,
    scrollSteps: 0,
    frameCount: 0,
    jankFramesOver32ms: 0,
    jankFramesOver50ms: 0,
    maxFrameDeltaMs: 0,
    p95FrameDeltaMs: 0,
    longTaskCount: 0,
    longTaskTotalMs: 0,
    longTaskMaxMs: 0,
  }
  {
    await resetPerf(page)
    const scrollResult = await page.evaluate(async () => {
      const scroller =
        (document.querySelector(
          ".messages-scroll-view"
        ) as HTMLElement | null) ??
        (document.querySelector(
          '[data-testid="chat-feed-scroll"]'
        ) as HTMLElement | null) ??
        (document.querySelector('[class*="scroll"]') as HTMLElement | null)

      const domRows = document.querySelectorAll(
        '[data-message-id], .chat-message-item, [data-testid="chat-message"]'
      ).length
      if (!scroller) {
        return { domRows, scrollSteps: 0, frameDeltas: [] as number[] }
      }

      const frameDeltas: number[] = []
      let running = true
      let lastTs = performance.now()
      const trackFrames = (ts: number) => {
        if (!running) return
        frameDeltas.push(ts - lastTs)
        lastTs = ts
        requestAnimationFrame(trackFrames)
      }
      requestAnimationFrame(trackFrames)

      const maxScroll = Math.max(
        0,
        scroller.scrollHeight - scroller.clientHeight
      )
      const steps = 20
      for (let i = 0; i < steps; i++) {
        const frac =
          i < steps / 2 ? 1 - i / (steps / 2) : (i - steps / 2) / (steps / 2)
        scroller.scrollTop = Math.round(maxScroll * frac)
        await new Promise((r) => setTimeout(r, 40))
      }
      await new Promise((r) => setTimeout(r, 150))
      running = false
      return { domRows, scrollSteps: steps, frameDeltas }
    })
    const perf = await readPerf(page)
    const deltas = scrollResult.frameDeltas.slice(1)
    longThreadScroll = {
      domRows: scrollResult.domRows,
      scrollSteps: scrollResult.scrollSteps,
      frameCount: deltas.length,
      jankFramesOver32ms: deltas.filter((d) => d > 32).length,
      jankFramesOver50ms: deltas.filter((d) => d > 50).length,
      maxFrameDeltaMs: deltas.length
        ? Math.round(Math.max(...deltas) * 100) / 100
        : 0,
      p95FrameDeltaMs: percentile(deltas, 95),
      ...summarizeLongTasks(perf.longTasks),
    }
  }

  let composerTyping: TypingMetrics = {
    domRows: longThreadScroll.domRows,
    keystrokes: 0,
    scriptKeyToPaintP50Ms: 0,
    scriptKeyToPaintP95Ms: 0,
    scriptKeyToPaintMaxMs: 0,
    eventTimingSamples: 0,
    inputDelayP50Ms: null,
    inputDelayP95Ms: null,
    inputDelayMaxMs: null,
    longTaskCount: 0,
    longTaskTotalMs: 0,
    longTaskMaxMs: 0,
  }
  {
    const composer = page
      .locator(
        '[data-testid="chat-composer-textarea"], [data-testid="message-textarea"], [contenteditable="true"], textarea'
      )
      .first()
    if (await composer.isVisible().catch(() => false)) {
      await composer.click()
      await page.waitForTimeout(150)
      await resetPerf(page)

      await page.evaluate(() => {
        const w = window as unknown as Record<string, unknown>
        const samples: number[] = []
        w.__perfKeySamples = samples
        const onInput = () => {
          const t0 = performance.now()
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              samples.push(performance.now() - t0)
            })
          })
        }
        w.__perfKeyCleanup = () =>
          document.removeEventListener("input", onInput, true)
        document.addEventListener("input", onInput, true)
      })

      const sampleText = "checking android pwa typing lag 12345"
      for (const ch of sampleText) {
        await page.keyboard.type(ch, { delay: 25 })
      }
      await page.waitForTimeout(250)

      const keyToPaintMs = await page.evaluate(() => {
        const w = window as unknown as {
          __perfKeySamples?: number[]
          __perfKeyCleanup?: () => void
        }
        w.__perfKeyCleanup?.()
        return (w.__perfKeySamples ?? []).slice()
      })

      const perf = await readPerf(page)
      const keyEvents = perf.eventTimings.filter(
        (e) => e.name === "keydown" || e.name === "input"
      )
      const delays = keyEvents.map((e) => e.inputDelay)
      composerTyping = {
        domRows: longThreadScroll.domRows,
        keystrokes: sampleText.length,
        scriptKeyToPaintP50Ms: percentile(keyToPaintMs, 50),
        scriptKeyToPaintP95Ms: percentile(keyToPaintMs, 95),
        scriptKeyToPaintMaxMs: keyToPaintMs.length
          ? Math.round(Math.max(...keyToPaintMs) * 100) / 100
          : 0,
        eventTimingSamples: keyEvents.length,
        inputDelayP50Ms: delays.length ? percentile(delays, 50) : null,
        inputDelayP95Ms: delays.length ? percentile(delays, 95) : null,
        inputDelayMaxMs: delays.length
          ? Math.round(Math.max(...delays) * 100) / 100
          : null,
        ...summarizeLongTasks(perf.longTasks),
      }
    }
  }

  await context.close()
  return {
    run: runIndex,
    cpuThrottle,
    viewport,
    newAgentButton,
    agentSwitching,
    threadOpen,
    longThreadScroll,
    composerTyping,
  }
}

async function main() {
  const { url, cpu, runs, json } = parseArgs(process.argv)
  const browser = await chromium.launch({ headless: true })
  const results: RunResult[] = []
  try {
    for (let i = 1; i <= runs; i++) {
      results.push(await measureOneRun(browser, url, cpu, i))
    }
  } finally {
    await browser.close()
  }

  const summary = {
    cpuThrottle: cpu,
    runs,
    viewport: { width: 412, height: 915 },
    medians: {
      newAgentButtonMs: medianOrNull(
        results.map((r) => r.newAgentButton.clickToVisibleMs)
      ),
      newAgentLongTasks: median(
        results.map((r) => r.newAgentButton.longTaskCount)
      ),
      agentSwitchingMs: medianOrNull(
        results.map((r) => r.agentSwitching.clickToVisibleMs)
      ),
      agentSwitchingLongTasks: median(
        results.map((r) => r.agentSwitching.longTaskCount)
      ),
      threadOpenMs: medianOrNull(
        results.map((r) => r.threadOpen.clickToVisibleMs)
      ),
      threadOpenLongTasks: median(
        results.map((r) => r.threadOpen.longTaskCount)
      ),
      scrollJankOver32ms: median(
        results.map((r) => r.longThreadScroll.jankFramesOver32ms)
      ),
      scrollJankOver50ms: median(
        results.map((r) => r.longThreadScroll.jankFramesOver50ms)
      ),
      scrollMaxFrameMs: median(
        results.map((r) => r.longThreadScroll.maxFrameDeltaMs)
      ),
      scrollLongTasks: median(
        results.map((r) => r.longThreadScroll.longTaskCount)
      ),
      typingP50Ms: median(
        results.map((r) => r.composerTyping.scriptKeyToPaintP50Ms)
      ),
      typingP95Ms: median(
        results.map((r) => r.composerTyping.scriptKeyToPaintP95Ms)
      ),
      typingMaxMs: median(
        results.map((r) => r.composerTyping.scriptKeyToPaintMaxMs)
      ),
      typingLongTasks: median(
        results.map((r) => r.composerTyping.longTaskCount)
      ),
    },
    results,
  }

  if (json) {
    console.log(JSON.stringify(summary, null, 2))
  } else {
    console.log(
      `=== Android PWA Perf Probe (CPU ${cpu}x, ${runs} runs, 412x915) ===`
    )
    console.log(JSON.stringify(summary.medians, null, 2))
    for (const r of results) {
      console.log(`\n--- Run ${r.run} ---`)
      console.log("newAgentButton:", JSON.stringify(r.newAgentButton))
      console.log("agentSwitching:", JSON.stringify(r.agentSwitching))
      console.log("threadOpen:", JSON.stringify(r.threadOpen))
      console.log("longThreadScroll:", JSON.stringify(r.longThreadScroll))
      console.log("composerTyping:", JSON.stringify(r.composerTyping))
    }
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
