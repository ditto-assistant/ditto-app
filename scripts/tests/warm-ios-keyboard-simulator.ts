import { devices, webkit } from "playwright"

// Allow Vite's first-use dependency optimization and HMR reloads to finish
// before the launch probes block HMR to measure an uninterrupted app launch.
const browser = await webkit.launch({ headless: true })
try {
  const page = await browser.newPage(devices["iPhone 13"])
  page.on("pageerror", (error) => console.error(error))
  page.on("requestfailed", (request) =>
    console.error(`${request.url()}: ${request.failure()?.errorText}`)
  )
  await page.addInitScript(() => {
    Object.assign(window, { CapacitorCustomPlatform: { name: "ios" } })
  })
  // A cold Linux runner can spend more than 30 seconds optimizing modules.
  // Navigation only needs the document; composer readiness below proves that
  // the application finished loading after any optimizer-driven reloads.
  await page.goto(process.env.SIMULATOR_URL!, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  })
  await page.locator(".composer-message-box-row textarea").waitFor({
    state: "visible",
    timeout: 60_000,
  })
  await page.waitForLoadState("networkidle", { timeout: 60_000 })
  console.log("Native iOS simulator dependencies ready")
} finally {
  await browser.close()
}
