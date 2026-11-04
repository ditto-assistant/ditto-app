import { chromium } from "playwright"
import { pair } from "./feedRenderFixtures"

const address =
  process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/?scenario=large-account"
const expectedAuto = process.env.EXPECT_AUTO !== "0"
if (!["127.0.0.1", "localhost"].includes(new URL(address).hostname))
  throw new Error("Simulator only")
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROME_PATH,
  args: ["--no-sandbox"],
})
const page = await browser.newPage({
  viewport: { width: 412, height: 915 },
  isMobile: true,
  hasTouch: true,
})
const cdp = await page.context().newCDPSession(page)
await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 })
const rows = Array.from({ length: 20 }, (_, i) => ({
  ...pair(
    `auto-pair-${i}`,
    `Synthetic question ${i}`,
    Array.from(
      { length: 24 },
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
      document.querySelectorAll(".message-pair[data-message-id]").length === 5,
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
  if (process.env.SCROLL_INPUT === "touch") {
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
    const button = document.querySelector<HTMLElement>(
      '[data-testid="header-load-older-messages"]'
    )
    const buttonVisible =
      !!button &&
      button.getBoundingClientRect().height > 0 &&
      getComputedStyle(button).visibility !== "hidden"
    return {
      buttonVisible,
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
  if (expectedAuto && before.fromOldest <= 150 && before.buttonVisible)
    throw new Error("Loading control appeared during automatic paging")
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
  console.log(
    JSON.stringify({
      expectedAuto,
      before,
      after,
      autoLoaded,
      anchorDrift: after.top - before.top,
      cpu: 4,
      viewport: "412x915",
      input: process.env.SCROLL_INPUT ?? "wheel",
      delayMs: 1000,
    })
  )
} finally {
  await browser.close()
}
