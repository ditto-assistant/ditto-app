#!/usr/bin/env bun
/**
 * Browser probe for DITTO-1229: a reply that ends on a show_* card the backend
 * refused, with no repaired card and no prose after it, must not read as a
 * finished answer that says nothing.
 *
 *   SIMULATOR_URL=http://127.0.0.1:3019 bun scripts/tests/simulator-refused-view.ts
 *
 * Opens the seeded `sim-view-refused` thread. On the unfixed build the reply
 * is one step row labelled "Laid out a table" (a card that was never shown)
 * and nothing else: no answer, no reference. The fixed build labels the row
 * "Couldn't show this as a card" and shows a readable fallback carrying the
 * turn's error reference and a Send feedback button.
 *
 * SCREENSHOT=<path> saves the reply.
 */
import { chromium } from "playwright"

const url = process.env.SIMULATOR_URL
if (!url) throw new Error("SIMULATOR_URL is required")
const THREAD = "sim-view-refused"
const REF = "sim1229refusedviewref"

const browser = await chromium.launch()
const failures: string[] = []
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } })
  const pageErrors: string[] = []
  page.on("pageerror", (error) => pageErrors.push(String(error)))
  await page.goto(url)
  await page.locator("#main-content").waitFor()
  await page.waitForFunction(() => !!window.__dittoSimulator)
  await page.waitForTimeout(1500)
  await page.evaluate((id) => window.__dittoSimulator?.openThread(id), THREAD)
  await page
    .getByText("Put my flight options in a table.")
    .first()
    .waitFor({ timeout: 15000 })
  await page.waitForTimeout(1000)

  const fallback = page.locator('[data-testid="view-refused-fallback"]')
  const fallbackCount = await fallback.count()
  const fallbackText = fallbackCount
    ? ((await fallback.first().innerText()) ?? "")
    : ""
  const misleading = await page.getByText("Laid out a table").count()
  const repairTextShown = await page
    .getByText("call show_table again", { exact: false })
    .count()
  const feedbackButton = fallbackCount
    ? await fallback.getByRole("button", { name: "Send feedback" }).count()
    : 0
  console.log(
    JSON.stringify({
      fallbackCount,
      fallbackText,
      misleadingLabelCount: misleading,
      repairTextShown,
      feedbackButton,
    })
  )

  if (process.env.SCREENSHOT) {
    await page.screenshot({ path: process.env.SCREENSHOT })
  }

  if (fallbackCount !== 1) failures.push(`fallback shown ${fallbackCount}x`)
  if (!fallbackText.includes("Ditto couldn't show this answer as a card")) {
    failures.push("fallback does not say what happened")
  }
  if (!fallbackText.includes(`Reference: ${REF}`)) {
    failures.push("fallback does not carry the error reference")
  }
  if (feedbackButton !== 1) failures.push("no Send feedback button")
  if (misleading > 0)
    failures.push(`"Laid out a table" shown for a refused card`)
  if (repairTextShown > 0) failures.push("model-facing repair text is visible")
  if (pageErrors.length) failures.push(`page errors: ${pageErrors.join("; ")}`)
} finally {
  await browser.close()
}

if (failures.length) {
  console.log(`FAIL\n  ${failures.join("\n  ")}`)
  process.exit(1)
}
console.log("PASS")
