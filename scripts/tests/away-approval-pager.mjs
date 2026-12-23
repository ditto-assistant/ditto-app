// Run after bun run build:simulator with node scripts/tests/away-approval-pager.mjs
import assert from "node:assert/strict"
import { chromium } from "playwright"
import { preview } from "vite"

const server = await preview({
  configFile: false,
  build: { outDir: "build" },
  preview: { host: "127.0.0.1", port: 0 },
})
const origin = "http://127.0.0.1:" + server.httpServer.address().port
const failures = []
let browser
try {
  browser = await chromium.launch()
  for (const width of [1210, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 844 },
      serviceWorkers: "block",
    })
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin
        ? route.continue()
        : route.abort()
    )
    await page.routeWebSocket(/.*/, (socket) => socket.close())
    // A compact receipt and a pending approval share one bottom-pinned feed.
    await page.addInitScript(() =>
      sessionStorage.setItem("sim-away-status-sim-away-1", "applied")
    )
    await page.goto(origin + "/chat?awayDigest=actions")
    const next = page.getByLabel("Next action", { exact: true })
    const previous = page.getByLabel("Previous action", { exact: true })
    const receipt = page.getByText("Run agent job", { exact: true })
    await receipt.waitFor()
    if (width === 390) {
      await page
        .getByText("Ditto", { exact: true })
        .filter({ visible: true })
        .first()
        .click()
    }
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    await page
      .getByRole("button", { name: "Next action", exact: true })
      .waitFor()
    await next.scrollIntoViewIfNeeded()
    const top = () => next.evaluate((el) => el.getBoundingClientRect().top)
    const initialTop = await top()
    for (const [arrow, content] of [
      [next, page.getByText("Example 2", { exact: true })],
      [previous, receipt],
    ]) {
      await arrow.click()
      await content.waitFor()
      const delta = (await top()) - initialTop
      if (Math.abs(delta) > 1)
        failures.push(`${width}: away pager moved ${delta}px`)
    }
    await page.close()
  }
  assert.deepEqual(failures, [])
} finally {
  await browser?.close()
  await server.close()
}
