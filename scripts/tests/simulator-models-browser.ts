#!/usr/bin/env bun
/**
 * Verifies Settings → Models shows the unified model picker (full catalog, no
 * provider tabs or Ditto Picks) in simulator mode and keeps scroll on select.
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
  const hasLuna = bodyText.includes("GPT-5.6 Luna")
  const hasGpt55 = bodyText.includes("GPT-5.5")

  console.log("Visible catalog checks:", {
    hasGemma,
    hasClaudeSonnet,
    hasLlama,
    hasLuna,
    hasGpt55,
  })

  if (!hasGemma || !hasClaudeSonnet || !hasLlama || !hasLuna || !hasGpt55) {
    await page.screenshot({ path: "/tmp/sim-models-fail.png", fullPage: true })
    throw new Error(
      "Settings → Models should list the full OpenRouter catalog, not only Ditto picks"
    )
  }

  // The unified picker shows one flat family list merged from every enabled
  // catalog; the synced OpenRouter catalog alone contributes five families.
  const modelRows = await page.locator("[data-testid='model-row']").count()
  if (modelRows < 5) {
    throw new Error(
      `Expected at least five model rows in the unified picker, found ${modelRows}`
    )
  }

  // The unified picker has no provider tabs or Ditto Picks rail.
  const providerTabs = await page
    .locator("[data-provider-catalog-scroll='true']")
    .count()
  if (providerTabs !== 0) {
    throw new Error(
      "Provider catalog tabs should be gone from Settings → Models"
    )
  }
  if (bodyText.includes("Ditto Picks")) {
    throw new Error("Ditto Picks should be gone from Settings → Models")
  }

  // Selecting a model must not reset the list scroll position.
  const scrollProbe = await page.evaluate(async () => {
    const list = document.querySelector<HTMLElement>(
      "[data-model-list-scroll='true']"
    )
    const rows = Array.from(
      document.querySelectorAll<HTMLElement>("[data-testid='model-row']")
    )
    if (!list || rows.length < 3) return { error: "list not ready" }
    list.scrollTop = Math.max(0, list.scrollHeight - list.clientHeight)
    // Let the scroll event land (as a real wheel/touch scroll would) so the
    // scroll-reset guard has remembered the position before we click.
    await new Promise((resolve) => setTimeout(resolve, 250))
    const before = list.scrollTop
    const target = rows[rows.length - 1]
    target.querySelector<HTMLButtonElement>("button[data-model-name]")?.click()
    // A query refetch under the Settings Suspense boundary can briefly detach
    // the surface (scrollTop clamps to 0); the scroll-reset guard restores the
    // position within a few frames, so poll instead of sampling once.
    let after = list.scrollTop
    const deadline = Date.now() + 1500
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100))
      after = list.scrollTop
      if (after === before) break
    }
    const sameNodes = Array.from(
      document.querySelectorAll<HTMLElement>("[data-testid='model-row']")
    ).every((row, index) => row === rows[index])
    return { before, after, sameNodes, selected: target.dataset.selected }
  })
  console.log("Scroll probe:", scrollProbe)
  if ("error" in scrollProbe) throw new Error(scrollProbe.error)
  if (scrollProbe.before > 0 && scrollProbe.after !== scrollProbe.before) {
    throw new Error(
      `Selecting a model reset the list scroll (${scrollProbe.before} → ${scrollProbe.after})`
    )
  }
  if (!scrollProbe.sameNodes) {
    throw new Error("Selecting a model re-created the model rows")
  }

  await browser.close()
  console.log("✓ Settings → Models shows full OpenRouter catalog")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
