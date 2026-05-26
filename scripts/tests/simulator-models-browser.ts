#!/usr/bin/env bun
/**
 * Verifies Settings → Models shows the full OpenRouter catalog in simulator mode.
 * Requires: bun run simulator (http://127.0.0.1:3000)
 */
import { chromium } from "playwright"

const BASE_URL = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3000"

async function acceptTermsIfNeeded(page: import("playwright").Page) {
  const accept = page.getByRole("button", { name: "Accept" })
  if (!(await accept.isVisible({ timeout: 5000 }).catch(() => false))) {
    return
  }

  await page.getByLabel(/18 years old/i).check()
  await accept.waitFor({ state: "visible", timeout: 5000 })
  await page.waitForFunction(
    () => {
      const button = Array.from(document.querySelectorAll("button")).find(
        (el) => el.textContent?.trim() === "Accept"
      )
      return button instanceof HTMLButtonElement && !button.disabled
    },
    undefined,
    { timeout: 5000 }
  )
  await accept.click()
  await accept.waitFor({ state: "hidden", timeout: 10000 }).catch(() => {})
  await page.waitForTimeout(1000)
}

async function openSettingsModels(page: import("playwright").Page) {
  await page.addInitScript(() => {
    localStorage.setItem("settings:lastTab", "models")
  })

  const url = new URL(BASE_URL)
  url.searchParams.set("skipTos", "1")
  await page.goto(url.toString(), { waitUntil: "networkidle" })
  await acceptTermsIfNeeded(page)

  const settingsEntry = page
    .getByRole("button", { name: /^Settings$/i })
    .or(page.getByRole("link", { name: /^Settings$/i }))
    .or(page.getByText("Settings", { exact: true }))
  await settingsEntry.first().click()
  await page.waitForTimeout(1500)

  const modelsTab = page
    .locator("aside")
    .getByRole("button", { name: "Models" })
  if (await modelsTab.isVisible({ timeout: 5000 }).catch(() => false)) {
    await modelsTab.click()
  }

  await page.getByPlaceholder("Search models").waitFor({
    state: "visible",
    timeout: 20000,
  })
  await page.waitForTimeout(5000)
}

async function main() {
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage()

  await openSettingsModels(page)

  const bodyText = await page.locator("body").innerText()
  const hasGemma = bodyText.includes("Gemma")
  const hasClaudeSonnet = bodyText.includes("Claude Sonnet")
  const hasLlama = bodyText.includes("Llama")
  const hasGptMini = bodyText.includes("GPT-5.4 Mini")
  const hasGpt55 = bodyText.includes("GPT-5.5")

  console.log("Visible catalog checks:", {
    hasGemma,
    hasClaudeSonnet,
    hasLlama,
    hasGptMini,
    hasGpt55,
  })

  if (!hasGemma || !hasClaudeSonnet || !hasLlama || !hasGptMini || !hasGpt55) {
    await page.screenshot({ path: "/tmp/sim-models-fail.png", fullPage: true })
    throw new Error(
      "Settings → Models should list the full OpenRouter catalog, not only Ditto picks"
    )
  }

  const modelRows = await page.locator("[data-testid='model-row']").count()
  if (modelRows !== 5) {
    throw new Error(
      `Expected five models in the synced OpenRouter catalog, found ${modelRows}`
    )
  }

  await browser.close()
  console.log("✓ Settings → Models shows full OpenRouter catalog")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
