#!/usr/bin/env bun
/**
 * "Save what you did in chat as a workflow" (DITTO-121), end to end in the
 * simulator (`?scenario=workflow-from-chat`, see
 * src/simulator/scenarios/workflowFromChat.ts). No backend, no credentials.
 *
 * Desktop (1440×900):
 * - the seeded long turn shows the suggestion chip, and the Details-row
 *   "Save as workflow" stays hidden while the chip asks;
 * - a `workflow.suggestion` socket frame (answered on another device) hides
 *   the chip live;
 * - "Not now" hides it, puts "Save as workflow" on the Details row, and the
 *   answer survives a reload;
 * - a new multi-step turn streams tool calls and ends with a fresh chip (the
 *   live `workflow.suggestion` event on the prompt stream);
 * - "Save as workflow" on that chip opens the simple editor on the draft: its
 *   name, both inputs with their usual values, and the "tools you didn't use
 *   in chat" line; Create workflow saves it with source + inputSchema, the
 *   answer is recorded as accepted and the workflow is in the list.
 *
 * Mobile (390×844):
 * - "Don't suggest this" leaves a receipt; the Details-row button still opens
 *   the editor, and Create saves the workflow from the seeded turn.
 *
 * Run against `bun run simulator --host 127.0.0.1 --port 3001` (or set
 * SIMULATOR_URL). Screenshots land in WORKFLOW_FROM_CHAT_SHOTS (default
 * .tmp/sim-shots). PLAYWRIGHT_CHROME_PATH runs a local Chrome instead of the
 * Playwright-managed one.
 */
import { strict as assert } from "node:assert"
import { mkdir } from "node:fs/promises"
import { chromium, type Locator, type Page } from "playwright"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001").replace(
  /\/$/,
  ""
)
const OUT = process.env.WORKFLOW_FROM_CHAT_SHOTS ?? ".tmp/sim-shots"
await mkdir(OUT, { recursive: true })

const SESSION_ID = "sim-workflow-from-chat"
const workflowName = (repository: string) =>
  `Weekly ${repository.split("/").pop()} PR digest`
const SEEDED_PAIR = "sim-workflow-from-chat-digest"
const executablePath = process.env.PLAYWRIGHT_CHROME_PATH

const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
})
const issues: string[] = []

async function shot(page: Page, name: string) {
  // Let entrance animations settle so the capture shows the resting state.
  await page.waitForTimeout(350)
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false })
}

async function openScenario(viewport: { width: number; height: number }) {
  const context = await browser.newContext({ viewport })
  const page = await context.newPage()
  pages.push(page)
  page.on("pageerror", (error) => issues.push(`pageerror: ${error.message}`))
  page.on("console", (message) => {
    const text = message.text()
    if (text.includes("[REGRESSION] #main-content remounted")) issues.push(text)
  })
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (url.origin !== new URL(BASE).origin) return
    if (/^\/api\/v\d+\//.test(url.pathname))
      issues.push(`Unmocked API request: ${request.method()} ${url.pathname}`)
  })
  // Dev-server instrumentation outlines would otherwise be in every shot.
  await page.addInitScript(() => {
    const style = document.createElement("style")
    style.textContent = "[data-solid-pulse] { display: none !important; }"
    document.addEventListener("DOMContentLoaded", () =>
      document.head.append(style)
    )
  })
  await page.goto(`${BASE}/?scenario=workflow-from-chat`, {
    waitUntil: "domcontentloaded",
  })
  await waitForThread(page)
  return page
}

async function waitForThread(page: Page) {
  await page.waitForFunction(() => !!window.__dittoSimulator, undefined, {
    timeout: 30_000,
  })
  await pair(page, SEEDED_PAIR).waitFor({ state: "attached", timeout: 30_000 })
}

const pair = (page: Page, id: string) =>
  page.locator(`[data-message-id="${id}"]`).first()
const chipIn = (row: Locator) => row.locator("[data-workflow-suggestion]")
const detailsSaveIn = (row: Locator) => row.locator("[data-save-as-workflow]")

async function readSession<T>(page: Page, key: string): Promise<T> {
  return page.evaluate(
    (k) => JSON.parse(sessionStorage.getItem(k) || "null"),
    key
  ) as Promise<T>
}

interface StoredRecipe {
  id: string
  name: string
  status: string
  sourceSessionId?: string | null
  sourcePairIds?: string[] | null
  inputSchema: Array<{ name: string; default?: unknown; required: boolean }>
  steps: Array<{ name: string; allowedTools: string[] }>
}

/** The editor opened from chat: name, both inputs, the new-tools line. */
async function assertDraftEditor(
  page: Page,
  where: string,
  repository: string
) {
  const heading = page.getByRole("heading", { name: "New workflow" })
  await heading.waitFor({ timeout: 20_000 })
  const name = page.getByLabel("Name", { exact: true }).first()
  assert.equal(
    await name.inputValue(),
    workflowName(repository),
    `${where}: draft name`
  )
  await page
    .getByText("Things that change each time", { exact: true })
    .waitFor()
  const inputNames = await page
    .locator('input[placeholder="e.g. Topic"]')
    .evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value))
  assert.deepEqual(
    inputNames,
    ["Repository", "Since"],
    `${where}: the two inputs are listed`
  )
  const usual = await page
    .locator("input")
    .evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value))
  assert(usual.includes(repository), `${where}: repository's usual value`)
  assert(
    usual.some((v) => /^\d{4}-\d{2}-\d{2}$/.test(v)),
    `${where}: since's usual value is a date`
  )
  await page
    .getByText("This adds tools you didn't use in chat:", { exact: false })
    .waitFor()
  // Every visible control stays inside the viewport.
  const overflow = await page.evaluate(() => {
    const main = document.querySelector("#main-content") ?? document.body
    return Array.from(main.querySelectorAll("input, select, button, textarea"))
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .some((el) => el.getBoundingClientRect().right > window.innerWidth + 0.5)
  })
  assert(!overflow, `${where}: a control overflows the viewport`)
}

async function createAndVerify(
  page: Page,
  label: string,
  expectedPairId: string,
  repository: string
) {
  await page.getByRole("button", { name: "Create workflow" }).click()
  await page
    .getByRole("heading", { name: "New workflow" })
    .waitFor({ state: "detached", timeout: 20_000 })
  const recipes =
    (await readSession<StoredRecipe[]>(page, "ditto-simulator-recipes")) ?? []
  const created = recipes.find(
    (recipe) =>
      recipe.sourceSessionId === SESSION_ID &&
      recipe.sourcePairIds?.includes(expectedPairId)
  )
  assert(created, `${label}: the workflow was saved with its chat source`)
  assert.equal(created.status, "active", `${label}: Create promotes the draft`)
  assert.deepEqual(
    created.inputSchema.map((input) => input.name),
    ["repository", "since"],
    `${label}: inputSchema is sent`
  )
  assert.equal(
    created.inputSchema[0].default,
    repository,
    `${label}: the repository the turn used is the usual value`
  )
  assert.equal(created.steps.length, 3, `${label}: all three steps are kept`)
  await page
    .getByText(workflowName(repository), { exact: true })
    .first()
    .waitFor({ timeout: 15_000 })
  await shot(page, `${label}-06-created`)

  // And it is in the Workflows list.
  await page.getByRole("button", { name: "Back to workflows" }).click()
  const listed = page.getByText(workflowName(repository), { exact: true })
  await listed.first().waitFor({ timeout: 15_000 })
  // Known issue: the list opens at the editor's scroll offset, not the top,
  // with the new row out of view, and programmatic scrolls are undone; a
  // person's wheel scroll works, so scroll back up like one.
  await page.waitForTimeout(1_500)
  const viewport = page.viewportSize() ?? { width: 390, height: 844 }
  await page.mouse.move(viewport.width / 2, viewport.height / 2)
  for (let i = 0; i < 12; i += 1) await page.mouse.wheel(0, -600)
  await page.waitForFunction(
    (name) => {
      const row = Array.from(document.querySelectorAll("span")).find(
        (el) => el.textContent === name
      )
      const top = row?.getBoundingClientRect().top ?? -1
      return top > 0 && top < window.innerHeight
    },
    workflowName(repository),
    { timeout: 10_000 }
  )
  await shot(page, `${label}-07-list`)
  return created
}

async function desktop() {
  const label = "wfc-desktop"
  const page = await openScenario({ width: 1440, height: 900 })
  const seeded = pair(page, SEEDED_PAIR)
  const chip = chipIn(seeded)
  await chip.waitFor({ timeout: 30_000 })
  await chip.scrollIntoViewIfNeeded()
  assert.match(
    await chip.innerText(),
    /That took 7 steps\. Save it as a workflow so it's one click next time\?/
  )
  for (const name of ["Save as workflow", "Not now", "Don't suggest this"])
    await chip.getByRole("button", { name, exact: true }).waitFor()
  assert.equal(
    await detailsSaveIn(seeded).count(),
    0,
    "The Details row repeats Save as workflow while the chip asks"
  )
  await shot(page, `${label}-01-chip`)

  // Answered on another device: the socket frame hides the chip live.
  const accepted = await page.evaluate((pairId) => {
    const sim = window.__dittoSimulator as unknown as {
      emitChatFrame: (frame: Record<string, unknown>) => boolean
    }
    return sim.emitChatFrame({
      type: "workflow.suggestion",
      topic: "user:sim-user-001",
      data: {
        pairId,
        suggestion: {
          version: 1,
          status: "dismissed",
          stepCount: 7,
          toolCount: 4,
          integrations: ["github"],
          title: "Weekly merged-PR digest",
          signature: "remote",
        },
      },
    })
  }, SEEDED_PAIR)
  assert(accepted, "The stub chat socket took the frame")
  await chip.waitFor({ state: "detached", timeout: 10_000 })

  // The server still has it open: a reload brings it back.
  await page.reload({ waitUntil: "domcontentloaded" })
  await waitForThread(page)
  await chip.waitFor({ timeout: 30_000 })

  await chip.getByRole("button", { name: "Not now", exact: true }).click()
  await chip.waitFor({ state: "detached", timeout: 10_000 })
  await detailsSaveIn(seeded).waitFor({ timeout: 10_000 })
  await detailsSaveIn(seeded).scrollIntoViewIfNeeded()
  await shot(page, `${label}-02-not-now`)

  // The query cache persists on a 1s throttle and a restored thread does not
  // refetch while fresh, so reload only once the answer is on disk.
  await page.waitForTimeout(1_500)
  await page.reload({ waitUntil: "domcontentloaded" })
  await waitForThread(page)
  await detailsSaveIn(seeded).waitFor({ timeout: 30_000 })
  assert.equal(await chip.count(), 0, "Not now does not survive a reload")

  // A live multi-step turn ends with a fresh offer.
  const composer = page.getByPlaceholder("Message Ditto")
  await composer.waitFor({ state: "visible", timeout: 30_000 })
  await composer.fill(
    "Same PR digest for ditto-assistant/ditto-app since Monday please"
  )
  await page.locator('button[aria-label="Send message"]').click({ force: true })
  const livePair = page.locator('[data-message-id^="sim-wfc-live-"]').first()
  await livePair.waitFor({ state: "attached", timeout: 30_000 })
  const liveId = (await livePair.getAttribute("data-message-id")) ?? ""
  const liveChip = chipIn(livePair)
  await liveChip.waitFor({ timeout: 30_000 })
  await liveChip.scrollIntoViewIfNeeded()
  await shot(page, `${label}-03-live-turn-chip`)

  await liveChip
    .getByRole("button", { name: "Save as workflow", exact: true })
    .click()
  await assertDraftEditor(page, label, "ditto-assistant/ditto-app")
  await shot(page, `${label}-04-editor`)
  await page
    .getByText("Steps", { exact: true })
    .first()
    .scrollIntoViewIfNeeded()
  await shot(page, `${label}-05-editor-steps`)

  await createAndVerify(page, label, liveId, "ditto-assistant/ditto-app")
  const answers = await readSession<Record<string, { status: string }>>(
    page,
    "ditto.simulator.workflow-suggestions"
  )
  assert.equal(answers?.[liveId]?.status, "accepted", "Save records accepted")
  assert.equal(answers?.[SEEDED_PAIR]?.status, "dismissed")
  await page.context().close()
}

async function mobile() {
  const label = "wfc-mobile"
  const page = await openScenario({ width: 390, height: 844 })
  const seeded = pair(page, SEEDED_PAIR)
  const chip = chipIn(seeded)
  await chip.waitFor({ timeout: 30_000 })
  await chip.scrollIntoViewIfNeeded()
  const buttons = await chip.locator("button").evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect()
      return { right: r.right, height: r.height }
    })
  )
  assert(
    buttons.every((b) => b.right <= 390 && b.height >= 44),
    "Chip buttons fit the phone and are 44px tall"
  )
  await shot(page, `${label}-01-chip`)

  await chip
    .getByRole("button", { name: "Don't suggest this", exact: true })
    .click()
  await seeded
    .locator("[data-workflow-suggestion-receipt]")
    .waitFor({ timeout: 10_000 })
  await shot(page, `${label}-02-muted-receipt`)

  await detailsSaveIn(seeded).click()
  await assertDraftEditor(page, label, "ditto-assistant/backend")
  await shot(page, `${label}-03-editor`)
  await page
    .getByText("Steps", { exact: true })
    .first()
    .scrollIntoViewIfNeeded()
  await shot(page, `${label}-04-editor-steps`)
  await page
    .getByRole("button", { name: "Create workflow" })
    .scrollIntoViewIfNeeded()
  await shot(page, `${label}-05-editor-create`)
  await createAndVerify(page, label, SEEDED_PAIR, "ditto-assistant/backend")
  await page.context().close()
}

const pages: Page[] = []
try {
  await desktop()
  await mobile()
} catch (error) {
  for (const [i, page] of pages.entries())
    if (!page.isClosed())
      await page
        .screenshot({ path: `${OUT}/wfc-FAILED-${i}.png` })
        .catch(() => {})
  throw error
} finally {
  await browser.close()
}

assert.deepEqual(issues, [], `Problems during the run:\n${issues.join("\n")}`)
console.log(`workflow-from-chat: ok (screenshots in ${OUT})`)
