/** Preserve the DOM and an unsent selection in a rich card while scrolling. */
import { chromium } from "playwright"
import { FEED_FIXTURES, pair } from "./feedRenderFixtures"

const url =
  process.env.SIMULATOR_URL ??
  "http://127.0.0.1:3001/?scenario=large-account&lazyTurns=1"
const target = new URL(url)
if (
  !["127.0.0.1", "localhost", "[::1]"].includes(target.hostname) ||
  target.searchParams.get("lazyTurns") !== "1"
)
  throw new Error("The card probe requires a local simulator with lazyTurns=1")
const card = FEED_FIXTURES.find((item) => item.id === "gen-ui-card")?.items?.[0]
const image = FEED_FIXTURES.find((item) => item.id === "single-image-slow")
  ?.items?.[0]
if (!card || !image) throw new Error("Missing rich-card fixtures")
const rows: unknown[] = Array.from({ length: 80 }, (_, index) =>
  pair(`virtual-card-filler-${index}`, `Question ${index}`, `Answer ${index}`)
)
rows[20] = image
rows[25] = card
const raw = rows.map((row, index) => ({
  ...(row as Record<string, unknown>),
  timestamp: new Date(Date.UTC(2026, 9, 30, 12) - index * 60_000).toISOString(),
}))
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_CHROME_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH }
    : {}),
  args: ["--no-sandbox"],
})
try {
  const page = await browser.newPage({
    viewport: { width: 412, height: 915 },
    isMobile: true,
    hasTouch: true,
  })
  await page.goto(url, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(() => !!window.__dittoSimulator?.seedFeedFixture)
  const id = await page.evaluate(async (items) => {
    await window.__dittoSimulator!.setFlags({ gen_ui: true })
    const resolved = JSON.stringify(items).replaceAll(
      "__ORIGIN__",
      location.host
    )
    return window.__dittoSimulator!.seedFeedFixture(
      "Virtual card QA",
      JSON.parse(resolved)
    )
  }, raw)
  await page.evaluate(
    (thread) => window.__dittoSimulator!.openThread(thread),
    id
  )
  const selector = ".message-pair[data-message-id]"
  await page.waitForSelector(selector)
  for (let index = 0; index < 10; index++) {
    const before = await page.locator(selector).count()
    const box = await page.locator(".messages-scroll-view").boundingBox()
    if (!box) throw new Error("missing chat scroller")
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.wheel(0, -5_000_000)
    await page.getByRole("button", { name: "Load older messages" }).click()
    await page.waitForFunction(
      ({ selector, before }) =>
        document.querySelectorAll(selector).length > before,
      { selector, before }
    )
  }
  const cardRow = page.locator('[data-message-id="qa-genui-1"]')
  const imageRow = page.locator('[data-message-id="qa-img-1"]')
  await cardRow.scrollIntoViewIfNeeded()
  await cardRow.getByText("Log today's session", { exact: true }).waitFor()
  await imageRow.scrollIntoViewIfNeeded()
  await imageRow.locator('img[alt="QA slow image"]').waitFor()
  await cardRow.scrollIntoViewIfNeeded()
  await cardRow.getByRole("button", { name: /Open card: Log today/ }).click()
  const choice = page.getByRole("button", { name: /Pull/ }).first()
  await choice.click({ timeout: 5_000 })
  if ((await choice.getAttribute("aria-pressed")) !== "true")
    throw new Error("Synthetic choice did not become selected")
  await page.keyboard.press("Escape")
  await choice.waitFor({ state: "hidden" })
  await page.evaluate(() => {
    const card = document.querySelector(
      '[data-message-id="qa-genui-1"] button[aria-label^="Open card:"]'
    )
    const image = document.querySelector(
      '[data-message-id="qa-img-1"] img[alt="QA slow image"]'
    )
    ;(window as unknown as { __virtualCardNodes: unknown }).__virtualCardNodes =
      { card, image }
  })
  const box = await page.locator(".messages-scroll-view").boundingBox()
  if (!box) throw new Error("missing chat scroller")
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, 5_000_000)
  await page.waitForTimeout(800)
  const retained = await page.evaluate(() => {
    const nodes = (
      window as unknown as {
        __virtualCardNodes: { card: Element | null; image: Element | null }
      }
    ).__virtualCardNodes
    return {
      card:
        !!nodes.card?.isConnected &&
        nodes.card ===
          document.querySelector(
            '[data-message-id="qa-genui-1"] button[aria-label^="Open card:"]'
          ),
      image:
        !!nodes.image?.isConnected &&
        nodes.image ===
          document.querySelector(
            '[data-message-id="qa-img-1"] img[alt="QA slow image"]'
          ),
      placeholders: document.querySelectorAll('[data-lazy-turn="placeholder"]')
        .length,
    }
  })
  await cardRow.getByRole("button", { name: /Open card: Log today/ }).click()
  const selected = (await choice.getAttribute("aria-pressed")) === "true"
  console.log(JSON.stringify({ ...retained, selected }))
  if (!retained.card || !retained.image || !selected)
    throw new Error("Rich card state or media node changed while offscreen")
} finally {
  await browser.close()
}
