import { chromium } from "playwright"

// Requires the dual-large-accounts fixture from ditto-app#3906. This probe
// only operates on a local simulator, never an authenticated preview or prod.
const url = new URL(process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/")
if (!["localhost", "127.0.0.1"].includes(url.hostname))
  throw new Error("Simulator only")
url.searchParams.set("scenario", "dual-large-accounts")
url.searchParams.set("simLatency", "300")
url.searchParams.set("simTiming", "1")

type Entry = { name: string; start: number; duration: number }
type Simulator = {
  openFilesSurface: () => void
  openSettingsTab: (tab: string) => void
  clearMockTimings: () => void
  mockTimings: () => Array<{ kind: string; start: number; duration: number }>
  dualLargeAccountSummary: () => {
    activeUID: string
    activePrefixes: string[]
    accounts: Array<{ uid: string; agents: number; chats: number }>
  }
}
type BenchWindow = {
  __dittoSimulator?: Simulator
  __switchProfile: { tasks: Entry[]; events: Entry[] }
}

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
    const state: BenchWindow["__switchProfile"] = ((
      window as unknown as BenchWindow
    ).__switchProfile = {
      tasks: [],
      events: [],
    })
    const entry = (item: PerformanceEntry): Entry => ({
      name: item.name,
      start: item.startTime,
      duration: item.duration,
    })
    new PerformanceObserver((list) =>
      state.tasks.push(...list.getEntries().map(entry))
    ).observe({
      type: "longtask",
      buffered: true,
    })
    new PerformanceObserver((list) =>
      state.events.push(...list.getEntries().map(entry))
    ).observe({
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
    () =>
      !!(window as unknown as BenchWindow).__dittoSimulator
        ?.dualLargeAccountSummary,
    undefined,
    { timeout: 90_000 }
  )
  if (process.env.WARM_FILES === "1") {
    await page.evaluate(() =>
      (window as unknown as BenchWindow).__dittoSimulator!.openFilesSurface()
    )
    await page
      .locator(".files-surface")
      .waitFor({ state: "visible", timeout: 90_000 })
    await page.getByRole("button", { name: /Filter and sort files\./ }).click()
    await page
      .getByRole("radio", { name: "atlas agent 001", exact: true })
      .waitFor({
        state: "attached",
        timeout: 90_000,
      })
    await page.keyboard.press("Escape")
  }
  await page.evaluate(() =>
    (window as unknown as BenchWindow).__dittoSimulator!.openSettingsTab(
      "general"
    )
  )
  await page
    .getByRole("button", { name: /Switch account\. Current account/ })
    .click()
  const target = page.getByRole("menuitem", {
    name: "Switch to Boreal Test Account",
  })
  await target.waitFor()
  await page.waitForTimeout(1000)
  const start = await page.evaluate(() => {
    ;(window as unknown as BenchWindow).__dittoSimulator!.clearMockTimings()
    return performance.now()
  })
  await cdp.send("Profiler.enable")
  await cdp.send("Profiler.start")
  const wallStart = performance.now()
  await target.click({ timeout: 90_000 })
  await page
    .getByRole("button", { name: /Current account: Boreal Test Account/ })
    .waitFor({ timeout: 90_000 })
  const switchWallMs = performance.now() - wallStart
  await page.waitForTimeout(3000)
  const { profile } = await cdp.send("Profiler.stop")
  if (!profile.samples?.length || !profile.timeDeltas?.length)
    throw new Error("The CPU profiler returned no samples")
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]))
  let retrySampleMs = 0
  for (let i = 0; i < (profile.samples?.length ?? 0); i++) {
    if (
      nodes.get(profile.samples![i]!)?.callFrame.functionName === "retryReaches"
    )
      retrySampleMs += (profile.timeDeltas?.[i] ?? 0) / 1000
  }
  const result = await page.evaluate((since) => {
    const win = window as unknown as BenchWindow
    return {
      account: win.__dittoSimulator!.dualLargeAccountSummary(),
      mockTimings: win.__dittoSimulator!.mockTimings(),
      events: win.__switchProfile.events.filter(
        (event) => event.start >= since && event.name === "click"
      ),
      tasks: win.__switchProfile.tasks.filter((task) => task.start >= since),
    }
  }, start)
  if (
    result.account.activeUID !== "sim-user-002" ||
    result.account.activePrefixes.join() !== "boreal" ||
    result.account.accounts.length !== 2 ||
    result.account.accounts.some(
      (account) => account.agents !== 1000 || account.chats !== 10000
    )
  )
    throw new Error(
      `Unexpected active mock data: ${JSON.stringify(result.account)}`
    )
  if (errors.length)
    throw new Error(`Browser errors: ${JSON.stringify(errors)}`)
  console.log(
    JSON.stringify({
      viewport: "412x915",
      cpuThrottle: 4,
      warmFiles: process.env.WARM_FILES === "1",
      switchWallMs,
      retrySampleMs,
      ...result,
    })
  )
} finally {
  await browser.close()
}
