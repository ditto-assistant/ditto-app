/**
 * Stress a normally paginated chat with the history fixtures from the feed
 * renderer inventory plus plain filler turns. This measures a mixed workload;
 * the standalone feed-render coverage probe still owns per-card assertions.
 *
 * SIMULATOR_URL=http://127.0.0.1:3001 HEAVY_FEED_PAGES=40 bun scripts/tests/simulator-heavy-feed-perf.ts
 */
import { chromium } from "playwright"
import { FEED_FIXTURES, pair } from "./feedRenderFixtures"

const url = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
const pages = Number(process.env.HEAVY_FEED_PAGES ?? "40")
if (!Number.isInteger(pages) || pages < 1 || pages > 100) {
  throw new Error("HEAVY_FEED_PAGES must be an integer from 1 to 100")
}

// A malformed whole-row case intentionally breaks the entire history and a
// duplicate-ID case depends on its two IDs remaining identical. Exercise both
// in the dedicated render-coverage probe instead of corrupting this timeline.
const selected = FEED_FIXTURES.filter(
  (fixture) =>
    fixture.items?.length &&
    !fixture.backendOnly &&
    !fixture.stream &&
    !fixture.coveredBy &&
    !fixture.expect.feedError &&
    fixture.id !== "duplicate-pair-ids"
)
const fixtureItems = selected.flatMap((fixture) => fixture.items ?? [])
const flags = [...new Set(selected.flatMap((fixture) => fixture.flags ?? []))]
const filler = Array.from({ length: 200 }, (_, index) =>
  pair(`heavy-filler-${index}`, `Question ${index}`, `Answer ${index}`)
)
const items = [...fixtureItems, ...filler].map((item, index) => ({
  ...(structuredClone(item) as Record<string, unknown>),
  id: `heavy-pair-${index}`,
  timestamp: new Date(Date.UTC(2026, 9, 30, 12) - index * 60_000).toISOString(),
}))

const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_CHROME_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH }
    : {}),
  args: ["--no-sandbox"],
})
let page: Awaited<ReturnType<typeof browser.newPage>>
try {
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 })
  await page.addInitScript(() => {
    const stats = { clicks: [] as number[], longTasks: [] as number[] }
    ;(window as unknown as { __heavyFeedPerf: typeof stats }).__heavyFeedPerf =
      stats
    new PerformanceObserver((list) => {
      stats.longTasks.push(...list.getEntries().map((entry) => entry.duration))
    }).observe({ type: "longtask", buffered: true })
    new PerformanceObserver((list) => {
      stats.clicks.push(
        ...list
          .getEntries()
          .filter((entry) => entry.name === "click")
          .map((entry) => entry.duration)
      )
    }).observe({
      type: "event",
      buffered: true,
      durationThreshold: 16,
    } as PerformanceObserverInit)
  })
} catch (error) {
  // Preserve the setup error even if Chromium is already gone.
  await browser.close().catch(() => undefined)
  throw error
}

try {
  await page.goto(url, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(
    () => !!window.__dittoSimulator?.seedFeedFixture,
    undefined,
    { timeout: 60_000 }
  )
  const threadId = await page.evaluate(
    async ({ raw, flags }) => {
      if (flags.length) {
        await window.__dittoSimulator!.setFlags(
          Object.fromEntries(flags.map((flag) => [flag, true]))
        )
      }
      const resolved = JSON.stringify(raw).replaceAll(
        "__ORIGIN__",
        window.location.host
      )
      return window.__dittoSimulator!.seedFeedFixture(
        "Mixed heavy history",
        JSON.parse(resolved)
      )
    },
    { raw: items, flags }
  )
  await page.evaluate((id) => window.__dittoSimulator!.openThread(id), threadId)
  const selector = ".message-pair[data-message-id]"
  await page.waitForSelector(selector, { timeout: 60_000 })
  console.log(
    JSON.stringify({
      fixtureCases: selected.length,
      fixturePairs: fixtureItems.length,
      totalPairs: items.length,
      pagesRequested: pages,
      cpuThrottle: 4,
    })
  )
  for (let index = 0; index < pages; index++) {
    const before = await page.locator(selector).count()
    if (before >= items.length) break
    const scroll = page.locator(".messages-scroll-view")
    const box = await scroll.boundingBox()
    if (!box) throw new Error("Chat scroller is missing")
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    // The long-reply inventory case can exceed 40,000 px by itself.
    await page.mouse.wheel(0, -5_000_000)
    const load = page.getByRole("button", { name: "Load older messages" })
    await load.waitFor({ state: "visible", timeout: 30_000 })
    await load.click({ timeout: 30_000 })
    await page.waitForFunction(
      ({ selector, before }) =>
        document.querySelectorAll(selector).length > before,
      { selector, before },
      { timeout: 30_000 }
    )
    console.log(
      JSON.stringify({
        page: index + 1,
        rows: await page.locator(selector).count(),
      })
    )
  }
} finally {
  const observed = await page
    .evaluate(() => ({
      rows: document.querySelectorAll(".message-pair[data-message-id]").length,
      nodes: document.querySelectorAll("*").length,
      ...(window as unknown as { __heavyFeedPerf: object }).__heavyFeedPerf,
    }))
    .catch(() => null)
  console.log(JSON.stringify({ observed }))
  await browser.close()
}
