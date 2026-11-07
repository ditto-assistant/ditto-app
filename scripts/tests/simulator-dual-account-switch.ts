import { chromium } from "playwright"

// Run against a built simulator, not a production or preview account.
const url = new URL(process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/")
if (!["localhost", "127.0.0.1"].includes(url.hostname))
  throw new Error("Simulator only")
url.searchParams.set("scenario", "dual-large-accounts")
url.searchParams.set("simLatency", "300")
url.searchParams.set("simTiming", "1")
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
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 })
  await page.addInitScript(() => {
    ;(window as any).__switchEvents = []
    new PerformanceObserver((list) => {
      ;(window as any).__switchEvents.push(
        ...list.getEntries().map((entry) => ({
          name: entry.name,
          start: entry.startTime,
          duration: entry.duration,
        }))
      )
    }).observe({
      type: "event",
      buffered: true,
      durationThreshold: 16,
    } as PerformanceObserverInit)
  })
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.goto(url.toString(), {
    waitUntil: "domcontentloaded",
    timeout: 90_000,
  })
  await page.waitForFunction(
    () => !!window.__dittoSimulator?.dualLargeAccountSummary,
    null,
    { timeout: 90_000 }
  )
  const initial = await page.evaluate(() =>
    window.__dittoSimulator!.dualLargeAccountSummary()
  )
  if (
    initial.accounts.length !== 2 ||
    initial.accounts.some((a) => a.agents !== 1000 || a.chats !== 10000)
  )
    throw new Error(
      `Unexpected generated account sizes: ${JSON.stringify(initial)}`
    )
  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("general"))

  for (const [name, uid, prefix] of [
    ["Boreal Test Account", "sim-user-002", "boreal"],
    ["Maya Rivera", "sim-user-001", "atlas"],
  ]) {
    await page
      .getByRole("button", { name: /Switch account\. Current account/ })
      .click()
    const target = page.getByRole("menuitem", { name: `Switch to ${name}` })
    await target.waitFor()
    await page.waitForTimeout(1000)
    const start = await page.evaluate(() => {
      window.__dittoSimulator!.clearMockTimings()
      return performance.now()
    })
    await target.click({ timeout: 90_000 })
    await page
      .getByRole("button", { name: `Switch account. Current account: ${name}` })
      .waitFor({ timeout: 90_000 })
    await page.waitForTimeout(1500)
    const result = await page.evaluate(
      (since) => ({
        account: window.__dittoSimulator!.dualLargeAccountSummary(),
        events: (
          (window as any).__switchEvents as {
            name: string
            start: number
            duration: number
          }[]
        ).filter((event) => event.start >= since),
        mockTimings: window.__dittoSimulator!.mockTimings(),
        nodes: document.querySelectorAll("*").length,
      }),
      start
    )
    if (
      result.account.activeUID !== uid ||
      result.account.activePrefixes.join() !== prefix
    )
      throw new Error(
        `Wrong active account data: ${JSON.stringify(result.account)}`
      )
    console.log(
      JSON.stringify({ name, cpuThrottle: 4, viewport: "412x915", ...result })
    )
  }
  await page.evaluate(() =>
    window.__dittoSimulator!.generateDualLargeAccounts({
      agentCount: 7,
      chatCount: 30,
      todayCount: 8,
    })
  )
  const regenerated = await page.evaluate(() =>
    window.__dittoSimulator!.dualLargeAccountSummary()
  )
  if (
    regenerated.accounts.some((a) => a.agents !== 7 || a.chats !== 30) ||
    regenerated.activePrefixes.join() !== "atlas"
  )
    throw new Error(
      `Programmatic regeneration failed: ${JSON.stringify(regenerated)}`
    )
  if (errors.length)
    throw new Error(`Browser errors: ${JSON.stringify(errors)}`)
} finally {
  await browser.close()
}
