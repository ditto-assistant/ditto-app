import { chromium } from "playwright"
import { pair } from "./feedRenderFixtures"
import { writeFile } from "node:fs/promises"

// Synthetic only: the shape approximates counts observed in a real large turn;
// no conversation text or account data is included. Run against a local or
// forwarded simulator, e.g. RICH_TURNS=5 bun scripts/tests/simulator-complex-feed-probe.ts.
const url =
  process.env.SIMULATOR_URL ?? "http://127.0.0.1:25628/?scenario=large-account"
const endpoint = new URL(url)
if (!["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname))
  throw new Error("This probe must target a local or forwarded simulator")
const count = Number(process.env.RICH_TURNS ?? "1")
if (!Number.isInteger(count) || count < 1 || count > 50)
  throw new Error("RICH_TURNS must be an integer between 1 and 50")
const text = Array.from({ length: 406 }, (_, i) => {
  const inline = i < 156 ? ` \`synthetic_identifier_${i}\`` : ""
  return `Synthetic paragraph ${i}: [reference ${i}](https://example.invalid/${i})${inline}. ${"A synthetic sentence for measurement. ".repeat(3)}`
}).join("\n\n")
const equations = Array.from(
  { length: 21 },
  () =>
    `$$${Array.from({ length: 40 }, (_, j) => (j && j % 3 === 0 ? "+x" : "x")).join("")}$$`
).join("\n\n")
const quotes = Array.from(
  { length: 14 },
  (_, i) => `> Synthetic quote ${i}`
).join("\n\n")
const blocks = Array.from(
  { length: 3 },
  (_, i) => `\`\`\`ts\nconst synthetic${i} = ${i}\n\`\`\``
).join("\n\n")
const answer = [text, equations, quotes, blocks].join("\n\n")
const answerForTurn = (i: number) =>
  answer.replaceAll("Synthetic paragraph ", `Synthetic turn ${i} paragraph `)
const items = Array.from({ length: count }, (_, i) => ({
  ...pair(`synthetic-rich-${i}`, `Synthetic question ${i}`, answerForTurn(i)),
  timestamp: new Date(Date.UTC(2026, 9, 30, 12) - i * 60_000).toISOString(),
  sourceContext: JSON.stringify({
    v: 1,
    kind: "tool_round",
    model: "Synthetic",
    requestedModel: "synthetic",
    api: "anthropic",
    traceId: `synthetic-${i}`,
    sessionId: "synthetic",
  }),
}))
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROME_PATH,
  args: ["--no-sandbox"],
})
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
const cdp = await page.context().newCDPSession(page)
await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 })
await page.addInitScript(() => {
  const longTasks: number[] = []
  ;(window as unknown as { __complexLongTasks: number[] }).__complexLongTasks =
    longTasks
  new PerformanceObserver((list) =>
    longTasks.push(...list.getEntries().map((e) => e.duration))
  ).observe({ type: "longtask", buffered: true })
})
try {
  await page.goto(url, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(
    () => !!window.__dittoSimulator?.seedFeedFixture,
    undefined,
    { timeout: 60_000 }
  )
  const id = await page.evaluate(
    (rows) =>
      window.__dittoSimulator!.seedFeedFixture(
        "Synthetic complex inference",
        rows
      ),
    items
  )
  if (process.env.PROFILE_OUTPUT) {
    await cdp.send("Profiler.enable")
    await cdp.send("Profiler.start")
  }
  const started = Date.now()
  await page.evaluate(
    (thread) => window.__dittoSimulator!.openThread(thread),
    id
  )
  await page.waitForSelector(".message-pair[data-message-id]", {
    timeout: 90_000,
  })
  const firstRowsWallMs = Date.now() - started
  if (process.env.PROFILE_OUTPUT) {
    const { profile } = await cdp.send("Profiler.stop")
    await writeFile(process.env.PROFILE_OUTPUT, JSON.stringify(profile))
    console.log(
      JSON.stringify({
        profile: process.env.PROFILE_OUTPUT,
        samples: profile.samples?.length,
      })
    )
  }
  console.log(
    JSON.stringify({
      inputCharsFirstTurn: answerForTurn(0).length,
      richTurns: count,
      firstRowsWallMs,
    })
  )
  for (let i = 0; i < 3; i++) {
    const before = await page.locator(".message-pair[data-message-id]").count()
    const scroll = page.locator(".messages-scroll-view")
    const box = await scroll.boundingBox()
    if (!box) throw new Error("Missing scroller")
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.wheel(0, -5_000_000)
    const older = page.getByTestId("header-load-older-messages")
    if (!(await older.isVisible())) break
    const then = Date.now()
    await older.click({ timeout: 90_000 })
    await page.waitForFunction(
      ({ before }) =>
        document.querySelectorAll(".message-pair[data-message-id]").length >
        before,
      { before },
      { timeout: 90_000 }
    )
    console.log(
      JSON.stringify({
        page: i + 1,
        rows: await page.locator(".message-pair[data-message-id]").count(),
        wallMs: Date.now() - then,
      })
    )
  }
  await page.waitForFunction(
    () => {
      const rows = document.querySelectorAll(
        ".message-pair[data-message-id]"
      ).length
      return (
        rows > 0 &&
        document.querySelectorAll(".message-pair .katex").length >= rows * 21
      )
    },
    undefined,
    { timeout: 90_000 }
  )
  const stats = await page.evaluate(() => {
    const row = document.querySelector(".message-pair")
    const tags: Record<string, number> = {}
    row?.querySelectorAll("*").forEach((e) => {
      const tag = e.tagName.toLowerCase()
      tags[tag] = (tags[tag] ?? 0) + 1
    })
    return {
      rows: document.querySelectorAll(".message-pair[data-message-id]").length,
      nodes: document.querySelectorAll("*").length,
      rowNodes: row?.querySelectorAll("*").length,
      tags,
      math: document.querySelectorAll(".katex").length,
      mathIdentifiers: document.querySelectorAll(".message-pair mi").length,
      links: document.querySelectorAll(".message-pair a").length,
      inlineCode: document.querySelectorAll(".inline-code-container").length,
      maxLongTask: Math.max(
        0,
        ...(window as unknown as { __complexLongTasks: number[] })
          .__complexLongTasks
      ),
    }
  })
  if (
    stats.rows < Math.min(count, 5) ||
    stats.inlineCode !== stats.rows * 156 ||
    stats.links !== stats.rows * 406
  )
    throw new Error(`Incomplete rich fixture: ${JSON.stringify(stats)}`)
  console.log(JSON.stringify({ stats }))
} finally {
  await browser.close()
}
