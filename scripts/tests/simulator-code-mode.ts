#!/usr/bin/env bun
/**
 * Ditto Code mode (`/code`) against the simulator:
 *   bun run build:simulator && node --experimental-strip-types scripts/tests/start-simulator-preview.ts
 *   SIMULATOR_URL=<url> bun scripts/tests/simulator-code-mode.ts
 *
 * Covers the onboarding gate's states, repo grouping in the task panel, the
 * organize menu's one-list mode, and starting a task in a picked repository.
 */
import { strict as assert } from "node:assert"
import { chromium, type Page } from "playwright"

const BASE = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001"
const browser = await chromium.launch({ headless: true })

// Each state gets a fresh context: the app persists its query cache, so a
// reload would otherwise rehydrate the previous state's GitHub answer.
async function openCode(query: string): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  })
  const page = await context.newPage()
  await page.goto(`${BASE}/code?${query}`, { timeout: 300_000 })
  await page.waitForFunction(() => !!window.__dittoSimulator, null, {
    timeout: 300_000,
  })
  await page.evaluate(() => window.__dittoSimulator!.openCode())
  await page.locator('[data-main-surface="code"]').waitFor({ timeout: 60_000 })
  return page
}

/** Organize → Group tasks → <choice>. Kobalte submenus re-mount while they
 * animate in, so open by click and retry a transient miss. */
async function chooseGrouping(page: Page, choice: string): Promise<void> {
  const panel = page.locator('nav[aria-label="Code tasks"]')
  for (let attempt = 1; ; attempt++) {
    try {
      await panel.getByRole("button", { name: "Organize code tasks" }).click()
      await page.getByText("Group tasks").click()
      const item = page.getByRole("menuitemradio", { name: choice })
      await item.waitFor({ timeout: 5_000 })
      await page.waitForTimeout(300)
      await item.click({ timeout: 5_000 })
      return
    } catch (error) {
      if (attempt >= 3) throw error
      await page.keyboard.press("Escape")
      await page.keyboard.press("Escape")
    }
  }
}

try {
  // Gate: disconnected → Connect; uninstalled → Install; ready → no card.
  const disconnected = await openCode("simGitHub=disconnected&simCodeTasks=1")
  await disconnected.getByTestId("code-gate-connect").waitFor()
  assert(
    await disconnected.getByTestId("code-composer-start").isDisabled(),
    "Start must be disabled before GitHub is connected"
  )
  await disconnected.context().close()
  const uninstalled = await openCode("simGitHub=uninstalled&simCodeTasks=1")
  await uninstalled.getByTestId("code-gate-install").waitFor()
  await uninstalled.context().close()
  const page = await openCode("simGitHub=ready&simCodeTasks=1")
  await page.getByTestId("code-composer-input").waitFor()
  assert.equal(await page.getByTestId("code-gate-install").count(), 0)

  // Panel: tasks grouped by repository, the no-repo bucket last.
  const panel = page.locator('nav[aria-label="Code tasks"]')
  const repoKeys = await panel
    .locator("[data-repo-key]")
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("data-repo-key"))
    )
  assert.deepEqual(repoKeys.slice(0, 3), [
    "omniaura/ditto-app",
    "omniaura/backend",
    "omniaura/infra",
  ])
  assert.equal(repoKeys.at(-1), "__no-repo__")
  const appRows = panel.locator(
    '[data-repo-key="omniaura/ditto-app"] [data-code-task-id]'
  )
  assert.equal(
    await appRows.count(),
    3,
    "both spellings of ditto-app group together"
  )

  // Organize → One list flattens the groups; restore By repository.
  await chooseGrouping(page, "One list")
  await panel.locator('section[aria-label="All code tasks"]').waitFor()
  assert.equal(await panel.locator("[data-repo-key]").count(), 0)
  await chooseGrouping(page, "By repository")
  await panel.locator('[data-repo-key="omniaura/backend"]').waitFor()

  // Open a task, then go back.
  await appRows.first().click()
  await page.getByText("Add Code mode to the V2 shell").first().waitFor()
  await page.getByRole("button", { name: "Back to tasks", exact: true }).click()
  await page.getByTestId("code-composer-input").waitFor()

  // Start a task in a picked repository; it opens and lands in that group.
  await page.getByTestId("code-repo-picker").click()
  await page.getByRole("option", { name: /omniaura\/infra/ }).click()
  await page
    .getByTestId("code-composer-input")
    .fill("Add a smoke test for Caddy")
  await page.getByTestId("code-composer-start").click()
  await panel
    .locator(
      '[data-repo-key="omniaura/infra"] [data-code-task-id^="sim-created-"]'
    )
    .waitFor({ timeout: 30_000 })
  assert.equal(
    await page.getByTestId("code-composer-input").count(),
    0,
    "the started task replaces the start view"
  )
  console.log("PASS code mode: gate, grouping, organize, open, start")
} finally {
  await browser.close()
}
