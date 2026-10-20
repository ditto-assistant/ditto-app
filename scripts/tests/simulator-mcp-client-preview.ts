import { chromium } from "playwright"
import assert from "node:assert/strict"

const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  })
  await page.goto(process.env.SIMULATOR_URL ?? "http://127.0.0.1:3887")
  await page.waitForFunction(() => !!window.__dittoSimulator)
  await page.evaluate(async () => {
    await window.__dittoSimulator!.setFlags({
      mcp_thread_cleanup: true,
      mcp_auto_routing: true,
    })
    window.__dittoSimulator!.openSettingsTab("mcp")
  })
  const preview = page.getByRole("region", {
    name: "Client reorganization preview",
  })
  await preview
    .getByRole("button", { name: "Preview client organization" })
    .click()
  await preview
    .getByRole("status")
    .filter({ hasText: "Memories inspected: 0. No changes applied." })
    .waitFor()
  assert.equal(
    await preview.getByRole("button", { name: /apply|approve/i }).count(),
    0
  )
  await page.screenshot({ path: ".tmp/mcp-client-preview.png", fullPage: true })
  console.log(
    "PASS: MCP client preview completed in the browser; no apply action exists."
  )
} finally {
  await browser.close()
}
