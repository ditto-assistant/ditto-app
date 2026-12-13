#!/usr/bin/env bun
/**
 * Repeatable desktop hidden-view lag audit harness against the Ditto simulator.
 *
 * Usage:
 *   bun run build:simulator
 *   bunx vite preview --outDir build --host 127.0.0.1 --port 3001
 *   SIMULATOR_URL=http://127.0.0.1:3001 bun scripts/tests/simulator-hidden-views-audit.ts
 */
import { type CDPSession, chromium, type Page } from "playwright"

const BASE = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001"
const SETTLE_MS = 2500

type LongTaskEntry = {
  name: string
  startTime: number
  duration: number
}

type ViewSample = {
  view: string
  switchDurationMs: number | null
  longTasksDuringSwitch: number
  maxLongTaskDuringSwitchMs: number
  longTasksWhileIdle: number
  maxLongTaskWhileIdleMs: number
  domMutationsWhileIdle: number
  styleRecalcsWhileIdle: number
  layoutsWhileIdle: number
  jsHeapUsedMB: number
  domNodes: number
  jsEventListeners: number
  mountedSurfaces: string[]
  composerMounted: boolean
  composerVisible: boolean
  activeQueryCount: number
  chatQueueQueryActive: boolean
  conversationHistoryQueryActive: boolean
}

async function getCdpMetrics(cdp: CDPSession): Promise<Record<string, number>> {
  const { metrics } = await cdp.send("Performance.getMetrics")
  const map: Record<string, number> = {}
  for (const m of metrics) map[m.name] = m.value
  return map
}

async function installProbes(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>
    const longTasks: LongTaskEntry[] = []
    let domMutations = 0

    const po = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.duration >= 50) {
          longTasks.push({
            name: entry.name,
            startTime: Math.round(entry.startTime),
            duration: Math.round(entry.duration * 10) / 10,
          })
        }
      }
    })
    po.observe({ type: "longtask", buffered: true })

    const mo = new MutationObserver((records) => {
      domMutations += records.length
    })
    mo.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    })

    w.__lagAudit = {
      reset() {
        longTasks.length = 0
        domMutations = 0
      },
      read() {
        const surfaces = Array.from(
          document.querySelectorAll<HTMLElement>("[data-main-surface]")
        ).map((el) => {
          const style = getComputedStyle(el)
          return `${el.dataset.mainSurface}(display:${style.display})`
        })
        const composer = document.querySelector<HTMLElement>(
          ".primary-compose-shell"
        )
        const composerVisible = composer
          ? !composer.classList.contains("hidden") &&
            getComputedStyle(composer).display !== "none"
          : false
        const sim = window.__dittoSimulator
        const queries = sim?.queryStates?.() ?? []
        const activeQueries = queries.filter(
          (q: { observers?: number }) => (q.observers ?? 0) > 0
        )
        const chatQueueQueryActive = activeQueries.some(
          (q: { queryKey?: unknown }) =>
            JSON.stringify(q.queryKey ?? "").includes("chatQueue")
        )
        const conversationHistoryQueryActive = activeQueries.some(
          (q: { queryKey?: unknown }) =>
            JSON.stringify(q.queryKey ?? "").includes("conversationHistory")
        )
        return {
          longTasks: [...longTasks],
          domMutations,
          mountedSurfaces: surfaces,
          composerMounted: Boolean(composer),
          composerVisible,
          activeQueryCount: activeQueries.length,
          chatQueueQueryActive,
          conversationHistoryQueryActive,
        }
      },
    }
  })
}

async function readProbe(page: Page) {
  return page.evaluate(() => {
    const w = window as unknown as {
      __lagAudit: {
        reset: () => void
        read: () => {
          longTasks: LongTaskEntry[]
          domMutations: number
          mountedSurfaces: string[]
          composerMounted: boolean
          composerVisible: boolean
          activeQueryCount: number
          chatQueueQueryActive: boolean
          conversationHistoryQueryActive: boolean
        }
      }
    }
    return w.__lagAudit.read()
  })
}

async function resetProbe(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as {
      __lagAudit: { reset: () => void }
    }
    w.__lagAudit.reset()
  })
}

async function measureView(
  page: Page,
  cdp: CDPSession,
  view: string,
  navigate?: () => Promise<void>
): Promise<ViewSample> {
  await resetProbe(page)
  let switchDurationMs: number | null = null
  if (navigate) {
    const t0 = performance.now()
    await navigate()
    switchDurationMs = Math.round(performance.now() - t0)
  }
  const afterSwitch = await readProbe(page)
  // Allow post-switch layout/animations to settle outside the switch timer.
  await page.waitForTimeout(400)

  await resetProbe(page)
  const beforeMetrics = await getCdpMetrics(cdp)
  await page.waitForTimeout(SETTLE_MS)
  const afterMetrics = await getCdpMetrics(cdp)
  const afterIdle = await readProbe(page)

  const maxSwitch = afterSwitch.longTasks.reduce(
    (m, t) => Math.max(m, t.duration),
    0
  )
  const maxIdle = afterIdle.longTasks.reduce(
    (m, t) => Math.max(m, t.duration),
    0
  )

  return {
    view,
    switchDurationMs,
    longTasksDuringSwitch: afterSwitch.longTasks.length,
    maxLongTaskDuringSwitchMs: maxSwitch,
    longTasksWhileIdle: afterIdle.longTasks.length,
    maxLongTaskWhileIdleMs: maxIdle,
    domMutationsWhileIdle: afterIdle.domMutations,
    styleRecalcsWhileIdle: Math.round(
      (afterMetrics.RecalcStyleCount ?? 0) -
        (beforeMetrics.RecalcStyleCount ?? 0)
    ),
    layoutsWhileIdle: Math.round(
      (afterMetrics.LayoutCount ?? 0) - (beforeMetrics.LayoutCount ?? 0)
    ),
    jsHeapUsedMB:
      Math.round(((afterMetrics.JSHeapUsedSize ?? 0) / (1024 * 1024)) * 10) /
      10,
    domNodes: Math.round(afterMetrics.Nodes ?? 0),
    jsEventListeners: Math.round(afterMetrics.JSEventListeners ?? 0),
    mountedSurfaces: afterIdle.mountedSurfaces,
    composerMounted: afterIdle.composerMounted,
    composerVisible: afterIdle.composerVisible,
    activeQueryCount: afterIdle.activeQueryCount,
    chatQueueQueryActive: afterIdle.chatQueueQueryActive,
    conversationHistoryQueryActive: afterIdle.conversationHistoryQueryActive,
  }
}

async function main() {
  const browser = await chromium.launch({ headless: true })
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    })
    const page = await context.newPage()
    const cdp = await context.newCDPSession(page)
    await cdp.send("Performance.enable")

    await page.goto(`${BASE}/?simWs=1`, { timeout: 120_000 })
    await page.waitForFunction(() => Boolean(window.__dittoSimulator), null, {
      timeout: 120_000,
    })
    await page.waitForTimeout(1000)
    await installProbes(page)

    const results: ViewSample[] = []

    results.push(await measureView(page, cdp, "Chat (initial)"))

    results.push(
      await measureView(page, cdp, "Code", async () => {
        await page.evaluate(() => window.__dittoSimulator!.openCode())
        await page
          .locator('[data-main-surface="code"]')
          .waitFor({ timeout: 30_000 })
      })
    )

    results.push(
      await measureView(page, cdp, "Chat (from Code)", async () => {
        const chatBtn = page
          .locator('[aria-label="Workspace mode"] button', { hasText: "Chat" })
          .first()
        await chatBtn.click()
        await page
          .locator('[data-main-surface="code"]')
          .waitFor({ state: "detached", timeout: 15_000 })
      })
    )

    results.push(
      await measureView(page, cdp, "Settings", async () => {
        const accountBtn = page
          .locator('button[aria-label^="Account menu"]')
          .first()
        await accountBtn.click()
        await page.getByRole("menuitem", { name: /Settings/i }).click()
        await page
          .locator(
            '[data-main-surface="account"], [data-main-surface="settings"]'
          )
          .first()
          .waitFor({ timeout: 15_000 })
      })
    )

    results.push(
      await measureView(page, cdp, "Chat (return)", async () => {
        const backBtn = page
          .locator('button[aria-label*="Back"], button:has-text("Back")')
          .first()
        if ((await backBtn.count()) > 0) {
          await backBtn.click()
          await page
            .locator('[data-main-surface="account"]')
            .waitFor({ state: "detached", timeout: 15_000 })
        }
      })
    )

    console.log(
      JSON.stringify({ timestamp: new Date().toISOString(), results }, null, 2)
    )
  } finally {
    await browser.close()
  }
}

await main()
