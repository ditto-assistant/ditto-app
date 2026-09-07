#!/usr/bin/env bun
/**
 * Verifies Settings → Models shows the unified model picker (full catalog, no
 * provider tabs or Ditto Picks) in simulator mode and keeps scroll on select,
 * then opens the agent editor and checks its collapsible Model section mounts
 * the same picker in the compact variant.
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

  // Rows are families grouped by model maker (GPT-5.6) with the tiers as
  // pills (Luna); a single-tier family is titled by its model (Claude Sonnet
  // 4.6), so look for the family plus its pill or the model title.
  const bodyText = await page.locator("body").innerText()
  const hasGemma = bodyText.includes("Gemma")
  const hasClaudeSonnet =
    bodyText.includes("Claude Sonnet") ||
    (/Claude 4/.test(bodyText) && bodyText.includes("Sonnet"))
  const hasLlama = bodyText.includes("Llama")
  const hasLuna = bodyText.includes("GPT-5.6") && bodyText.includes("Luna")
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

  // Pills are tiers/variants only: inference providers never become pills,
  // and a model served by several providers collapses into one row.
  const pillTexts = await page
    .locator("[data-model-flavor]")
    .evaluateAll((els) => els.map((el) => el.textContent?.trim() ?? ""))
  const providerPills = pillTexts.filter((text) =>
    /^(Frontier|Confidential|Engy|OpenAI|OpenRouter|GM|Anthropic)$/.test(text)
  )
  if (providerPills.length > 0) {
    throw new Error(
      `Provider names rendered as pills: ${providerPills.join(", ")}`
    )
  }
  const lunaRows = await page
    .locator("[data-model-name='openai/gpt-5.6-luna']")
    .count()
  if (lunaRows !== 1) {
    throw new Error(
      `GPT-5.6 Luna should collapse into one row across providers, found ${lunaRows}`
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

  console.log("✓ Settings → Models shows full OpenRouter catalog")

  await checkAgentEditorModelSection(page)

  await browser.close()
}

/**
 * The agent editor (sidebar → New Agent) renders the compact ModelPicker
 * inside a collapsed "Model" section. Reaching the sidebar depends on the
 * simulator layout, so the step is skipped (not failed) when no New Agent
 * trigger is visible; once the editor is open the assertions are strict.
 */
async function checkAgentEditorModelSection(page: import("playwright").Page) {
  // Leave Settings so the sidebar is interactive again.
  await page.keyboard.press("Escape")
  await page.waitForTimeout(500)
  const closeSettings = page.getByRole("button", { name: /^(Close|Back)$/i })
  if (
    await closeSettings
      .first()
      .isVisible({ timeout: 1000 })
      .catch(() => false)
  ) {
    await closeSettings.first().click()
    await page.waitForTimeout(500)
  }

  const newAgent = page
    .getByRole("button", { name: /^New Agent$/i })
    .or(page.locator("button[title='New agent'], button[title='New Agent']"))
    .or(page.locator("[data-modal-return-focus-default='true']"))
  if (
    !(await newAgent
      .first()
      .isVisible({ timeout: 5000 })
      .catch(() => false))
  ) {
    await page.screenshot({ path: "/tmp/sim-agent-editor-skip.png" })
    console.log(
      "· Skipping agent editor check: no New Agent trigger visible in the simulator layout"
    )
    return
  }
  await newAgent.first().click()

  const section = page.locator("[data-testid='agent-model-section']")
  await section.waitFor({ state: "visible", timeout: 10000 })
  const toggle = section.getByRole("button", { name: /^Model/ })
  if ((await toggle.getAttribute("aria-expanded")) !== "false") {
    throw new Error("Agent editor Model section should start collapsed")
  }
  if ((await section.locator("[data-model-picker]").count()) !== 0) {
    throw new Error("Agent editor should not mount the picker while collapsed")
  }
  const summary = await section
    .locator("[data-testid='agent-model-summary']")
    .innerText()
  console.log("Agent editor model summary:", summary)
  if (!summary.trim()) {
    throw new Error("Agent editor should summarise the inherited Main model")
  }

  await toggle.click()
  const picker = section.locator("[data-model-picker='compact']")
  await picker.waitFor({ state: "visible", timeout: 10000 })
  await section.getByPlaceholder("Search models").waitFor({
    state: "visible",
    timeout: 10000,
  })
  await page.waitForFunction(
    () =>
      document.querySelectorAll(
        "[data-testid='agent-model-section'] [data-testid='model-row']"
      ).length >= 3,
    undefined,
    { timeout: 20000 }
  )
  const agentRows = await section.locator("[data-testid='model-row']").count()
  const hasRouting =
    (await section.locator("[data-routing-spectrum]").count()) > 0
  const hasFusion = (await section.locator("[data-fusion-toggle]").count()) > 0
  console.log("Agent editor picker:", { agentRows, hasRouting, hasFusion })
  if (!hasRouting || !hasFusion) {
    throw new Error(
      "Agent editor picker should expose the full feature set (routing, fusion)"
    )
  }

  // Picking a model is a local draft until the form is saved: the summary
  // follows the selection (nothing is persisted yet). Some catalog entries
  // gate selection behind a data-policy / expensive-model confirmation.
  const targetRow = section
    .locator("[data-testid='model-row']:not([data-selected])")
    .first()
  const targetButton = targetRow.locator("button[data-model-name]").first()
  const targetName = await targetButton.getAttribute("data-model-name")
  await targetButton.click()
  // isVisible does not wait; the Model Data Policy / expensive-model dialog
  // opens a frame after the click.
  const confirm = page.getByRole("button", { name: /^Use model$/i })
  const confirmShown = await confirm
    .waitFor({ state: "visible", timeout: 1500 })
    .then(() => true)
    .catch(() => false)
  if (confirmShown) {
    await confirm.click()
  }
  const summaryLocator = section.locator("[data-testid='agent-model-summary']")
  await page
    .waitForFunction(
      (expected) => {
        const text = document
          .querySelector("[data-testid='agent-model-summary']")
          ?.textContent?.trim()
        return !!text && !!expected && expected.endsWith(text)
      },
      targetName,
      { timeout: 5000 }
    )
    .catch(() => {})
  const summaryAfter = await summaryLocator.innerText()
  console.log("Agent editor draft:", { targetName, summaryAfter })
  if (targetName && !targetName.endsWith(summaryAfter.trim())) {
    await page.screenshot({ path: "/tmp/sim-agent-editor-fail.png" })
    throw new Error(
      `Agent editor summary should follow the draft selection (${targetName} vs ${summaryAfter})`
    )
  }
  await page.keyboard.press("Escape")
  console.log(
    "✓ Agent editor mounts the compact ModelPicker in its Model section"
  )
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
