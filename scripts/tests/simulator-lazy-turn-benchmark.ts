/** Compare the same simulator build with ?lazyTurns=0 and ?lazyTurns=1. */
import { chromium } from "playwright"
import { pair } from "./feedRenderFixtures"

const url =
  process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/?scenario=large-account"
const lazy = new URL(url).searchParams.get("lazyTurns") === "1"
const variant = lazy ? "candidate" : "control"
if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname))
  throw new Error("Local simulator only")
const paragraphs = Array.from({ length: 406 }, (_, i) => {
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
const answer = [paragraphs, equations, quotes, blocks].join("\n\n")
const rowCount = Number(process.env.ROW_COUNT ?? "5")
const expectedMounted = lazy ? 1 : rowCount
const items = Array.from({ length: rowCount }, (_, i) => ({
  ...pair(
    `synthetic-rich-${i}`,
    `Synthetic question ${i}`,
    answer.replaceAll("Synthetic paragraph ", `Synthetic turn ${i} paragraph `)
  ),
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
const page = await browser.newPage({
  viewport: { width: 412, height: 915 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 1,
})
const cdp = await page.context().newCDPSession(page)
await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 })
await page.addInitScript(() => {
  const probe = { keys: [] as object[], longTasks: [] as object[] }
  ;(window as any).__mdProbe = probe
  new PerformanceObserver((list) => {
    probe.longTasks.push(
      ...list
        .getEntries()
        .map((x) => ({ startTime: x.startTime, duration: x.duration }))
    )
  }).observe({ type: "longtask", buffered: true })
  new PerformanceObserver((list) => {
    probe.keys.push(
      ...list
        .getEntries()
        .filter((x) => x.name === "keydown")
        .map((x) => {
          const e = x as PerformanceEventTiming
          return {
            startTime: e.startTime,
            processingStart: e.processingStart,
            processingEnd: e.processingEnd,
            duration: e.duration,
            interactionId: e.interactionId,
            target: (e.target as Element | null)?.tagName ?? null,
          }
        })
    )
  }).observe({
    type: "event",
    durationThreshold: 16,
  } as PerformanceObserverInit)
})
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const pressShift = async () => {
  await cdp.send("Input.dispatchKeyEvent", {
    type: "rawKeyDown",
    key: "Shift",
    code: "ShiftLeft",
    windowsVirtualKeyCode: 16,
  })
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Shift",
    code: "ShiftLeft",
    windowsVirtualKeyCode: 16,
  })
}
const waitPaint = () =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  )
const readState = () =>
  page.evaluate(async () => {
    const rows = [
      ...document.querySelectorAll(".message-pair[data-message-id]"),
    ]
    const contents = [
      ...document.querySelectorAll(".message-pair .markdown-content"),
    ].filter((x) => x.textContent?.includes("Synthetic turn "))
    const digest = async (value: string) =>
      Array.from(
        new Uint8Array(
          await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))
        )
      )
        .map((x) => x.toString(16).padStart(2, "0"))
        .join("")
    return {
      rows: rows.length,
      placeholders: document.querySelectorAll("[data-lazy-turn=placeholder]")
        .length,
      nodes: document.querySelectorAll("*").length,
      richBlocks: contents.length,
      hashes: (
        await Promise.all(contents.map((x) => digest(x.innerHTML)))
      ).sort(),
      math: document.querySelectorAll(".message-pair .katex").length,
      links: document.querySelectorAll(".message-pair a").length,
      inlineCode: document.querySelectorAll(
        ".message-pair .inline-code-container"
      ).length,
      draft:
        (
          document.querySelector(
            '[data-testid="chat-composer-textarea"]'
          ) as HTMLTextAreaElement | null
        )?.value ?? null,
    }
  })
try {
  await page.goto(url, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(
    () => !!(window as any).__dittoSimulator?.seedFeedFixture,
    undefined,
    { timeout: 90_000 }
  )
  const id = await page.evaluate(
    (rows) =>
      (window as any).__dittoSimulator.seedFeedFixture(
        "Synthetic complex inference",
        rows
      ),
    items
  )
  await page.evaluate(
    (thread) => (window as any).__dittoSimulator.openThread(thread),
    id
  )
  await page.waitForFunction(
    (n) => document.querySelectorAll(".message-pair .katex").length >= 21 * n,
    expectedMounted,
    { timeout: 120_000 }
  )
  const composer = page.getByTestId("chat-composer-textarea")
  await composer.fill("synthetic draft retained")
  const warm = await readState()
  if (
    warm.rows !== rowCount ||
    warm.richBlocks !== expectedMounted ||
    warm.math < 21 * expectedMounted ||
    warm.links !== 406 * expectedMounted ||
    warm.inlineCode !== 156 * expectedMounted
  )
    throw new Error(`Warm fixture incomplete: ${JSON.stringify(warm)}`)
  await page.evaluate(() => (window as any).__dittoSimulator.openMainThread())
  const mainComposer = page.getByTestId("chat-composer-textarea")
  await mainComposer.waitFor({ state: "visible", timeout: 60_000 })
  await mainComposer.click()
  await page.evaluate(() => {
    const p = (window as any).__mdProbe
    p.keys = []
    p.longTasks = []
    setTimeout(() => {
      const until = performance.now() + 500
      while (performance.now() < until) {}
    }, 100)
  })
  await delay(180)
  await pressShift()
  await waitPaint()
  await page.waitForFunction(
    () => (window as any).__mdProbe.keys.length > 0,
    undefined,
    { timeout: 10_000 }
  )
  const selfTest = await page.evaluate(() => (window as any).__mdProbe)
  if (
    !selfTest.longTasks.some((t: any) => t.duration >= 400) ||
    !selfTest.keys.some((e: any) => e.duration >= 16)
  )
    throw new Error(
      `Event timing self-test failed: ${JSON.stringify(selfTest)}`
    )
  await page.evaluate(() => {
    const p = (window as any).__mdProbe
    p.keys = []
    p.longTasks = []
  })
  const started = Date.now()
  const opening = page.evaluate(
    (thread) => (window as any).__dittoSimulator.openThread(thread),
    id
  )
  await delay(Number(process.env.INPUT_DELAY_MS ?? 100))
  await pressShift()
  await opening
  await page.waitForFunction(
    (n) => document.querySelectorAll(".message-pair .katex").length >= 21 * n,
    expectedMounted,
    { timeout: 120_000 }
  )
  await waitPaint()
  await delay(300)
  const wallMs = Date.now() - started
  const events = await page.evaluate(() => {
    const p = (window as any).__mdProbe
    return {
      keys: p.keys,
      longTasks: p.longTasks,
    }
  })
  const after = await readState()
  if (
    after.rows !== rowCount ||
    after.richBlocks !== expectedMounted ||
    after.math !== warm.math ||
    after.links !== warm.links ||
    after.inlineCode !== warm.inlineCode ||
    JSON.stringify(after.hashes) !== JSON.stringify(warm.hashes)
  )
    throw new Error(
      `Rendered HTML mismatch: ${JSON.stringify({ warm, after })}`
    )
  if (after.draft !== "synthetic draft retained")
    throw new Error(`Draft not retained: ${JSON.stringify(after.draft)}`)
  console.log(
    JSON.stringify({
      variant,
      lazy,
      placeholders: after.placeholders,
      cpu: 4,
      rows: after.rows,
      nodes: after.nodes,
      inputCharsPerTurn: answer.length,
      htmlIdentical: true,
      htmlHashes: after.hashes,
      draftRetained: true,
      selfTestPassed: true,
      wallMs,
      keys: events.keys,
      longTasks: events.longTasks,
    })
  )
} finally {
  await browser.close()
}
