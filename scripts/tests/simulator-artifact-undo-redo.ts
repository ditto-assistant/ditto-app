#!/usr/bin/env bun
/**
 * Smoke test: simulator Files editor undo-to-empty keeps redo available.
 * Requires `bun run simulator --host 127.0.0.1` on :3000 unless SIMULATOR_URL is set.
 */
import { chromium } from "playwright"

async function main() {
  const url = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3000/"
  const executablePath = process.env.PLAYWRIGHT_CHROME_PATH
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
  })
  const page = await browser.newPage({
    viewport: { width: 1600, height: 1000 },
  })

  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 })
  await page.getByText("Files", { exact: true }).click()
  await page.getByRole("button", { name: "New doc" }).click()

  const pathInput = page.getByLabel("New document path")
  await pathInput.waitFor({ timeout: 10_000 })
  await pathInput.fill(`qa/undo-redo-${Date.now()}.md`)
  await pathInput.press("Enter")

  const editor = page.locator('[contenteditable="true"]').first()
  await editor.waitFor({ timeout: 15_000 })
  await page.keyboard.type("redo should survive empty undo")

  await page.waitForTimeout(1_100)
  await page.locator('button[aria-label^="Undo"]').click()
  await page.waitForTimeout(250)

  const redoButton = page.locator('button[aria-label^="Redo"]')
  if (!(await redoButton.isEnabled())) {
    console.error("FAIL: redo is disabled after undoing to an empty document.")
    process.exitCode = 1
    await browser.close()
    return
  }

  await redoButton.click()
  await page.waitForTimeout(1_000)

  const content = await editor.evaluate((node) => node.textContent ?? "")
  const bodyText = await page.locator("body").innerText()
  if (!content.includes("redo should survive empty undo")) {
    console.error(`FAIL: redo did not restore content. Got: ${content}`)
    console.error(bodyText.slice(0, 1000))
    process.exitCode = 1
    await browser.close()
    return
  }

  console.log("PASS: undo-to-empty keeps redo enabled and restores content.")
  await browser.close()
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
