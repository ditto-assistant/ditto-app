#!/usr/bin/env bun
/**
 * "Save what you did in chat as a workflow" (DITTO-121), end to end in the
 * simulator (`?scenario=workflow-from-chat`, see
 * src/simulator/scenarios/workflowFromChat.ts). No backend, no credentials.
 *
 * Desktop (1440×900):
 * - the seeded long turn shows the chip ("Want to do this again later? Save it
 *   as a workflow.") with one primary button, and no second Save on the
 *   Details row;
 * - "Not now" leaves a small Save link under the reply (not on the Details
 *   row), and the answer survives a reload;
 * - a new multi-step turn streams tool calls and ends with a fresh chip; a
 *   `workflow.suggestion` socket frame (answered on another device) settles
 *   it live into the Save link; the next turn asks again;
 * - its "Save as workflow" opens a short review of the draft: the draft's
 *   name as the title (click to rename; no second Name field), "From your
 *   chat · review and create", "Change something…", no template gallery,
 *   each input as one line ("Repository · …", a relative "Days to look
 *   back · 7") with Edit opening the form, the code step summed up by every
 *   app it calls ("Lists pull requests on GitHub, then reads web pages")
 *   behind "Show code", goals with input labels instead of `inputs.x`,
 *   posting to Slack said outright on its step, "When it runs" prefilled
 *   from the chat ("Mondays at 9:00 · Suggested from your chat") and the
 *   consent, with its shield, above Create, the page's one filled button;
 *   every text action (Edit, Show code, Ask first…) the same 14px link;
 * - taking read_links back from the code step says it can't stop to ask and
 *   what it then can't do, with Undo, and Create waits with the same words;
 * - a call the backend refuses (a new create_image call) comes back as
 *   "Step 1 needs your OK to create images." on the step, focused on Allow;
 *   Allow, then Create: the payload carries autoApproveTools, labels, source,
 *   inputSchema and the schedule, the answer is recorded as accepted, the app
 *   lands on the new workflow's page, at the top, and it heads the list;
 * - "Jump to latest" is gone once the newest turn and its chip are in view.
 *
 * Mobile (390×844):
 * - the chip fits with 44px targets, "Don't suggest this" waits in "More
 *   options";
 * - a live turn's offer replaces the older one (only the newest asks);
 * - "Don't suggest this" from the menu leaves a receipt and the Save link,
 *   which opens the review; the step's Undo stays on its sentence's line,
 *   the graph editor link is left-aligned; Create saves the workflow.
 *
 * Trying it once (both widths): the review opens "Trying it once…", the first
 * try falls short and Ditto repairs the draft ("Ditto fixed it: …", the
 * changed step marked, Undo fix), "Show what happened" lists the steps, what
 * the try held back is said ("Didn't actually post to Slack while trying."),
 * a sentence sits above an enabled Create, and Try again passes; switched
 * off, nothing about trying shows.
 *
 * Honest outcomes: "Weekly AI news" lists "Last run found nothing"; its run
 * page says "Finished, but found nothing" with the step data behind "Show
 * data" (no raw JSON), its goal names the earlier step as a pill, and Fix it
 * opens the editor asking what should change; Back to workflow leaves the
 * run. The run-inputs prompt starts at the usual values. The chat proposal
 * card names its auto-run tools once, has no warning block, and Create keeps
 * the card in place with no toast. Suggestions switched off render nothing.
 * A live turn's chip arrives about 3s after the reply, on the user stream,
 * without moving the reply.
 *
 * Run against `bun run simulator --host 127.0.0.1 --port 3001` (or set
 * SIMULATOR_URL). Screenshots land in WORKFLOW_FROM_CHAT_SHOTS (default
 * .tmp/sim-shots-v4). PLAYWRIGHT_CHROME_PATH runs a local Chrome instead of
 * the Playwright-managed one.
 */
import { strict as assert } from "node:assert"
import { mkdir } from "node:fs/promises"
import { chromium, type Locator, type Page } from "playwright"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001").replace(
  /\/$/,
  ""
)
const OUT = process.env.WORKFLOW_FROM_CHAT_SHOTS ?? ".tmp/sim-shots-v4"
await mkdir(OUT, { recursive: true })

const SESSION_ID = "sim-workflow-from-chat"
const SEEDED_PAIR = "sim-workflow-from-chat-digest"
const CHIP_COPY = "Want to do this again later? Save it as a workflow."
const AUTO_RUN =
  "Runs on its own without asking: reads web pages, posts to Slack. Creating the workflow allows this."
const CANT_ASK =
  "This step can't stop to ask. Without this, it can't read web pages."
const CANT_ASK_CREATE =
  "Step 1 can't stop to ask. Without this, it can't read web pages."
const NEEDS_OK = "Step 1 needs your OK to create images."
const STEP1_SUMMARY = "Lists pull requests on GitHub, then reads web pages"
const SLACK_LINE = "Posts to Slack every time it runs, without asking."
const workflowName = (repository: string) =>
  `Weekly ${repository.split("/").pop()} PR digest`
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
  // The review flows below check the draft as drafted: its try passes. The
  // repair path has its own section (rehearsal()).
  await simCall(page, "setRehearsalScript", ["passed"])
  return page
}

type SimExtras = {
  setRehearsalScript: (outcomes: string[]) => void
  setRehearsalUnavailable: (off: boolean) => void
  setRecommendationsUnavailable: (off: boolean) => void
  openSettingsTab: (tab: string) => void
  openThread: (id: string | null) => void
  emitChatFrame: (frame: Record<string, unknown>) => boolean
}
async function simCall<K extends keyof SimExtras>(
  page: Page,
  name: K,
  ...args: Parameters<SimExtras[K]>
) {
  await page.evaluate(
    ([n, a]) => {
      const sim = window.__dittoSimulator as unknown as Record<
        string,
        (...x: unknown[]) => unknown
      >
      sim[n as string]!(...(a as unknown[]))
    },
    [name, args] as const
  )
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
const answeredIn = (row: Locator) =>
  row.locator("[data-workflow-suggestion-answered]")
const saveLinksIn = (row: Locator) => row.locator("[data-save-as-workflow]")

async function readSession<T>(page: Page, key: string): Promise<T> {
  return page.evaluate(
    (k) => JSON.parse(sessionStorage.getItem(k) || "null"),
    key
  ) as Promise<T>
}

/** After a turn is answered, its one Save is the small link under the reply. */
async function assertSaveLinkUnderReply(row: Locator, where: string) {
  await answeredIn(row).locator("[data-save-as-workflow]").waitFor({
    timeout: 10_000,
  })
  assert.equal(
    await saveLinksIn(row).count(),
    1,
    `${where}: one Save, under the reply (none on the Details row)`
  )
}

/** Send a prompt that runs the scripted multi-step turn; its row. */
async function sendLiveTurn(page: Page, text: string) {
  const composer = page.getByPlaceholder("Message Ditto")
  await composer.waitFor({ state: "visible", timeout: 30_000 })
  const live = page.locator('[data-message-id^="sim-wfc-live-"]')
  const before = await live.evaluateAll((els) =>
    els.map((el) => el.getAttribute("data-message-id"))
  )
  await composer.fill(text)
  await page.locator('button[aria-label="Send message"]').click({ force: true })
  const handle = await page.waitForFunction(
    (known) =>
      Array.from(
        document.querySelectorAll('[data-message-id^="sim-wfc-live-"]')
      )
        .map((el) => el.getAttribute("data-message-id"))
        .find((id) => id && !known.includes(id)),
    before,
    { timeout: 30_000 }
  )
  const liveId = String(await handle.jsonValue())
  const livePair = pair(page, liveId)
  await assertChipArrivesQuietly(page, liveId)
  return { livePair, liveId }
}

/**
 * The suggestion is decided after the turn and comes over the user stream:
 * the chip lands seconds after the reply finished, under it, and the reply
 * does not move when it does.
 */
async function assertChipArrivesQuietly(page: Page, pairId: string) {
  const watch = page.evaluate(
    (id) =>
      new Promise<{ afterDoneMs: number; moved: number }>((resolve, fail) => {
        const row = () =>
          document.querySelector<HTMLElement>(`[data-message-id="${id}"]`)
        const scroller = document.querySelector<HTMLElement>(
          ".messages-scroll-view"
        )
        let doneAt = 0
        let lastTop = 0
        const started = performance.now()
        const tick = () => {
          const el = row()
          if (el && scroller) {
            const top =
              el.getBoundingClientRect().top -
              scroller.getBoundingClientRect().top
            if (!doneAt && !el.hasAttribute("data-streaming"))
              doneAt = performance.now()
            if (el.querySelector("[data-workflow-suggestion]")) {
              // Two frames for layout, then compare with the frame before.
              const before = lastTop
              requestAnimationFrame(() =>
                requestAnimationFrame(() => {
                  const after =
                    el.getBoundingClientRect().top -
                    scroller.getBoundingClientRect().top
                  resolve({
                    afterDoneMs: doneAt ? performance.now() - doneAt : -1,
                    moved: Math.abs(after - before),
                  })
                })
              )
              return
            }
            lastTop = top
          }
          if (performance.now() - started > 40_000)
            return fail(new Error("no chip within 40s"))
          requestAnimationFrame(tick)
        }
        tick()
      }),
    pairId
  )
  const { afterDoneMs, moved } = await watch
  assert(
    afterDoneMs >= 2_000,
    `The chip arrives after the turn, not in it (${Math.round(afterDoneMs)}ms after done)`
  )
  assert(
    moved < 2,
    `The reply stays put when the chip lands (moved ${moved}px)`
  )
}

/** A step card in the simple editor, by its 1-based position. */
const stepCard = (page: Page, n: number) =>
  page.locator(`[data-step-card="${n}"]`).first()

/** "Jump to latest" is not offered: nothing below the newest turn. */
async function assertNoJumpToLatest(page: Page, where: string) {
  // The streaming buffer collapses ~1.4s after the turn ends.
  await page.waitForTimeout(1_800)
  const state = await page.evaluate(() => {
    const panel = document.querySelector(".v2-composer-scroll-panel")
    const scroller = document.querySelector<HTMLElement>(
      ".messages-scroll-view"
    )
    return {
      active: panel?.getAttribute("data-active") ?? null,
      below: scroller
        ? scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
        : null,
    }
  })
  assert.notEqual(
    state.active,
    "true",
    `${where}: "Jump to latest" shows with the newest turn in view (${JSON.stringify(state)})`
  )
}

/** The editor opened from chat, as a person reviewing the draft sees it. */
async function assertDraftEditor(
  page: Page,
  where: string,
  repository: string
) {
  await page
    .getByText("From your chat · review and create", { exact: true })
    .waitFor({ timeout: 20_000 })
  const main = page.locator("#main-content")
  assert.equal(
    (await main.locator("h3").first().innerText()).trim(),
    workflowName(repository),
    `${where}: the title is the draft's name`
  )
  assert.equal(
    (await main.getByText("e.g. Weekly research digest").count()) +
      (await main.getByPlaceholder("e.g. Weekly research digest").count()),
    0,
    `${where}: no second Name field`
  )
  await page
    .getByRole("button", { name: "Change something…", exact: true })
    .waitFor()
  assert.equal(
    await page.getByText("Start from a template").count(),
    0,
    `${where}: no template gallery on a draft from chat`
  )

  // Inputs, one line each.
  const inputs = main.locator("[data-inputs-summary]")
  await inputs.waitFor()
  assert.deepEqual(
    (await inputs.locator("li").allInnerTexts()).map((x) => x.trim()),
    [`Repository · ${repository}`, "Days to look back · 7"],
    `${where}: inputs as summary lines`
  )

  // Step 1 is code, summed up by every app it calls, the code a click away.
  const step1 = stepCard(page, 1)
  await step1.getByText(STEP1_SUMMARY, { exact: true }).waitFor()
  assert.equal(
    await step1.getByLabel("Code for step 1", { exact: true }).count(),
    0,
    `${where}: code folded away`
  )
  await step1.getByText("Runs on its own:", { exact: true }).waitFor()
  await step1
    .getByRole("button", { name: "Ask before step 1 reads web pages" })
    .waitFor()
  // Step 3 names the repository by its label, and says it posts outright.
  const step3 = stepCard(page, 3)
  assert.equal(
    (await step3.locator("[data-input-token]").allInnerTexts()).join(","),
    "Repository",
    `${where}: the goal shows the input's label`
  )
  await step3.getByText(SLACK_LINE).waitFor()
  assert.equal(
    await page.getByText(/Posts to Slack every time/).count(),
    1,
    `${where}: posting to Slack is said once, on its step`
  )
  assert.equal(
    await main.getByText(/slack__|read_links|inputs\.|This adds tools/).count(),
    0,
    `${where}: no raw tool or input names`
  )
  // Every step is titled by its name.
  assert.deepEqual(
    (await main.locator("[data-step-card] h5").allInnerTexts()).map((x) =>
      x.replace(/\s+/g, " ").trim()
    ),
    [
      "1 Collect merged pull requests",
      "2 Check what the updates change",
      "3 Write and post the digest",
    ],
    `${where}: step titles`
  )

  // When it runs: as the chat said, marked as a suggestion.
  assert(
    await page.getByLabel("On a schedule").isChecked(),
    `${where}: the suggested schedule is selected`
  )
  const suggestedLine = main.locator("[data-suggested-schedule]")
  assert.equal(
    (await suggestedLine.innerText()).replace(/\s+/g, " ").trim(),
    "Mondays at 9:00 · Suggested from your chat Edit"
  )
  // The picker waits behind Edit.
  assert.equal(
    await main.getByRole("combobox").count(),
    0,
    `${where}: no schedule picker until Edit`
  )

  // The consent sits right above Create.
  const autoRun = page.locator("#wf-auto-run")
  assert.equal((await autoRun.innerText()).trim(), AUTO_RUN)
  assert.equal(await autoRun.locator("svg").count(), 1, "consent has its icon")
  assert.equal(
    await page
      .getByRole("button", { name: "Create workflow" })
      .getAttribute("aria-describedby"),
    "wf-auto-run",
    `${where}: Create is described by the consent`
  )
  // One button system: Create is the only filled button, and every text
  // action (Edit, Show code, Ask first, Add step…) is the same 14px link.
  const actions = await main.locator("button").evaluateAll((els) =>
    els
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => {
        const style = getComputedStyle(el)
        return {
          name: (el.getAttribute("aria-label") || el.textContent || "").trim(),
          filled: el.classList.contains("bg-primary"),
          link: style.textDecorationLine.includes("underline"),
          size: style.fontSize,
        }
      })
  )
  assert.deepEqual(
    actions.filter((a) => a.filled).map((a) => a.name),
    ["Create workflow"],
    `${where}: one filled button`
  )
  const links = actions.filter((a) => a.link)
  assert(links.length >= 5, `${where}: text actions are underlined links`)
  assert.deepEqual(
    [...new Set(links.map((a) => a.size))],
    ["14px"],
    `${where}: every text action is 14px (${JSON.stringify(links)})`
  )
  // Every visible control stays inside the viewport.
  const overflow = await page.evaluate(() => {
    const root = document.querySelector("#main-content") ?? document.body
    return Array.from(root.querySelectorAll("input, select, button, textarea"))
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .some((el) => el.getBoundingClientRect().right > window.innerWidth + 0.5)
  })
  assert(!overflow, `${where}: a control overflows the viewport`)
}

/** Edit opens the inputs form: labels, kinds and usual values. */
async function assertInputsForm(page: Page, where: string, repository: string) {
  await page
    .getByRole("button", { name: "Edit the things that change each time" })
    .click()
  const field = (suffix: string) =>
    page
      .locator(`#main-content [id$="-${suffix}"]`)
      .evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value))
  assert.deepEqual(
    await field("name"),
    ["Repository", "Days to look back"],
    `${where}: inputs show their labels`
  )
  assert.deepEqual(await field("kind"), ["string", "number"], `${where}: kinds`)
  assert.deepEqual(
    await field("usual"),
    [repository, "7"],
    `${where}: usual values (the repository the turn used; 7 days)`
  )
}

interface WriteSpec {
  status?: string
  inputSchema?: Array<{
    name: string
    label?: string
    type: string
    default?: unknown
  }>
  steps: Array<{ name: string; kind: string; autoApproveTools?: string[] }>
  source?: { sessionId: string; pairIds: string[] }
}
interface RecipeWrite {
  method: string
  id: string | null
  body: WriteSpec
}

const createWrites = async (page: Page) =>
  (
    (await readSession<RecipeWrite[]>(page, "ditto-simulator-recipe-writes")) ??
    []
  ).filter((w) => w.body?.status !== "draft")

/** Create, then check what was sent and where the app lands. */
async function createAndVerify(
  page: Page,
  label: string,
  expectedPairId: string,
  repository: string,
  step1Tools: string[],
  shots: { page: string; list: string }
) {
  const before = (await createWrites(page)).length
  await page.getByRole("button", { name: "Create workflow" }).click()
  await page
    .getByText("From your chat · review and create", { exact: true })
    .waitFor({ state: "detached", timeout: 20_000 })

  // What Create sent: the consent, labels, relative input and chat source.
  const sent = (await createWrites(page)).slice(before)
  assert.equal(sent.length, 1, `${label}: Create sends one write`)
  const body = sent[0]!.body
  assert.equal(body.status, "active", `${label}: Create saves it live`)
  assert.deepEqual(
    body.steps.map((s) => [s.kind, s.autoApproveTools ?? []]),
    [
      ["script", step1Tools],
      ["agentic", []],
      ["agentic", ["slack__send_message"]],
    ],
    `${label}: autoApproveTools is sent per step`
  )
  assert.deepEqual(
    body.inputSchema?.map((i) => [i.name, i.label, i.type, i.default]),
    [
      ["repository", "Repository", "string", repository],
      ["days_back", "Days to look back", "number", 7],
    ],
    `${label}: inputSchema is sent with labels and the relative input`
  )
  assert.deepEqual(
    body.source,
    { sessionId: SESSION_ID, pairIds: [expectedPairId] },
    `${label}: the chat source is sent`
  )

  // Lands on the new workflow's page, at the top.
  const title = page.locator("#main-content h3", {
    hasText: workflowName(repository),
  })
  await title.first().waitFor({ timeout: 15_000 })
  await page.getByRole("button", { name: "Run now" }).first().waitFor()
  await page.waitForTimeout(500)
  const atTop = await page.evaluate(() => {
    const scrolled = Array.from(document.querySelectorAll("*")).some(
      (el) => el.scrollTop > 0
    )
    const back = Array.from(document.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Back to workflows")
    )
    const top = back?.getBoundingClientRect().top ?? -1
    return { scrolled: scrolled || window.scrollY > 0, top }
  })
  assert(!atTop.scrolled, `${label}: the workflow page opens scrolled to top`)
  assert(
    atTop.top >= 0 && atTop.top < 200,
    `${label}: "Back to workflows" is at the top of the page`
  )
  await shot(page, shots.page)

  const recipes =
    (await readSession<
      Array<{
        name: string
        sourceSessionId?: string
        sourcePairIds?: string[]
        steps: Array<{ autoApproveTools: string[] }>
      }>
    >(page, "ditto-simulator-recipes")) ?? []
  const created = recipes.find(
    (recipe) =>
      recipe.sourceSessionId === SESSION_ID &&
      recipe.sourcePairIds?.includes(expectedPairId)
  )
  assert(created, `${label}: the workflow was saved with its chat source`)
  assert.deepEqual(created.steps[0]?.autoApproveTools, step1Tools)

  // And it heads the Workflows list, newest first.
  await page.getByRole("button", { name: "Back to workflows" }).click()
  const listed = page.getByText(workflowName(repository), { exact: true })
  await listed.first().waitFor({ timeout: 15_000 })
  const firstRow = await page
    .locator("#main-content .workflow-directory-row")
    .first()
    .innerText()
  assert(
    firstRow.includes(workflowName(repository)),
    `${label}: the new workflow is the first row (got ${firstRow.split("\n")[0]})`
  )
  await shot(page, shots.list)
}

async function desktop() {
  const label = "wfc-desktop"
  const page = await openScenario({ width: 1440, height: 900 })
  const seeded = pair(page, SEEDED_PAIR)
  const chip = chipIn(seeded)
  await chip.waitFor({ timeout: 30_000 })
  await chip.scrollIntoViewIfNeeded()
  assert.equal(
    (await chip.locator("p").first().innerText()).trim(),
    CHIP_COPY,
    "Chip copy"
  )
  for (const name of ["Save as workflow", "Not now", "Don't suggest this"])
    await chip.getByRole("button", { name, exact: true }).waitFor()
  assert.equal(
    await chip.locator("button.bg-primary").count(),
    1,
    "One primary button"
  )
  assert.equal(
    await saveLinksIn(seeded).count(),
    0,
    "No second Save (Details row) while the chip asks"
  )
  await shot(page, `${label}-01-chip`)

  await chip.getByRole("button", { name: "Not now", exact: true }).click()
  await chip.waitFor({ state: "detached", timeout: 10_000 })
  await assertSaveLinkUnderReply(seeded, "Not now")
  await answeredIn(seeded).scrollIntoViewIfNeeded()
  await shot(page, `${label}-02-not-now-save-link`)

  // The query cache persists on a 1s throttle and a restored thread does not
  // refetch while fresh, so reload only once the answer is on disk.
  await page.waitForTimeout(1_500)
  await page.reload({ waitUntil: "domcontentloaded" })
  await waitForThread(page)
  await assertSaveLinkUnderReply(seeded, "Not now after a reload")
  assert.equal(await chip.count(), 0, "Not now survives a reload")

  // A live multi-step turn ends with a fresh offer; answered on another
  // device, the socket frame hides it live.
  const first = await sendLiveTurn(page, "PR digest for acme/widgets please")
  await chipIn(first.livePair).scrollIntoViewIfNeeded()
  const accepted = await page.evaluate((pairId) => {
    const sim = window.__dittoSimulator as unknown as {
      emitChatFrame: (frame: Record<string, unknown>) => boolean
    }
    return sim.emitChatFrame({
      type: "workflow.suggestion",
      topic: "userstream:sim-user-001",
      id: pairId,
      threadID: "sim-workflow-from-chat",
      graphID: "",
      authorUID: "sim-user-001",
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
  }, first.liveId)
  assert(accepted, "The stub chat socket took the frame")
  await chipIn(first.livePair).waitFor({ state: "detached", timeout: 10_000 })
  await assertSaveLinkUnderReply(first.livePair, "answered elsewhere")

  // Another turn asks again.
  const { livePair, liveId } = await sendLiveTurn(
    page,
    "Same PR digest for ditto-assistant/ditto-app please"
  )
  const liveChip = chipIn(livePair)
  await liveChip.scrollIntoViewIfNeeded()
  await assertNoJumpToLatest(page, `${label} live chip`)
  await shot(page, `${label}-03-live-turn-chip`)

  await liveChip
    .getByRole("button", { name: "Save as workflow", exact: true })
    .click()
  const repository = "ditto-assistant/ditto-app"
  await assertDraftEditor(page, label, repository)
  await shot(page, `${label}-04-review`)
  await stepCard(page, 3).scrollIntoViewIfNeeded()
  await shot(page, `${label}-05-review-steps`)
  const create = page.getByRole("button", { name: "Create workflow" })
  await create.scrollIntoViewIfNeeded()
  await shot(page, `${label}-06-review-schedule-consent`)

  // Taking read_links back from the code step: it can't stop to ask, so it
  // says what it can then not do, and Create waits, in the same words.
  const step1 = stepCard(page, 1)
  await step1
    .getByRole("button", { name: "Ask before step 1 reads web pages" })
    .click()
  await step1.getByText(CANT_ASK, { exact: false }).waitFor()
  assert.equal(
    await page.getByText(/stop and wait for you/).count(),
    0,
    "A code step never says it will stop and wait"
  )
  await step1.getByRole("button", { name: "Undo", exact: true }).waitFor()
  await page.getByText(CANT_ASK_CREATE, { exact: true }).waitFor()
  assert(await create.isDisabled(), "Create waits while step 1 can't run")
  await step1.scrollIntoViewIfNeeded()
  await shot(page, `${label}-07-code-step-cant-ask`)
  await step1.getByRole("button", { name: "Undo", exact: true }).click()
  await step1
    .getByRole("button", { name: "Ask before step 1 reads web pages" })
    .waitFor()
  assert(await create.isEnabled(), "Undo lets Create go ahead")
  assert.equal(
    (await page.locator("#wf-auto-run").innerText()).trim(),
    AUTO_RUN
  )

  // A call the backend refuses: the code step now also makes images.
  await step1.getByRole("button", { name: "Show the code for step 1" }).click()
  const code = step1.getByLabel("Code for step 1", { exact: true })
  await code.fill(
    `${await code.inputValue()}\nawait tools.create_image({ prompt: "chart" })`
  )
  await step1.getByRole("button", { name: "Hide code" }).click()
  await step1
    .getByText(
      "Lists pull requests on GitHub, reads web pages, then creates an image",
      { exact: true }
    )
    .waitFor()
  await create.click()
  await step1.getByText(NEEDS_OK, { exact: true }).waitFor({ timeout: 10_000 })
  const allowButton = step1.getByRole("button", { name: "Allow", exact: true })
  await page.waitForFunction(
    () => document.activeElement?.id.startsWith("wf-allow-") ?? false,
    undefined,
    { timeout: 5_000 }
  )
  assert.equal(
    await main(page)
      .getByText(/autoApproveTools|create_image|script/)
      .count(),
    0,
    "The refusal is in the person's words"
  )
  const refused = (await createWrites(page)).at(-1)
  assert.deepEqual(
    refused?.body.steps[0]?.autoApproveTools,
    ["read_links"],
    "The refused write had no OK for the new call"
  )
  await page
    .getByText("From your chat · review and create", { exact: true })
    .waitFor()
  await shot(page, `${label}-08-needs-ok`)
  await allowButton.click()
  assert.equal(await page.getByText(NEEDS_OK).count(), 0, "Allow answers it")
  await assertInputsForm(page, label, repository)

  await createAndVerify(
    page,
    label,
    liveId,
    repository,
    ["read_links", "create_image"],
    {
      page: `${label}-09-created-page`,
      list: `${label}-10-list`,
    }
  )
  const answers = await readSession<Record<string, { status: string }>>(
    page,
    "ditto.simulator.workflow-suggestions"
  )
  assert.equal(answers?.[liveId]?.status, "accepted", "Save records accepted")
  assert.equal(answers?.[SEEDED_PAIR]?.status, "dismissed")
  await page.context().close()
}

const main = (page: Page) => page.locator("#main-content")

async function mobile() {
  const label = "wfc-mobile"
  const page = await openScenario({ width: 390, height: 844 })
  const seeded = pair(page, SEEDED_PAIR)
  const chip = chipIn(seeded)
  await chip.waitFor({ timeout: 30_000 })
  await chip.scrollIntoViewIfNeeded()
  const buttons = await chip.locator("button").evaluateAll((els) =>
    els
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => {
        const r = el.getBoundingClientRect()
        return {
          name: el.getAttribute("aria-label") || el.textContent?.trim(),
          right: r.right,
          height: r.height,
        }
      })
  )
  assert.deepEqual(
    buttons.map((b) => b.name),
    ["Save as workflow", "Not now", "More options"],
    "On a phone, Don't suggest this waits in More options"
  )
  assert(
    buttons.every((b) => b.right <= 390 && b.height >= 44),
    "Chip buttons fit the phone and are 44px tall"
  )
  await shot(page, `${label}-01-chip`)

  // Only the newest offer asks: a live turn's chip replaces the seeded one.
  const repository = "ditto-assistant/ditto-app"
  const { livePair, liveId } = await sendLiveTurn(
    page,
    "PR digest for ditto-assistant/ditto-app please"
  )
  const liveChip = chipIn(livePair)
  await chip.waitFor({ state: "detached", timeout: 10_000 })
  assert.equal(
    await page.locator("[data-workflow-suggestion]").count(),
    1,
    "Only the newest suggestion shows"
  )
  await liveChip.scrollIntoViewIfNeeded()
  await assertNoJumpToLatest(page, `${label} newest chip`)
  await shot(page, `${label}-02-newest-only`)

  await liveChip.getByRole("button", { name: "More options" }).click()
  const mute = page.getByRole("menuitem", { name: "Don't suggest this" })
  await mute.waitFor({ timeout: 10_000 })
  await shot(page, `${label}-03-more-options`)
  await mute.click()
  await livePair
    .locator("[data-workflow-suggestion-receipt]")
    .waitFor({ timeout: 10_000 })
  await assertSaveLinkUnderReply(livePair, "muted")
  await answeredIn(livePair).scrollIntoViewIfNeeded()
  await assertNoJumpToLatest(page, `${label} receipt`)
  await shot(page, `${label}-04-muted-receipt`)

  await answeredIn(livePair).locator("[data-save-as-workflow]").click()
  await assertDraftEditor(page, label, repository)
  await shot(page, `${label}-05-review`)
  await stepCard(page, 1).scrollIntoViewIfNeeded()
  await shot(page, `${label}-06-review-steps`)
  await stepCard(page, 3).scrollIntoViewIfNeeded()
  await shot(page, `${label}-07-review-step3`)

  // The graph editor link reads from the left edge, like Add step.
  const graphLink = page.getByRole("button", {
    name: "Need branches or loops? Open the graph editor",
  })
  const addStep = page.getByRole("button", { name: "Add step" })
  const [graphBox, addBox] = await Promise.all([
    graphLink.boundingBox(),
    addStep.boundingBox(),
  ])
  assert(
    graphBox && addBox && Math.abs(graphBox.x - addBox.x) < 2,
    "The graph editor link is left-aligned with Add step"
  )
  assert.equal(
    await graphLink.evaluate((el) => getComputedStyle(el).textAlign),
    "left"
  )
  await page
    .getByRole("button", { name: "Create workflow" })
    .scrollIntoViewIfNeeded()
  await shot(page, `${label}-08-review-schedule-consent`)

  const step1 = stepCard(page, 1)
  await step1
    .getByRole("button", { name: "Ask before step 1 reads web pages" })
    .click()
  const cantAsk = step1.locator("p[role=status]", { hasText: CANT_ASK })
  await cantAsk.waitFor()
  // Undo stays in the sentence, not on a line of its own.
  const undo = cantAsk.getByRole("button", { name: "Undo", exact: true })
  const [sentenceBox, undoBox] = await Promise.all([
    cantAsk.boundingBox(),
    undo.boundingBox(),
  ])
  assert(
    sentenceBox && undoBox && undoBox.x > sentenceBox.x + 8,
    "Undo continues the sentence's last line"
  )
  await step1.scrollIntoViewIfNeeded()
  await shot(page, `${label}-09-code-step-cant-ask`)
  await undo.click()
  await createAndVerify(page, label, liveId, repository, ["read_links"], {
    page: `${label}-10-created-page`,
    list: `${label}-11-list`,
  })
  const answers = await readSession<Record<string, { status: string }>>(
    page,
    "ditto.simulator.workflow-suggestions"
  )
  assert.equal(answers?.[liveId]?.status, "muted", "Mute is final")
  await page.context().close()
}

// ---------------------------------------------------------------------------
// Trying it once, honest outcomes, the proposal card (both widths)
// ---------------------------------------------------------------------------

const TRIED_SHORT =
  "It didn't work fully when tried. You can still create it, or change something first."
const HELD = "Didn't actually post to Slack while trying."

async function openSavedReview(page: Page) {
  const seeded = pair(page, SEEDED_PAIR)
  const chip = chipIn(seeded)
  await chip.waitFor({ timeout: 30_000 })
  await chip.scrollIntoViewIfNeeded()
  await chip
    .getByRole("button", { name: "Save as workflow", exact: true })
    .click()
  await page
    .getByText("From your chat · review and create", { exact: true })
    .waitFor({ timeout: 20_000 })
}

async function rehearsal(
  viewport: { width: number; height: number },
  tag: string
) {
  const label = `try-${tag}`
  const page = await openScenario(viewport)
  // The progression end-to-end testing asked for: falls short and comes back
  // repaired, then passes on Try again.
  await simCall(page, "setRehearsalScript", ["repair", "passed"])
  await openSavedReview(page)
  const status = main(page).locator("[data-rehearsal]").first()
  await page.getByText("Trying it once…", { exact: true }).waitFor()
  await shot(page, `${label}-01-trying`)
  const create = page.getByRole("button", { name: "Create workflow" })
  assert(await create.isEnabled(), `${label}: Create never waits for the try`)

  // Repaired: the draft changes, the fix is named, the changed step marked.
  const fix = main(page).locator("[data-rehearsal-fix]")
  await fix.waitFor({ timeout: 15_000 })
  assert.match(
    (await fix.innerText()).replace(/\s+/g, " "),
    /^Ditto fixed it: Made the first step an AI step, so it reads every release note instead of stopping at the first\. Undo fix$/
  )
  assert.equal(await status.getAttribute("data-rehearsal"), "partial")
  assert.match(
    await status.innerText(),
    /Tried it: Found all 5 pull requests, but read only 2 of 4 release notes/
  )
  await page.getByText(HELD, { exact: true }).waitFor()
  const step1 = stepCard(page, 1)
  await step1
    .getByText("Find merged pull requests and read their notes")
    .waitFor()
  assert.equal(await step1.locator("[data-step-changed]").count(), 1)
  assert.equal(
    await stepCard(page, 2).locator("[data-step-changed]").count(),
    0,
    `${label}: only the changed step is marked`
  )
  assert.equal(
    await main(page)
      .getByText(/costMillicents|\$\d|millicent/)
      .count(),
    0,
    `${label}: no cost shown`
  )
  await shot(page, `${label}-02-repaired`)

  // What happened, behind one disclosure.
  await status.getByRole("button", { name: /Show what happened/ }).click()
  await status.getByText(/First try: Found the pull requests/).waitFor()
  await shot(page, `${label}-03-what-happened`)

  // One sentence above Create, which stays enabled.
  await create.scrollIntoViewIfNeeded()
  await page.getByText(TRIED_SHORT, { exact: true }).waitFor()
  assert(await create.isEnabled(), `${label}: Create stays enabled`)
  await shot(page, `${label}-04-above-create`)

  // Undo fix restores the draft as drafted.
  await fix.getByRole("button", { name: "Undo fix" }).click()
  await step1.getByText("Collect merged pull requests").waitFor()
  assert.equal(await main(page).locator("[data-step-changed]").count(), 0)
  // Try again, on request only: passes this time.
  await status.getByRole("button", { name: "Try again" }).click()
  await page.getByText("Trying it once…", { exact: true }).waitFor()
  await main(page)
    .locator('[data-rehearsal="passed"]')
    .waitFor({ timeout: 15_000 })
  assert.match(
    await main(page).locator('[data-rehearsal="passed"]').innerText(),
    /Tried it: Found all 5 merged pull requests and their release notes/
  )
  assert.equal(await page.getByText(TRIED_SHORT).count(), 0)
  await page
    .getByRole("button", { name: "Cancel" })
    .first()
    .evaluate((el) => el.scrollIntoView({ block: "start" }))
  await shot(page, `${label}-05-passed`)
  await page.context().close()

  // Switched off: nothing about trying.
  const off = await openScenario(viewport)
  await simCall(off, "setRehearsalUnavailable", true)
  await openSavedReview(off)
  await off.waitForTimeout(800)
  assert.equal(
    await main(off).locator("[data-rehearsal]").count(),
    0,
    `${label}: trying switched off shows nothing`
  )
  await off.context().close()
}

async function outcomes(
  viewport: { width: number; height: number },
  tag: string
) {
  const label = `outcome-${tag}`
  const page = await openScenario(viewport)
  await simCall(page, "openSettingsTab", "workflows")
  const row = page
    .locator("#main-content .workflow-directory-row", {
      hasText: "Weekly AI news",
    })
    .first()
  await row.waitFor({ timeout: 20_000 })
  await row.getByText("Last run found nothing", { exact: true }).waitFor()
  assert.equal(await row.getByText(/Completed/).count(), 0)
  await row.scrollIntoViewIfNeeded()
  await shot(page, `${label}-01-list-row`)

  // Its page: the second step's goal names the first step, not `news.results`.
  await row.getByRole("button", { name: /Weekly AI news/ }).click()
  const token = main(page).locator("[data-step-token]").first()
  await token.waitFor({ timeout: 10_000 })
  assert.equal(await token.innerText(), "Find this week's AI news")
  assert.equal(
    await main(page)
      .getByText(/news\.results/)
      .count(),
    0
  )

  // Run it: finished, but found nothing; data behind Show data.
  await main(page).getByRole("button", { name: "Run now" }).first().click()
  await main(page)
    .getByText("Finished, but found nothing", { exact: true })
    .waitFor({ timeout: 20_000 })
  assert.equal(
    await main(page)
      .getByText(/^Completed/)
      .count(),
    0
  )
  const text = await main(page).innerText()
  assert(
    !text.includes('{"reasoning"'),
    `${label}: no raw JSON on the run page`
  )
  await shot(page, `${label}-02-run-page`)
  const firstStep = main(page).getByRole("button", {
    name: /Find this week's AI news/,
  })
  await firstStep.click()
  assert.equal(await firstStep.getAttribute("aria-expanded"), "true")
  assert(!(await main(page).innerText()).includes('{"reasoning"'))
  await firstStep.scrollIntoViewIfNeeded()
  await shot(page, `${label}-03-show-data`)

  // Back to workflow leaves the run (the bug: it did nothing).
  await main(page)
    .getByRole("button", { name: "Back to workflow", exact: true })
    .click()
  await main(page)
    .getByRole("button", { name: "Back to workflow", exact: true })
    .waitFor({ state: "detached", timeout: 5_000 })
  assert(
    !page.url().includes("run="),
    `${label}: the run is left (${page.url()})`
  )
  await main(page).getByText("Run history").waitFor()

  // Fix it, from the run: the editor asks what should change, filled in.
  await main(page)
    .locator("section", {
      has: page.getByRole("heading", { name: "Run history" }),
    })
    .last()
    .getByRole("button")
    .first()
    .click()
  await main(page)
    .getByText("Finished, but found nothing", { exact: true })
    .waitFor({ timeout: 20_000 })
  await main(page).getByRole("button", { name: "Fix it" }).click()
  const describe = page.locator("#wf-describe")
  await describe.waitFor({ timeout: 15_000 })
  assert.equal(
    await describe.inputValue(),
    "The last run found nothing. Make it find results."
  )
  await shot(page, `${label}-04-fix-it`)
  await page.context().close()
}

async function runInputs(
  viewport: { width: number; height: number },
  tag: string
) {
  const label = `inputs-${tag}`
  const page = await openScenario(viewport)
  await openSavedReview(page)
  // Started by hand, so Run now asks for its inputs.
  await page.getByLabel("Only when I start it").check()
  await page.getByRole("button", { name: "Create workflow" }).click()
  await page
    .getByText("From your chat · review and create", { exact: true })
    .waitFor({ state: "detached", timeout: 20_000 })
  await main(page).getByRole("button", { name: "Run now" }).first().click()
  const field = main(page)
    .getByLabel(/Repository/)
    .first()
  await field.waitFor({ timeout: 10_000 })
  assert.equal(await field.inputValue(), "ditto-assistant/backend")
  assert.equal(await main(page).getByText("(required)").count(), 0)
  assert.equal(
    await main(page)
      .getByText(/default:/)
      .count(),
    0
  )
  await field.scrollIntoViewIfNeeded()
  await shot(page, `${label}-01-prompt`)
  await page.context().close()
}

async function proposalCard(
  viewport: { width: number; height: number },
  tag: string
) {
  const label = `card-${tag}`
  const page = await openScenario(viewport)
  await simCall(page, "openThread", "sim-workflow-proposal-long")
  const card = page
    .locator(
      '[data-message-id="sim-workflow-proposal-long-card"] [data-recipe-proposal-card]'
    )
    .first()
  await card.waitFor({ timeout: 20_000 })
  await card.evaluate((el) => el.scrollIntoView({ block: "center" }))
  await page.waitForTimeout(500)
  assert.equal(
    (
      await card.locator("[data-auto-approve] span span").nth(1).innerText()
    ).trim(),
    "reads web pages",
    `${label}: each auto-run tool once, in plain words`
  )
  assert.equal(await card.locator("[data-implications]").count(), 0)
  assert.equal(await card.getByText(/destructive/i).count(), 0)
  await shot(page, `${label}-01-proposal`)
  const before = await card.evaluate((el) => el.getBoundingClientRect().top)
  await card.getByRole("button", { name: "Create workflow" }).click()
  await card
    .getByRole("button", { name: /Open/ })
    .first()
    .waitFor({ timeout: 15_000 })
  await page.waitForTimeout(2_600)
  const after = await card.evaluate((el) => el.getBoundingClientRect().top)
  assert(
    Math.abs(after - before) < 3,
    `${label}: the card stays where it was clicked (${before} → ${after})`
  )
  assert.equal(
    await page.locator("[data-sonner-toast]").count(),
    0,
    `${label}: no toast over the chat`
  )
  await shot(page, `${label}-02-created`)
  await page.context().close()
}

async function recommendationsOff() {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  })
  const page = await context.newPage()
  pages.push(page)
  page.on("pageerror", (error) => issues.push(`pageerror: ${error.message}`))
  await page.goto(`${BASE}/?scenario=workflow-recommendations`, {
    waitUntil: "domcontentloaded",
  })
  await page.waitForFunction(() => !!window.__dittoSimulator, undefined, {
    timeout: 30_000,
  })
  await simCall(page, "openSettingsTab", "workflows")
  await page.getByText("Suggested for you").waitFor({ timeout: 20_000 })
  await simCall(page, "setRecommendationsUnavailable", true)
  await page
    .getByText("Suggested for you")
    .waitFor({ state: "detached", timeout: 10_000 })
  assert.equal(await page.locator("[data-sonner-toast]").count(), 0)
  await context.close()
}

const pages: Page[] = []
// WORKFLOW_FROM_CHAT_ONLY=try,card runs just those sections (a local aid).
const only = process.env.WORKFLOW_FROM_CHAT_ONLY?.split(",").filter(Boolean)
const section = async (name: string, run: () => Promise<void>) => {
  if (!only || only.includes(name)) await run()
}
try {
  await section("review", desktop)
  await section("review", mobile)
  for (const [viewport, tag] of [
    [{ width: 1440, height: 900 }, "desktop"],
    [{ width: 390, height: 844 }, "mobile"],
  ] as const) {
    await section("try", () => rehearsal(viewport, tag))
    await section("outcome", () => outcomes(viewport, tag))
    await section("inputs", () => runInputs(viewport, tag))
    await section("card", () => proposalCard(viewport, tag))
  }
  await section("suggestions", recommendationsOff)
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
