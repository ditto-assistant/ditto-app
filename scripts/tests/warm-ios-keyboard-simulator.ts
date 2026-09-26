import { devices, webkit } from "playwright"

// Allow Vite's first-use dependency optimization and HMR reloads to finish
// before the launch probes block HMR to measure an uninterrupted app launch.
const browser = await webkit.launch({ headless: true })
try {
  const page = await browser.newPage(devices["iPhone 13"])
  await page.addInitScript(() => {
    Object.assign(window, { CapacitorCustomPlatform: { name: "ios" } })
  })
  await page.goto(process.env.SIMULATOR_URL!)
  await page.locator(".composer-message-box-row textarea").waitFor({
    state: "visible",
    timeout: 60_000,
  })
  await page.waitForLoadState("networkidle")
  console.log("Native iOS simulator dependencies ready")
} finally {
  await browser.close()
}
