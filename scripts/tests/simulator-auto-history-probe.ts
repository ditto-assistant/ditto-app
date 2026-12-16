import { chromium } from "playwright"
import { pair } from "./feedRenderFixtures"

const address =
  process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/?scenario=large-account"
const expectedAuto = process.env.EXPECT_AUTO !== "0"
const scrollbar = process.env.SCROLL_INPUT === "scrollbar"
if (!["127.0.0.1", "localhost"].includes(new URL(address).hostname))
  throw new Error("Simulator only")
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROME_PATH,
  args: ["--no-sandbox"],
  ignoreDefaultArgs: scrollbar ? ["--hide-scrollbars"] : [],
})
const page = await browser.newPage({
  viewport: { width: scrollbar ? 1200 : 412, height: 915 },
  isMobile: !scrollbar,
  hasTouch: !scrollbar,
})
const cdp = await page.context().newCDPSession(page)
await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 })
const rows = Array.from({ length: 20 }, (_, i) => ({
  ...pair(
    `auto-pair-${i}`,
    `Synthetic question ${i}`,
    Array.from(
      { length: 120 },
      (_, j) =>
        `Paragraph ${j} of synthetic answer ${i}. This text makes the page tall enough to scroll.`
    ).join("\n\n")
  ),
  timestamp: new Date(Date.UTC(2026, 9, 30, 12) - i * 60_000).toISOString(),
}))
const olderRows = Array.from({ length: 5 }, (_, i) => ({
  ...pair(`auto-older-${i}`, `Older question ${i}`, `Earlier answer ${i}`),
  timestamp: new Date(Date.UTC(2026, 9, 29, 12) - i * 60_000).toISOString(),
}))
try {
  await page.goto(address, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(
    () => !!(window as any).__dittoSimulator?.seedFeedFixture,
    undefined,
    { timeout: 90_000 }
  )
  const thread = await page.evaluate(
    (data) =>
      (window as any).__dittoSimulator.seedFeedFixture(
        "Synthetic auto-paging",
        data
      ),
    rows
  )
  await page.evaluate(
    (id) => (window as any).__dittoSimulator.openThread(id),
    thread
  )
  const scroller = page.locator(".messages-scroll-view")
  await page.waitForFunction(
    () =>
      document.querySelectorAll(".message-pair[data-message-id]").length === 1,
    undefined,
    { timeout: 90_000 }
  )
  await page.getByTestId("chat-composer-textarea").fill("draft survives paging")
  await page.evaluate(
    (items) =>
      (window as any).__dittoSimulator.setEndpointOverride(
        /\/conversations\?.*cursor=/,
        {
          status: 200,
          body: { items, nextCursor: "" },
          method: "GET",
          delayMs: 1000,
          times: 1,
        }
      ),
    olderRows
  )
  const geometry = await scroller.evaluate((el) => ({
    max: el.scrollHeight - el.clientHeight,
    height: el.clientHeight,
  }))
  if (geometry.max < geometry.height * 2.5)
    throw new Error(
      `Fixture did not overflow enough: ${JSON.stringify(geometry)}`
    )
  if (scrollbar) {
    // The product shell hides this scrollbar; expose it to exercise desktop
    // platforms and other surfaces where it can be dragged.
    await page.addStyleTag({
      content:
        ".product-shell .messages-scroll-view { scrollbar-width: thin !important; } .product-shell .messages-scroll-view::-webkit-scrollbar { display: block !important; width: 8px !important; }",
    })
    const drag = await scroller.evaluate((el) => {
      const rect = el.getBoundingClientRect()
      const max = el.scrollHeight - el.clientHeight
      const thumb = Math.max(20, el.clientHeight ** 2 / el.scrollHeight)
      return {
        x: rect.right - 4,
        y: rect.top + el.clientHeight - thumb / 2,
        delta:
          ((max - el.clientHeight * 1.5) / max) * (el.clientHeight - thumb),
      }
    })
    await page.mouse.move(drag.x, drag.y)
    await page.mouse.down()
    await page.mouse.move(drag.x, drag.y - drag.delta, { steps: 8 })
    await page.mouse.up()
  } else if (process.env.SCROLL_INPUT === "touch") {
    for (let attempt = 0; attempt < 40; attempt++) {
      const g = await scroller.evaluate((el) => ({
        fromOldest: el.scrollHeight - el.clientHeight + el.scrollTop,
        height: el.clientHeight,
      }))
      if (g.fromOldest <= g.height * 1.8) break
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: 200, y: 150 }],
      })
      for (let y = 200; y <= 650; y += 90)
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: 200, y }],
        })
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      })
      await page.waitForTimeout(120)
    }
  } else {
    await scroller.hover()
    await page.mouse.wheel(0, -(geometry.max - geometry.height * 1.5))
  }
  await page.waitForTimeout(200)
  const before = await page.evaluate(() => {
    const view = document.querySelector<HTMLElement>(".messages-scroll-view")!
    const top = view.getBoundingClientRect().top
    const row = [
      ...view.querySelectorAll<HTMLElement>(".message-pair[data-message-id]"),
    ].find((el) => el.getBoundingClientRect().bottom > top + 10)!
    return {
      id: row.dataset.messageId,
      top: row.getBoundingClientRect().top,
      fromOldest: view.scrollHeight - view.clientHeight + view.scrollTop,
      height: view.clientHeight,
      rows: view.querySelectorAll(".message-pair[data-message-id]").length,
    }
  })
  await page.waitForTimeout(1800)
  const after = await page.evaluate((id) => {
    const view = document.querySelector<HTMLElement>(".messages-scroll-view")!
    const row = view.querySelector<HTMLElement>(`[data-message-id="${id}"]`)
    return {
      top: row?.getBoundingClientRect().top ?? null,
      fromOldest: view.scrollHeight - view.clientHeight + view.scrollTop,
      rows: view.querySelectorAll(".message-pair[data-message-id]").length,
      olderIds: [
        ...view.querySelectorAll<HTMLElement>(".message-pair[data-message-id]"),
      ]
        .map((row) => row.dataset.messageId)
        .filter((id) => id?.startsWith("auto-older-")),
      draft: document.querySelector<HTMLTextAreaElement>(
        '[data-testid="chat-composer-textarea"]'
      )?.value,
    }
  }, before.id)
  if (
    expectedAuto &&
    process.env.SCROLL_INPUT !== "touch" &&
    before.fromOldest <= 0
  )
    throw new Error("Reached the top before the prefetch assertion")
  const autoLoaded = after.rows > before.rows
  if (autoLoaded && after.olderIds.length !== 5)
    throw new Error(`Did not render delayed response: ${JSON.stringify(after)}`)
  if (autoLoaded !== expectedAuto)
    throw new Error(
      `Unexpected auto-loading: ${JSON.stringify({ before, after, expectedAuto })}`
    )
  if (after.draft !== "draft survives paging") throw new Error("Draft changed")
  if (after.top === null || Math.abs(after.top - before.top) > 2)
    throw new Error(
      `Reading anchor moved: ${JSON.stringify({ before, after })}`
    )
  if (autoLoaded) {
    await scroller.evaluate((el) => {
      el.scrollTop = -(el.scrollHeight - el.clientHeight)
    })
    await page.waitForTimeout(300)
    const clearance = await page.evaluate(() => {
      const bar = document.querySelector<HTMLElement>(
        '[data-testid="chat-time-position-trigger"]'
      )
      const first = document.querySelector<HTMLElement>(
        ".messages-scroll-view .message-pair[data-message-id]"
      )
      return bar && first
        ? first.getBoundingClientRect().top - bar.getBoundingClientRect().bottom
        : null
    })
    if (clearance === null || clearance < -1)
      throw new Error(`Oldest message overlaps the time bar: ${clearance}`)
  }
  console.log(
    JSON.stringify({
      expectedAuto,
      before,
      after,
      autoLoaded,
      anchorDrift: after.top - before.top,
      cpu: 4,
      viewport: scrollbar ? "1200x915" : "412x915",
      input: process.env.SCROLL_INPUT ?? "wheel",
      delayMs: 1000,
    })
  )
} finally {
  await browser.close()
}
