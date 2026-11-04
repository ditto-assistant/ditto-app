/** Synthetic inference provenance must not be treated as a plain turn. */
import { chromium } from "playwright"
import { pair } from "./feedRenderFixtures"

const url = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
const thread = "external:inference-sim-named"
const items = Array.from({ length: 80 }, (_, index) => ({
  ...pair(`virtual-inference-${index}`, `Question ${index}`, `Answer ${index}`),
  timestamp: new Date(Date.UTC(2026, 9, 30, 12) - index * 60_000).toISOString(),
  ...(index % 2
    ? {
        sourceContext: JSON.stringify({
          v: 1,
          kind: "tool_round",
          model: "Synthetic",
          requestedModel: "synthetic",
          api: "anthropic",
          traceId: `virtual-trace-${index}`,
          sessionId: "synthetic",
        }),
      }
    : {}),
}))
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_CHROME_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH }
    : {}),
  args: ["--no-sandbox"],
})
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.goto(url, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(() => !!window.__dittoSimulator?.appendFeedFixture)
  await page.evaluate(
    ({ thread, items }) => {
      window.__dittoSimulator!.appendFeedFixture(thread, items)
      window.__dittoSimulator!.openThread(thread)
    },
    { thread, items }
  )
  const selector = ".message-pair[data-message-id]"
  await page.waitForSelector(selector)
  for (let index = 0; index < 10; index++) {
    const before = await page.locator(selector).count()
    const box = await page.locator(".messages-scroll-view").boundingBox()
    if (!box) throw new Error("Missing chat scroller")
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.wheel(0, -5_000_000)
    await page.getByRole("button", { name: "Load older messages" }).click()
    await page.waitForFunction(
      ({ selector, before }) =>
        document.querySelectorAll(selector).length > before,
      { selector, before }
    )
  }
  const row = page.locator('[data-message-id="virtual-inference-25"]')
  await row.waitFor({ state: "attached" })
  const initialEligibility = await row.getAttribute("data-virtual-eligible")
  console.log(JSON.stringify({ initialEligibility }))
  if (url.includes("virtualTurns=1") && initialEligibility !== "false")
    throw new Error(
      "Inference provenance was incorrectly classified as plain text"
    )
  await row.getByTestId("inference-trace-turn").waitFor()
  const box = await page.locator(".messages-scroll-view").boundingBox()
  if (!box) throw new Error("Missing chat scroller")
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, 5_000_000)
  await page.waitForTimeout(500)
  const result = await row.evaluate((element) => ({
    eligible: (element as HTMLElement).dataset.virtualEligible,
    placeholder: (element as HTMLElement).dataset.virtualTurn === "placeholder",
    trace: !!element.querySelector('[data-testid="inference-trace-turn"]'),
    placeholders: document.querySelectorAll('[data-virtual-turn="placeholder"]')
      .length,
  }))
  console.log(JSON.stringify(result))
  if (
    !result.trace ||
    result.placeholder ||
    (url.includes("virtualTurns=1") &&
      (result.eligible !== "false" || !result.placeholders))
  )
    throw new Error("Inference trace was incorrectly treated as a plain turn")
} finally {
  await browser.close()
}
