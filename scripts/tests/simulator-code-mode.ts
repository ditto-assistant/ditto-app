#!/usr/bin/env bun
/**
 * Ditto Code mode (`/code`) against the simulator:
 *   bun run build:simulator && node --experimental-strip-types scripts/tests/start-simulator-preview.ts
 *   SIMULATOR_URL=<url> bun scripts/tests/simulator-code-mode.ts
 *
 * Covers the onboarding gate's states, project grouping in the task panel,
 * the organize menu's one-list mode, starting a task from the chat composer in
 * a multi-repository workspace ("Where am I working?"), picking a project, and
 * renaming a project.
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
  // The chat composer is the new-task composer, even before GitHub: a
  // scratch task needs no repository.
  await disconnected.getByTestId("code-workspace-picker").waitFor()
  await disconnected.context().close()
  const uninstalled = await openCode("simGitHub=uninstalled&simCodeTasks=1")
  await uninstalled.getByTestId("code-gate-install").waitFor()
  await uninstalled.context().close()
  const page = await openCode("simGitHub=ready&simCodeTasks=1")
  const composer = page.getByTestId("chat-composer-textarea")
  await composer.waitFor()
  assert.equal(
    await composer.getAttribute("placeholder"),
    "What should Ditto Code do?"
  )
  assert.equal(
    await page.getByTestId("model-button-slot").count(),
    0,
    "the workspace chip replaces the model picker in Code"
  )
  assert.equal(await page.getByTestId("code-gate-install").count(), 0)

  // Panel: tasks grouped by project (a project per repository set), the
  // no-repo bucket last; a project with no tasks yet still shows.
  const panel = page.locator('nav[aria-label="Code tasks"]')
  const repoKeys = await panel
    .locator("[data-repo-key]")
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("data-repo-key"))
    )
  assert.deepEqual(repoKeys.slice(0, 4), [
    "project:sim-project-app",
    "project:sim-project-backend",
    "project:sim-project-infra",
    "project:sim-project-stack",
  ])
  assert.equal(repoKeys.at(-1), "__no-repo__")
  const appRows = panel.locator(
    '[data-repo-key="project:sim-project-app"] [data-code-task-id]'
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
  await chooseGrouping(page, "By project")
  await panel.locator('[data-repo-key="project:sim-project-backend"]').waitFor()

  // Open a task, then go back.
  await appRows.first().click()
  await page.getByText("Add Code mode to the V2 shell").first().waitFor()
  await page.getByRole("button", { name: "Back to tasks", exact: true }).click()
  await composer.waitFor()

  // Where am I working? Pick two repositories; each row toggles, so the
  // popover stays open for the second pick.
  const picker = page.getByTestId("code-workspace-picker")
  await picker.click()
  await page.getByTestId("code-workspace-none").click()
  await picker.click()
  await page
    .locator(
      '[data-testid="code-workspace-option"][data-repo="omniaura/infra"]'
    )
    .click()
  await page
    .locator(
      '[data-testid="code-workspace-option"][data-repo="omniaura/backend"]'
    )
    .click()
  await page.keyboard.press("Escape")
  assert.equal(await picker.getAttribute("data-repo-count"), "2")
  assert.match((await picker.textContent()) ?? "", /infra \+ 1 more/)

  // Start from the chat composer: Enter sends, the task opens and lands in
  // the project for exactly those two repositories (created on demand).
  await composer.fill("Add a smoke test for Caddy")
  await composer.press("Enter")
  await panel
    .locator(
      '[data-repo-key^="project:sim-project-created-"] [data-code-task-id^="sim-created-"]'
    )
    .waitFor({ timeout: 30_000 })
  assert.match(
    (await panel
      .locator('[data-repo-key^="project:sim-project-created-"]')
      .getAttribute("aria-label")) ?? "",
    /backend \+ infra/
  )
  // The task opens in place of the start view. The simulator answers fetch
  // in-page (Playwright's request events never see it), so assert what the
  // launch carried through what the task shows: both repositories reach the
  // runner, via the prompt line older backends read.
  const taskView = page.locator(".v2-code-task-view")
  await taskView
    .getByText(/Working on/)
    .first()
    .click({ timeout: 10_000 })
  for (const repo of ["omniaura/infra", "omniaura/backend"]) {
    // The prompt opens in a sheet over the task, outside its container.
    await page
      .locator(`a[href="https://github.com/${repo}"]`)
      .first()
      .waitFor({ timeout: 10_000 })
  }
  await page
    .getByTestId("chat-composer-textarea")
    .waitFor({ state: "detached", timeout: 10_000 })

  // Pick a project: its repositories come with it and the chip names it.
  await page.keyboard.press("Escape") // the prompt sheet opened above
  await page.getByRole("button", { name: "Back to tasks", exact: true }).click()
  await composer.waitFor()
  await picker.click()
  await page
    .locator(
      '[data-testid="code-workspace-project"][data-project-id="sim-project-stack"]'
    )
    .click()
  assert.equal(
    await picker.getAttribute("data-project-id"),
    "sim-project-stack"
  )
  assert.equal(await picker.getAttribute("data-repo-count"), "2")
  assert.match((await picker.textContent()) ?? "", /backend \+ ditto-app/)

  // Edit project… renames it; the panel follows.
  const stack = panel.locator('[data-repo-key="project:sim-project-stack"]')
  await stack.hover()
  await stack.getByRole("button", { name: /^Options for / }).click()
  await page.getByTestId("code-project-edit").click()
  const editor = page.getByTestId("code-project-editor")
  await editor.getByLabel("Name").fill("Ditto platform")
  await page.getByTestId("code-project-save").click()
  await editor.waitFor({ state: "detached" })
  await panel
    .locator(
      '[data-repo-key="project:sim-project-stack"][aria-label="Ditto platform"]'
    )
    .waitFor({ timeout: 10_000 })
  console.log(
    "PASS code mode: gate, project grouping, organize, open, multi-repo start, pick and rename a project"
  )
  await page.context().close()

  // Router code tasks (?simCodeRouter=1): a started task IS a chat thread. It
  // opens on the chat surface — ChatFeed with the recorded run, the chat
  // composer — framed as Code: the rail's Code panel and the task bar.
  const routed = await openCode(
    "simGitHub=ready&simCodeTasks=1&simCodeRouter=1"
  )
  const routedComposer = routed.getByTestId("chat-composer-textarea")
  await routedComposer.fill("Add a smoke test for the router")
  await routedComposer.press("Enter")
  await routed.getByTestId("code-task-bar").waitFor({ timeout: 30_000 })
  await routed
    .locator(".messages-scroll-view")
    .getByText("I'll look at the repository layout first.")
    .waitFor({ timeout: 30_000 })
  await routed
    .locator(".messages-scroll-view")
    .getByText(/opened a pull request/)
    .waitFor()
  assert.equal(
    (await routed.locator('nav[aria-label="Code tasks"]').count()) > 0,
    true,
    "the rail keeps the Code panel while the task's thread is open"
  )
  // Follow-ups are held until the backend runs them on the task's VM.
  await routed
    .getByText("Follow-ups to code tasks are not available yet.")
    .waitFor()
  // Chats in the rail leaves the task for the chat directory (the task's
  // thread belongs to Code: before, the rail stayed on Code). Whether the
  // thread is listed among chats is covered by v2ChatContacts.test.ts — here
  // it would sit inside a collapsed Router contact, so a row-text check could
  // not tell.
  await routed
    .locator('nav[aria-label="Primary navigation"]')
    .getByRole("link", { name: "Chats", exact: true })
    .first()
    .click()
  await routed
    .locator('nav[aria-label="Code tasks"]')
    .waitFor({ state: "detached", timeout: 15_000 })
  assert.equal(await routed.getByTestId("code-task-bar").count(), 0)
  console.log(
    "PASS code mode (Router): task opens as its chat thread, framed as Code"
  )
} finally {
  await browser.close()
}
