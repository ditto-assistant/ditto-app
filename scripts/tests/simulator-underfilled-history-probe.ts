import { chromium } from "playwright"
import { pair } from "./feedRenderFixtures"

const address =
  process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/?scenario=large-account"
if (!["127.0.0.1", "localhost"].includes(new URL(address).hostname))
  throw new Error("Simulator only")
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROME_PATH,
  args: ["--no-sandbox"],
})
try {
  const page = await browser.newPage({
    viewport: { width: 412, height: 3000 },
    isMobile: true,
    hasTouch: true,
  })
  await page.goto(address, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(
    () => !!(window as any).__dittoSimulator?.seedFeedFixture
  )
  const rows = Array.from({ length: 20 }, (_, i) => ({
    ...pair(`tiny-${i}`, `Q${i}`, `A${i}`),
    timestamp: new Date(Date.UTC(2026, 9, 30, 12) - i * 60_000).toISOString(),
  }))
  const thread = await page.evaluate(
    (data) =>
      (window as any).__dittoSimulator.seedFeedFixture("Tiny history", data),
    rows
  )
  await page.evaluate(
    (id) => (window as any).__dittoSimulator.openThread(id),
    thread
  )
  await page.waitForFunction(
    () =>
      document.querySelectorAll(".message-pair[data-message-id]").length >= 10
  )
  await page.waitForTimeout(1000)
  const before = await page.evaluate(() => {
    const view = document.querySelector<HTMLElement>(".messages-scroll-view")!
    return {
      maxScroll: view.scrollHeight - view.clientHeight,
      rows: view.querySelectorAll(".message-pair[data-message-id]").length,
    }
  })
  if (before.maxScroll !== 0 || before.rows !== 10)
    throw new Error(
      `Expected exactly one extra page in an underfilled viewport: ${JSON.stringify(before)}`
    )
  await page.getByRole("button", { name: "Load older messages" }).click()
  await page.waitForFunction(
    () =>
      document.querySelectorAll(".message-pair[data-message-id]").length === 15
  )
  console.log(JSON.stringify({ before, manualFallbackRows: 15 }))
} finally {
  await browser.close()
}
