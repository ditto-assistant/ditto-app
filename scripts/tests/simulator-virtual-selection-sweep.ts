import { chromium } from "playwright"
import { pair } from "./feedRenderFixtures"

const url = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
  throw new Error("Simulator only")
if (!url.includes("virtualTurns=1"))
  throw new Error("This control requires virtualTurns=1")
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROME_PATH,
  args: ["--no-sandbox"],
})
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"])
  await page.goto(url, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(() => !!window.__dittoSimulator?.seedFeedFixture)
  const items = Array.from({ length: 80 }, (_, index) => ({
    ...pair(
      `sweep-${index}`,
      `Sweep question ${index}`,
      `Sweep answer ${index}`
    ),
    timestamp: new Date(
      Date.UTC(2026, 9, 30, 12) - index * 60_000
    ).toISOString(),
  }))
  const thread = await page.evaluate(
    (rows) => window.__dittoSimulator!.seedFeedFixture("Selection sweep", rows),
    items
  )
  await page.evaluate((id) => window.__dittoSimulator!.openThread(id), thread)
  const selector = ".message-pair[data-message-id]"
  await page.waitForSelector(selector)
  const box = await page.locator(".messages-scroll-view").boundingBox()
  if (!box) throw new Error("Missing feed scroller")
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  for (let index = 0; index < 10; index++) {
    const before = await page.locator(selector).count()
    await page.mouse.wheel(0, -5_000_000)
    await page.waitForFunction(
      ({ selector, before }) =>
        document.querySelectorAll(selector).length > before,
      { selector, before },
      { timeout: 30_000 }
    )
  }
  await page.mouse.wheel(0, 5_000_000)
  await page.waitForTimeout(500)
  const before = await page.evaluate((selector) => {
    const rows = [...document.querySelectorAll<HTMLElement>(selector)]
    const range = document.createRange()
    range.setStart(rows[0]!, 0)
    range.setEnd(
      rows[rows.length - 1]!,
      rows[rows.length - 1]!.childNodes.length
    )
    const selection = document.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    return { text: selection.toString(), rows: rows.length }
  }, selector)
  if ((before.text.match(/Sweep question \d+/g) ?? []).length !== before.rows)
    throw new Error("Inconclusive: selection did not cover the loaded rows")
  await page.keyboard.press("Control+C")
  if (
    (await page.evaluate(() => navigator.clipboard.readText())) !== before.text
  )
    throw new Error("Initial native copy did not match the selection")
  const visited = new Set<string>()
  let maximum = 0
  for (let index = 0; index < 30; index++) {
    await page.mouse.wheel(0, -500)
    await page.waitForTimeout(100)
    const overlays = await page
      .locator("[data-virtual-selection-overlay]")
      .evaluateAll((nodes) =>
        nodes.map(
          (node) => node.getAttribute("data-virtual-selection-overlay")!
        )
      )
    overlays.forEach((key) => visited.add(key))
    maximum = Math.max(maximum, overlays.length)
  }
  const after = await page.evaluate(() => document.getSelection()?.toString())
  await page.keyboard.press("Control+C")
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  console.log(
    JSON.stringify({
      rows: before.rows,
      visited: visited.size,
      maximum,
      selectionRetained: after === before.text,
      copyRetained: copied === before.text,
    })
  )
  if (visited.size < 25)
    throw new Error("Inconclusive: sweep did not visit enough turns")
  if (maximum > 25) throw new Error("Selected offscreen overlays accumulated")
  if (after !== before.text || copied !== before.text)
    throw new Error("Selection or copied text changed during the sweep")
} finally {
  await browser.close()
}
