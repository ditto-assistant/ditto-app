/** Measure retained DOM/JS heap as simulated history is visited.
 *
 * Use a local built simulator with `?scenario=large-account&lazyTurns=1`.
 * This synthetic probe deliberately removes a selected row at the end as a
 * negative control, and closes its disposable browser immediately afterward.
 * Heap figures are V8 used size after GC, not the browser's total memory.
 */
import { chromium } from "playwright"
import { FEED_FIXTURES, pair } from "./feedRenderFixtures"

type FindWindow = Window & {
  find: (
    text: string,
    caseSensitive: boolean,
    backwards: boolean,
    wrap: boolean
  ) => boolean
}

const url = process.env.SIMULATOR_URL!
if (
  new URL(url).hostname !== "127.0.0.1" ||
  new URL(url).searchParams.get("lazyTurns") !== "1"
)
  throw new Error("Use the opted-in local simulator only")

const richFixtureNames = [
  "gen-ui-card",
  "approval-cards-with-call",
  "workflow-generative-cards",
  "single-image-slow",
]
const richFixtures = richFixtureNames.map((name) => {
  const item = FEED_FIXTURES.find((fixture) => fixture.id === name)?.items?.[0]
  if (!item) throw new Error(`Missing fixture ${name}`)
  return item as Record<string, unknown>
})
const rows = Array.from({ length: 105 }, (_, i) => {
  const body = Array.from(
    { length: 20 },
    (_, p) =>
      `Paragraph ${p} of synthetic turn ${i}: [source ${p}](https://example.invalid/${i}/${p}) and \`code_${i}_${p}\`. ${"Long answer text. ".repeat(4)}`
  ).join("\n\n")
  const item = [20, 40, 60, 80].includes(i)
    ? structuredClone(richFixtures[[20, 40, 60, 80].indexOf(i)]!)
    : pair(
        `growth-${i}`,
        `Synthetic question ${i}`,
        `${body}\n\nSEARCH_SENTINEL_${i}`
      )
  return {
    ...item,
    timestamp: new Date(Date.UTC(2026, 9, 30, 12) - i * 60_000).toISOString(),
  }
})
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROME_PATH,
  args: ["--no-sandbox"],
})
try {
  const page = await browser.newPage({
    viewport: { width: 412, height: 915 },
    isMobile: true,
    hasTouch: true,
  })
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: new URL(url).origin,
  })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 })
  await cdp.send("HeapProfiler.enable")
  await page.goto(url, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(
    () => !!(window as any).__dittoSimulator?.seedFeedFixture
  )
  const thread = await page.evaluate(async (items) => {
    await (window as any).__dittoSimulator.setFlags({ gen_ui: true })
    const resolved = JSON.stringify(items).replaceAll(
      "__ORIGIN__",
      location.host
    )
    return (window as any).__dittoSimulator.seedFeedFixture(
      "Synthetic boundedness",
      JSON.parse(resolved)
    )
  }, rows)
  await page.evaluate(
    (id) => (window as any).__dittoSimulator.openThread(id),
    thread
  )
  await page.waitForFunction(
    () =>
      document.querySelectorAll(".message-pair[data-message-id]").length >= 5
  )
  await page.waitForTimeout(600)
  const findBefore = await page.evaluate(() =>
    (window as unknown as FindWindow).find(
      "SEARCH_SENTINEL_75",
      false,
      false,
      true
    )
  )
  if (findBefore)
    throw new Error("Older sentinel unexpectedly available before paging")

  const milestones = [5, 25, 50, 75, 100]
  const samples: unknown[] = []
  const sample = async (milestone: number) => {
    await cdp.send("HeapProfiler.collectGarbage")
    const dom = await cdp.send("Memory.getDOMCounters")
    const heap = await cdp.send("Runtime.getHeapUsage")
    const ui = await page.evaluate(() => {
      const all = [
        ...document.querySelectorAll<HTMLElement>(
          ".message-pair[data-message-id]"
        ),
      ]
      const placeholders = all.filter(
        (x) => x.dataset.lazyTurn === "placeholder"
      ).length
      return {
        loaded: all.length,
        mounted: all.length - placeholders,
        placeholders,
        domElements: document.querySelectorAll("*").length,
      }
    })
    samples.push({
      milestone,
      ...ui,
      domNodes: dom.nodes,
      jsHeapUsedBytes: heap.usedSize,
    })
  }
  await sample(5)
  let iterations = 0
  while (true) {
    const state = await page.evaluate(() => {
      const all = [
        ...document.querySelectorAll<HTMLElement>(
          ".message-pair[data-message-id]"
        ),
      ]
      return {
        loaded: all.length,
        mounted: all.filter((x) => x.dataset.lazyTurn !== "placeholder").length,
        placeholders: all.filter((x) => x.dataset.lazyTurn === "placeholder")
          .length,
      }
    })
    while (milestones.length && state.mounted >= milestones[0]!) {
      const value = milestones.shift()!
      if (value !== 5) await sample(value)
    }
    if (state.mounted >= 100) break
    if (++iterations > 300)
      throw new Error(`Failed to visit 100 rows: ${JSON.stringify(state)}`)
    if (state.placeholders) {
      const target = page
        .locator('.message-pair[data-lazy-turn="placeholder"]')
        .last()
      await target.scrollIntoViewIfNeeded({ timeout: 20_000 })
      await page.waitForTimeout(180)
    } else {
      const view = page.locator(".messages-scroll-view")
      await view.hover()
      await page.mouse.wheel(0, -5_000_000)
      await page.waitForFunction(
        (count) =>
          document.querySelectorAll(".message-pair[data-message-id]").length >
          count,
        state.loaded,
        { timeout: 15_000 }
      )
      await page.waitForTimeout(150)
    }
  }
  const findAfter = await page.evaluate(() =>
    (window as unknown as FindWindow).find(
      "SEARCH_SENTINEL_75",
      false,
      false,
      true
    )
  )
  if (!findAfter) throw new Error("Sentinel missing after visiting its turn")
  const cardChecks = await page.evaluate(() => {
    const text = (id: string) =>
      document.querySelector<HTMLElement>(`[data-message-id="${id}"]`)
        ?.textContent ?? ""
    return {
      genUi: text("qa-genui-1").includes("Log today's session"),
      approval: text("qa-appr-tool").includes("QA Send Slack message"),
      workflow: text("qa-card-wf").includes("QA workflow card"),
      image: !!document.querySelector(
        '[data-message-id="qa-img-1"] img[alt="QA slow image"]'
      ),
    }
  })
  if (Object.values(cardChecks).some((value) => !value))
    throw new Error(`Fixture card missing: ${JSON.stringify(cardChecks)}`)
  const beforeSelection = await page.evaluate(() => {
    const marker = [
      ...document.querySelectorAll<HTMLElement>(".message-pair"),
    ].find((e) => e.textContent?.includes("SEARCH_SENTINEL_75"))!
    const walker = document.createTreeWalker(marker, NodeFilter.SHOW_TEXT)
    let text: Node | null
    while ((text = walker.nextNode())) {
      const start = text.textContent?.indexOf("SEARCH_SENTINEL_75") ?? -1
      if (start < 0) continue
      const selection = window.getSelection()!
      const range = document.createRange()
      range.setStart(text, start)
      range.setEnd(text, start + "SEARCH_SENTINEL_75".length)
      selection.removeAllRanges()
      selection.addRange(range)
      return selection.toString()
    }
    throw new Error("sentinel text node not found")
  })
  await page.keyboard.press("Control+c")
  const copiedBefore = await page.evaluate(() => navigator.clipboard.readText())
  const selectionControl = await page.evaluate((before) => {
    const marker = [
      ...document.querySelectorAll<HTMLElement>(".message-pair"),
    ].find((e) => e.textContent?.includes("SEARCH_SENTINEL_75"))!
    marker.remove() // Negative control: removing a selected row loses its selection.
    return {
      before,
      after: window.getSelection()?.toString(),
      rowConnected: marker.isConnected,
    }
  }, beforeSelection)
  if (
    selectionControl.before !== "SEARCH_SENTINEL_75" ||
    selectionControl.after !== "" ||
    selectionControl.rowConnected
  )
    throw new Error(
      `Selection negative control failed: ${JSON.stringify(selectionControl)}`
    )
  if (copiedBefore !== "SEARCH_SENTINEL_75")
    throw new Error(`Copy control failed: ${JSON.stringify(copiedBefore)}`)
  console.log(
    JSON.stringify({
      fixture: {
        count: rows.length,
        paragraphsPerPlainTurn: 20,
        richFixtures: richFixtureNames,
      },
      cpu: 4,
      viewport: "412x915",
      samples,
      findBefore,
      findAfter,
      cardChecks,
      selectionControl,
      copiedBefore,
      iterations,
    })
  )
} finally {
  await browser.close()
}
