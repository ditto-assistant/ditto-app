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
 * Trying it once (both widths): a try never starts by itself. The review
 * opens with one quiet line ("Try it once" and "Runs it now without posting
 * or sending anything. Free."), and nothing is sent to the backend until it
 * is tapped; the request says `initiatedBy: "user"`. While it runs it says
 * "Trying it once… nothing is posted or sent." with Cancel. The first try
 * falls short and a fix comes back as an offer ("Ditto has a fix: …", what
 * it changes, Use fix): the draft is untouched until Use fix, which marks the
 * changed step and offers Undo. What the try held back and what it couldn't
 * cover are said under the result, a sentence sits above an enabled Create,
 * and Try again passes. The daily limit says the workflow can still be
 * created; a needed input with no usual value explains why a try needs one
 * and takes it in a small field; switched off, nothing about trying shows.
 *
 * Creating once (both widths): a scheduled workflow whose needed input has no
 * usual value can't be created, and the input says why; a schedule that fails
 * to save says "The workflow was created, but its schedule wasn't saved. Try
 * again." and the retry saves only the schedule (one workflow in all); an app
 * a step needs that isn't connected is said on the step with Connect.
 *
 * Flags (both widths): with `workflow_from_chat` off there is no "Save as
 * workflow" anywhere in the chat, no chip, and no chat-menu item; with
 * `workflow_inline_suggestions` off there is no chip but the Details-row
 * link stays; a cold start with a flag off never flashes what it hides.
 *
 * The chip reports itself seen once it has been on screen for a second, the
 * offer is accepted only when the workflow is created (cancelling the review
 * leaves the chip), and an offer that arrives after the next message was
 * sent stays quiet: nothing is added under its turn and nothing moves.
 * A chat workflow's first run shows what the first-run check found; a later
 * run that finds nothing says "Finished. Nothing new this time."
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
 * Failed runs explain themselves (both widths): "Pricing comparison" fails
 * its first run because the step's answer couldn't be formatted. Its run page
 * says "This run stopped at step 1: “Research and compare pricing”." and the
 * backend's plain reason, with Run again as the one filled button and Open
 * workflow beside it; the technical error waits under "Show error details",
 * and "step 0" is nowhere. Run again lands on a new run that completes. A
 * failure with no plain reason keeps the usual copy and Open workflow. In a
 * chat, a card's inline run status says the reason, or "Stopped at step 2:
 * …", never the raw error, and keeps Open run. While a fix is on offer, "Show
 * what happened" opens to what the fix did when Ditto tried it. A step that
 * finishes with suggested next steps is created with `suggestNextSteps: true`
 * from the review and from a chat card.
 *
 * Run against `bun run simulator --host 127.0.0.1 --port 3001` (or set
 * SIMULATOR_URL). Screenshots land in WORKFLOW_FROM_CHAT_SHOTS (default
 * .tmp/sim-shots-v5). PLAYWRIGHT_CHROME_PATH runs a local Chrome instead of
 * the Playwright-managed one.
 */
import { strict as assert } from "node:assert"
import { mkdir } from "node:fs/promises"
import { chromium, type Locator, type Page } from "playwright"

/** Escapes every regular-expression metacharacter, so text matches literally. */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001").replace(
  /\/$/,
  ""
)
const OUT = process.env.WORKFLOW_FROM_CHAT_SHOTS ?? ".tmp/sim-shots-v5"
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
const TRY_LINE =
  "Try it once Runs it now without posting or sending anything. Free."
const TRYING = "Trying it once… nothing is posted or sent."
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

async function openScenario(
  viewport: { width: number; height: number },
  // Flags to boot with (kept in sessionStorage, as setFlags keeps them).
  flags?: Record<string, boolean>
) {
  // A fixed zone: "When it runs" names the zone its times are in.
  const context = await browser.newContext({
    viewport,
    timezoneId: "America/New_York",
    locale: "en-US",
  })
  const page = await context.newPage()
  if (flags)
    await page.addInitScript((value) => {
      sessionStorage.setItem("ditto-simulator-flags", JSON.stringify(value))
    }, flags)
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
  // A try only ever starts from a tap; when one is tapped below it passes,
  // unless the section scripts otherwise (rehearsal()).
  await simCall(page, "setRehearsalScript", ["passed"])
  return page
}

type SimExtras = {
  setRehearsalScript: (outcomes: string[]) => void
  setRehearsalUnavailable: (off: boolean) => void
  setRecommendationsUnavailable: (off: boolean) => void
  setFlags: (flags: Record<string, boolean>) => Promise<void>
  setDisconnectedApps: (apps: string[]) => Promise<void>
  failNextScheduleSave: (count?: number) => void
  setFirstRunCheck: (check: { verdict: string; summary: string } | null) => void
  failNextRun: (kind: "output_format" | "error" | null) => void
  openSettingsTab: (tab: string) => void
  openThread: (id: string | null) => void
  emitChatFrame: (frame: Record<string, unknown>) => boolean
}

interface RequestLog {
  tries: Array<{ initiatedBy?: string; inputs?: Record<string, unknown> }>
  draftEntries: string[]
  seenSuggestions: string[]
}
/** What the app has asked the simulated backend for (tries, drafts, seen). */
const requestLog = (page: Page) =>
  page.evaluate(() =>
    (
      window.__dittoSimulator as unknown as {
        workflowRequestLog: () => unknown
      }
    ).workflowRequestLog()
  ) as Promise<RequestLog>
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
      // Awaited: setFlags and setDisconnectedApps resolve once the app has
      // re-read what changed.
      return Promise.resolve(sim[n as string]!(...(a as unknown[]))).then(
        () => undefined
      )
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
  await page.waitForTimeout(1_800)
  // Jump to latest is an overlay on the feed (DITTO-2108). The old check read
  // a composer deck panel that no longer exists, so it could not fail.
  const state = await page.evaluate(() => {
    const jump = document.querySelector<HTMLElement>(
      '.messages-container [data-testid="chat-jump-to-latest"]'
    )
    const scroller = document.querySelector<HTMLElement>(
      ".messages-scroll-view"
    )
    return {
      shown: !!jump && jump.getClientRects().length > 0,
      // Column-reverse: native scrollTop is 0 at the latest message.
      below: scroller ? Math.max(0, -scroller.scrollTop) : null,
    }
  })
  assert.equal(
    state.shown,
    false,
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
    await page.getByTestId("workflow-starters").count(),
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
  // …with the zone its times are in.
  assert.equal(
    (await suggestedLine.innerText()).replace(/\s+/g, " ").trim(),
    "Mondays at 9:00 · America/New York · Suggested from your chat Edit"
  )
  // The picker waits behind Edit.
  assert.equal(
    await main.getByRole("combobox").count(),
    0,
    `${where}: no schedule picker until Edit`
  )

  // Trying is offered, never started: one quiet line, and nothing has been
  // asked of the backend by opening the draft.
  const tryLine = main.locator('[data-rehearsal="idle"]')
  await tryLine.waitFor()
  assert.equal(
    (await tryLine.innerText()).replace(/\s+/g, " ").trim(),
    TRY_LINE,
    `${where}: the try is a tap, and says what it does`
  )
  await page.waitForTimeout(1_200)
  assert.equal(
    await main.locator('[data-rehearsal="trying"]').count(),
    0,
    `${where}: no try starts by itself`
  )
  assert.deepEqual(
    (await requestLog(page)).tries,
    [],
    `${where}: opening a draft asks the backend for no try`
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
  idempotencyKey?: string
  entry?: string
  scheduled?: boolean
  inputSchema?: Array<{
    name: string
    label?: string
    type: string
    default?: unknown
  }>
  steps: Array<{
    name: string
    kind: string
    goal?: string
    autoApproveTools?: string[]
    suggestNextSteps?: boolean
  }>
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
  // The draft's research step finishes with suggested next steps. Neither
  // editor has a control for it, so it is sent as it was drafted: said on
  // that step, with its goal as written, and left out everywhere else.
  assert.deepEqual(
    body.steps.map((s) => s.suggestNextSteps ?? null),
    [null, true, null],
    `${label}: suggestNextSteps is sent on the step that has it`
  )
  assert(
    body.steps.every((s) => !(s.goal ?? "").includes("as JSON")),
    `${label}: no answer-format instruction in a saved goal`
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
  // Where it started and whether it is scheduled, for the created event;
  // and (on a fresh create) the review's one idempotency key.
  assert.equal(body.entry, "chip", `${label}: the entry point is sent`)
  assert.equal(body.scheduled, true, `${label}: scheduled is sent`)
  if (sent[0]!.method === "POST")
    assert.match(
      body.idempotencyKey ?? "",
      /^wf-/,
      `${label}: Create carries the review's idempotency key`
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
  // "Don't suggest this" says what it covers.
  await chip.getByText("for tasks like this one", { exact: true }).waitFor()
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

  // On screen for a second: the chip reported itself seen, once.
  await page.waitForTimeout(1_600)
  assert.deepEqual(
    (await requestLog(page)).seenSuggestions.filter((id) => id === liveId),
    [liveId],
    "The chip is reported seen once it has been on screen"
  )
  await liveChip
    .getByRole("button", { name: "Save as workflow", exact: true })
    .click()
  const repository = "ditto-assistant/ditto-app"
  await assertDraftEditor(page, label, repository)
  // Opening the draft is not an answer: the offer is still open.
  assert.equal(
    (
      await readSession<Record<string, { status: string }>>(
        page,
        "ditto.simulator.workflow-suggestions"
      )
    )?.[liveId],
    undefined,
    "Opening the draft doesn't accept the offer"
  )
  assert.deepEqual(
    (await requestLog(page)).draftEntries.at(-1),
    "chip",
    "The draft request says it started from the chip"
  )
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
  assert.equal(
    answers?.[liveId]?.status,
    "accepted",
    "Creating the workflow records accepted"
  )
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
  // It says what it covers.
  const mute = page.getByRole("menuitem", {
    name: /Don't suggest this\s*for tasks like this one/,
  })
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
  // Muted, then created from that turn after all: that accepts it.
  assert.equal(
    answers?.[liveId]?.status,
    "accepted",
    "Creating the workflow accepts a muted offer"
  )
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

const USE_FIX_NOTE =
  "Made the first step an AI step, so it reads every release note instead of stopping at the first."
const FIRST_TRY =
  "Found the pull requests, but read none of their release notes"
const FIXED_TRY =
  "Found all 5 pull requests, but read only 2 of 4 release notes"
const LIMIT_LINE =
  '"Collect merged pull requests" was tried on the first 2 of 4 items. A real run does all of them.'

async function rehearsal(
  viewport: { width: number; height: number },
  tag: string
) {
  const label = `try-${tag}`
  const page = await openScenario(viewport)
  // The progression end-to-end testing asked for: falls short with a fix on
  // offer, then passes on Try again.
  await simCall(page, "setRehearsalScript", ["repair", "passed"])
  await openSavedReview(page)
  const status = main(page).locator("[data-rehearsal]").first()
  const create = page.getByRole("button", { name: "Create workflow" })

  // Nothing starts by itself: one quiet line, and no request.
  await page.waitForTimeout(1_500)
  assert.equal(await status.getAttribute("data-rehearsal"), "idle")
  assert.equal((await status.innerText()).replace(/\s+/g, " ").trim(), TRY_LINE)
  assert.deepEqual((await requestLog(page)).tries, [], `${label}: no auto-try`)
  await shot(page, `${label}-01-offer`)

  // The tap: it says nothing is posted or sent, and can be cancelled.
  await status.getByRole("button", { name: "Try it once" }).click()
  await page.getByText(TRYING, { exact: true }).waitFor()
  await status.getByRole("button", { name: "Cancel", exact: true }).waitFor()
  await shot(page, `${label}-02-trying`)
  assert(await create.isEnabled(), `${label}: Create never waits for the try`)
  const tries = (await requestLog(page)).tries
  assert.equal(tries.length, 1, `${label}: one try, from the tap`)
  assert.equal(
    tries[0]?.initiatedBy,
    "user",
    `${label}: the try says the person asked for it`
  )

  // A fix on offer: said, with what it would change. Nothing has changed.
  const fix = main(page).locator("[data-rehearsal-fix]")
  await fix.waitFor({ timeout: 15_000 })
  assert.match(
    (await fix.locator("p").first().innerText()).replace(/\s+/g, " "),
    new RegExp(`^Ditto has a fix: ${escapeRegExp(USE_FIX_NOTE)} Use fix$`)
  )
  assert.deepEqual(
    (await fix.locator("li").allInnerTexts()).map((x) => x.trim()),
    [
      "Step 1 becomes an AI step: Find merged pull requests and read their notes",
    ],
    `${label}: what the fix changes`
  )
  const step1 = stepCard(page, 1)
  await step1.getByText("Collect merged pull requests").waitFor()
  assert.equal(
    await main(page).locator("[data-step-changed]").count(),
    0,
    `${label}: the draft is untouched until Use fix`
  )
  // What is reported is the try of the draft on screen: the first one.
  assert.match(await status.innerText(), new RegExp(`Tried it: ${FIRST_TRY}`))
  await page.getByText(HELD, { exact: true }).waitFor()
  await page.getByText(LIMIT_LINE, { exact: true }).waitFor()
  assert.equal(
    await main(page)
      .getByText(/costMillicents|\$\d|millicent/)
      .count(),
    0,
    `${label}: no cost shown`
  )
  // Nothing was saved either: an offered fix is never autosaved.
  await page.waitForTimeout(1_500)
  const drafts =
    (
      await readSession<RecipeWrite[]>(page, "ditto-simulator-recipe-writes")
    )?.filter((w) => w.body?.status === "draft") ?? []
  assert.equal(drafts.length, 0, `${label}: an offered fix is not saved`)
  await shot(page, `${label}-03-fix-offered`)

  // While the fix is on offer the try still opens to what happened: what the
  // fix did when Ditto tried it, step by step, under the first try's line.
  const see = status.getByRole("button", { name: /Show what happened/ })
  assert.equal(await see.getAttribute("aria-expanded"), "false")
  await see.click()
  const details = status.locator("[data-rehearsal-details]")
  await details
    .getByText(`With Ditto's fix: ${FIXED_TRY}`, { exact: true })
    .waitFor()
  await details
    .getByText("Find merged pull requests and read their notes", {
      exact: true,
    })
    .waitFor()
  await details
    .getByText(/Read the notes for 2 of 4 dependency bumps/)
    .waitFor()
  assert.equal(
    await details.locator("li").count(),
    3,
    `${label}: every step of the fix's try is listed`
  )
  // Opening it changed nothing: the fix is still only an offer.
  await fix.getByRole("button", { name: "Use fix" }).waitFor()
  await step1.getByText("Collect merged pull requests").waitFor()
  assert.equal((await requestLog(page)).tries.length, 1)
  await status.scrollIntoViewIfNeeded()
  await shot(page, `${label}-03b-fix-offered-what-happened`)
  await status.getByRole("button", { name: /Hide what happened/ }).click()
  await details.waitFor({ state: "detached" })

  // Use fix: the draft changes, the changed step is marked, Undo is offered.
  await fix.getByRole("button", { name: "Use fix" }).click()
  await step1
    .getByText("Find merged pull requests and read their notes")
    .waitFor()
  assert.equal(await step1.locator("[data-step-changed]").count(), 1)
  assert.equal(
    await stepCard(page, 2).locator("[data-step-changed]").count(),
    0,
    `${label}: only the changed step is marked`
  )
  const used = main(page).locator("[data-rehearsal-fix-used]")
  assert.match(
    (await used.innerText()).replace(/\s+/g, " "),
    /^Using Ditto's fix: .+ Undo$/
  )
  assert.equal(await status.getAttribute("data-rehearsal"), "partial")
  assert.match(await status.innerText(), new RegExp(`Tried it: ${FIXED_TRY}`))
  // The fix used nothing the draft couldn't: the consent line is unchanged.
  assert.equal(
    (await page.locator("#wf-auto-run").innerText()).trim(),
    AUTO_RUN
  )
  await shot(page, `${label}-04-fix-used`)

  // What happened, behind one disclosure.
  await status.getByRole("button", { name: /Show what happened/ }).click()
  await status.getByText(/First try: Found the pull requests/).waitFor()
  await shot(page, `${label}-05-what-happened`)

  // One sentence above Create, which stays enabled.
  await create.scrollIntoViewIfNeeded()
  await page.getByText(TRIED_SHORT, { exact: true }).waitFor()
  assert(await create.isEnabled(), `${label}: Create stays enabled`)
  await shot(page, `${label}-06-above-create`)

  // Undo puts the draft back as drafted, with the fix on offer again.
  await used.getByRole("button", { name: "Undo", exact: true }).click()
  await step1.getByText("Collect merged pull requests").waitFor()
  assert.equal(await main(page).locator("[data-step-changed]").count(), 0)
  await fix.getByRole("button", { name: "Use fix" }).waitFor()
  // Try again, on request only: passes this time.
  await status.getByRole("button", { name: "Try again" }).click()
  await page.getByText(TRYING, { exact: true }).waitFor()
  await main(page)
    .locator('[data-rehearsal="passed"]')
    .waitFor({ timeout: 15_000 })
  assert.match(
    await main(page).locator('[data-rehearsal="passed"]').innerText(),
    /Tried it: Found all 5 merged pull requests and their release notes/
  )
  assert.equal(await page.getByText(TRIED_SHORT).count(), 0)
  assert.equal((await requestLog(page)).tries.length, 2)
  await page
    .getByRole("button", { name: "Cancel" })
    .first()
    .evaluate((el) => el.scrollIntoView({ block: "start" }))
  await shot(page, `${label}-07-passed`)
  await page.context().close()

  // Cancel stops the wait; today's tries used up; a fix that wasn't found.
  const other = await openScenario(viewport)
  await simCall(other, "setRehearsalScript", ["stuck", "limit", "nofix"])
  await openSavedReview(other)
  const line = main(other).locator("[data-rehearsal]").first()
  await line.getByRole("button", { name: "Try it once" }).click()
  await other.getByText(TRYING, { exact: true }).waitFor()
  await line.getByRole("button", { name: "Cancel", exact: true }).click()
  await main(other).locator('[data-rehearsal="idle"]').waitFor()
  await line.getByRole("button", { name: "Try it once" }).click()
  const limit = main(other).locator('[data-rehearsal="limit"]')
  await limit.waitFor({ timeout: 10_000 })
  assert.equal(
    (await limit.innerText()).trim(),
    "You've used today's tries. You can still create it."
  )
  assert(
    await other.getByRole("button", { name: "Create workflow" }).isEnabled(),
    `${label}: Create works with today's tries used up`
  )
  await shot(other, `${label}-08-daily-limit`)
  await other.context().close()

  const nofix = await openScenario(viewport)
  await simCall(nofix, "setRehearsalScript", ["nofix"])
  await openSavedReview(nofix)
  await main(nofix).getByRole("button", { name: "Try it once" }).click()
  const note = main(nofix).locator("[data-rehearsal-fix-note]")
  await note.waitFor({ timeout: 15_000 })
  assert.equal(
    (await note.innerText()).trim(),
    "Couldn't fix it automatically."
  )
  assert.equal(await note.locator("button").count(), 0)
  assert.equal(
    await main(nofix)
      .getByText(/Ditto has a fix/)
      .count(),
    0
  )
  await shot(nofix, `${label}-09-no-fix`)
  await nofix.context().close()

  // Switched off: nothing about trying.
  const off = await openScenario(viewport)
  await simCall(off, "setRehearsalUnavailable", true)
  await openSavedReview(off)
  await main(off).getByRole("button", { name: "Try it once" }).click()
  await off.waitForTimeout(800)
  assert.equal(
    await main(off).locator("[data-rehearsal]").count(),
    0,
    `${label}: trying switched off shows nothing`
  )
  await off.context().close()
}

/** Open the inputs form and clear an input's usual value. */
async function clearUsualValue(page: Page, index: number) {
  await page
    .getByRole("button", { name: "Edit the things that change each time" })
    .click()
  const usual = page.locator('#main-content [id$="-usual"]').nth(index)
  await usual.fill("")
  return usual
}

/**
 * A scheduled workflow can't ask: a needed input with no usual value keeps
 * Create waiting, said on that input. A try can still be given a value.
 */
async function blockedInput(
  viewport: { width: number; height: number },
  tag: string
) {
  const label = `blocked-${tag}`
  const page = await openScenario(viewport)
  await openSavedReview(page)
  const create = page.getByRole("button", { name: "Create workflow" })
  assert(await create.isEnabled())
  const usual = await clearUsualValue(page, 0)
  const message = main(page).locator("[data-needs-usual-value]")
  await message.waitFor()
  assert.equal(
    (await message.innerText()).trim(),
    "A scheduled run can't ask for this. Add a usual value, or run it only when you start it."
  )
  assert.equal(await usual.getAttribute("aria-invalid"), "true")
  assert(await create.isDisabled(), `${label}: Create waits`)
  await page
    .getByText("“Repository” needs a usual value before this can be scheduled.")
    .waitFor()
  await usual.scrollIntoViewIfNeeded()
  await shot(page, `${label}-01-input`)
  await create.scrollIntoViewIfNeeded()
  await shot(page, `${label}-02-create-waits`)

  // A try needs a value too: it says why, and takes one for the try only.
  const needs = main(page).locator("[data-rehearsal-needs]")
  await needs.scrollIntoViewIfNeeded()
  assert.equal(
    (await needs.locator("p").innerText()).trim(),
    "A try needs a value for Repository. It's used for this try only."
  )
  const tryIt = main(page).getByRole("button", { name: "Try it once" })
  assert(await tryIt.isDisabled(), `${label}: no try without a value`)
  await needs.locator("input").fill("ditto-assistant/backend")
  assert(await tryIt.isEnabled())
  await page
    .getByRole("button", { name: "Cancel" })
    .first()
    .evaluate((el) => el.scrollIntoView({ block: "start" }))
  await shot(page, `${label}-03-try-needs-value`)
  await tryIt.click()
  await main(page)
    .locator('[data-rehearsal="passed"]')
    .waitFor({ timeout: 15_000 })
  assert.deepEqual((await requestLog(page)).tries.at(-1)?.inputs, {
    repository: "ditto-assistant/backend",
    days_back: 7,
  })
  // The value was for the try: the input still has no usual value.
  assert.equal(await usual.inputValue(), "")
  assert(await create.isDisabled())

  // The other way out: run it only when started.
  await page.getByLabel("Only when I start it").check()
  assert(await create.isEnabled(), `${label}: not scheduled, so it may ask`)
  assert.equal(await message.count(), 0)
  await page.context().close()
}

/** The schedule fails after the workflow was created: one workflow, ever. */
async function createFailure(
  viewport: { width: number; height: number },
  tag: string
) {
  const label = `create-${tag}`
  const page = await openScenario(viewport)
  await openSavedReview(page)
  await simCall(page, "failNextScheduleSave", 1)
  await page.getByRole("button", { name: "Create workflow" }).click()
  const message = page.locator("#wf-schedule-unsaved")
  await message.waitFor({ timeout: 15_000 })
  assert.equal(
    (await message.innerText()).replace(/\s+/g, " ").trim(),
    "The workflow was created, but its schedule wasn't saved. Try again."
  )
  // Said in place, once: no toast on top of it, and nothing untrue left.
  assert.equal(await page.locator("[data-sonner-toast]").count(), 0)
  assert.equal(
    await page.getByRole("button", { name: "Create workflow" }).count(),
    0
  )
  const retry = page.getByRole("button", { name: "Try again", exact: true })
  await retry.scrollIntoViewIfNeeded()
  await shot(page, `${label}-01-schedule-unsaved`)
  const before = (await createWrites(page)).length
  assert.equal(before, 1, `${label}: the workflow was written once`)
  await retry.click()
  await page
    .getByText("From your chat · review and create", { exact: true })
    .waitFor({ state: "detached", timeout: 20_000 })
  assert.equal(
    (await createWrites(page)).length,
    before,
    `${label}: the retry wrote only the schedule`
  )
  const recipes =
    (await readSession<Array<{ name: string; status?: string }>>(
      page,
      "ditto-simulator-recipes"
    )) ?? []
  assert.equal(
    recipes.filter((r) => r.name === workflowName("ditto-assistant/backend"))
      .length,
    1,
    `${label}: one workflow, not two`
  )
  await main(page).getByRole("button", { name: "Run now" }).first().waitFor()
  await page.context().close()
}

/** An app a step needs isn't connected: said on the step, with Connect. */
async function connectApp(
  viewport: { width: number; height: number },
  tag: string
) {
  const label = `connect-${tag}`
  const page = await openScenario(viewport)
  await simCall(page, "setDisconnectedApps", ["slack"])
  await openSavedReview(page)
  const step3 = stepCard(page, 3)
  const line = step3.locator("[data-connect-app]")
  await line.waitFor({ timeout: 10_000 })
  assert.equal(
    (await line.innerText()).replace(/\s+/g, " ").trim(),
    "Connect Slack to use this."
  )
  assert.equal(
    await main(page).locator("[data-connect-app]").count(),
    1,
    `${label}: only the app that isn't connected`
  )
  const create = page.getByRole("button", { name: "Create workflow" })
  assert(await create.isEnabled(), `${label}: Create isn't blocked`)
  await page
    .getByText(
      "Slack isn't connected yet. You can create this now; runs will stop where it's needed until you connect it."
    )
    .waitFor()
  await line.scrollIntoViewIfNeeded()
  await shot(page, `${label}-01-step`)
  // Connected: the line goes.
  await simCall(page, "setDisconnectedApps", [])
  await line.waitFor({ state: "detached", timeout: 10_000 })
  await page.context().close()
}

/** With a flag off, its part of the chat is simply not there. */
async function flagsOff(
  viewport: { width: number; height: number },
  tag: string
) {
  const label = `flags-${tag}`
  // A cold start with workflow_from_chat off: nothing may flash and vanish.
  const page = await openScenario(viewport, { workflow_from_chat: false })
  const seeded = pair(page, SEEDED_PAIR)
  await seeded.locator(".chat-response-utility-row").first().waitFor()
  await page.waitForTimeout(1_500)
  const none = async (where: string) => {
    assert.equal(
      await page.locator("[data-workflow-suggestion]").count(),
      0,
      `${where}: no chip`
    )
    assert.equal(
      await page.locator("[data-save-as-workflow]").count(),
      0,
      `${where}: no Save as workflow`
    )
    assert.equal(
      await page.getByText("Save as workflow").count(),
      0,
      `${where}: nothing says Save as workflow`
    )
  }
  await none(`${label} from_chat off`)
  await seeded.scrollIntoViewIfNeeded()
  await shot(page, `${label}-01-chat-no-button`)
  if (viewport.width >= 768) {
    // The chat's menu has no "Make a workflow from this chat".
    const row = page.getByRole("button", { name: /^Chat actions for / }).first()
    await row.click({ force: true })
    await page.getByRole("menuitem", { name: "Rename" }).waitFor()
    assert.equal(
      await page
        .getByRole("menuitem", { name: "Make a workflow from this chat" })
        .count(),
      0,
      `${label}: no chat-menu item`
    )
    await shot(page, `${label}-02-chat-menu`)
    await page.keyboard.press("Escape")
  }
  // Nothing was asked of the gated endpoints.
  const log = await requestLog(page)
  assert.deepEqual(
    [log.tries.length, log.draftEntries.length, log.seenSuggestions.length],
    [0, 0, 0],
    `${label}: no gated request with the flag off`
  )

  // Turned on (a rollout): the chip is there, with no reload.
  await simCall(page, "setFlags", { workflow_from_chat: true })
  await chipIn(seeded).waitFor({ timeout: 10_000 })

  // Only the chip's flag off: no chip, but the turn's own Save stays, on its
  // Details row, exactly one.
  await simCall(page, "setFlags", { workflow_inline_suggestions: false })
  await chipIn(seeded).waitFor({ state: "detached", timeout: 10_000 })
  assert.equal(await page.locator("[data-workflow-suggestion]").count(), 0)
  assert.equal(
    await seeded
      .locator(".chat-response-utility-row [data-save-as-workflow]")
      .count(),
    1,
    `${label}: the Details-row Save stays with only the chip off`
  )
  await shot(page, `${label}-03-chip-off`)
  await page.context().close()
}

/**
 * An offer that lands after the next message was sent stays quiet: nothing
 * is added under its turn, and nothing moves.
 */
async function lateChip() {
  const label = "late-desktop"
  const page = await openScenario({ width: 1440, height: 900 })
  const seeded = pair(page, SEEDED_PAIR)
  // Muting the task stops the simulator offering it after each live turn, so
  // the turns below finish with no offer of their own.
  await chipIn(seeded)
    .getByRole("button", { name: "Don't suggest this", exact: true })
    .click()
  await seeded.locator("[data-workflow-suggestion-receipt]").waitFor()
  const send = async (text: string) => {
    const composer = page.getByPlaceholder("Message Ditto")
    const live = page.locator('[data-message-id^="sim-wfc-live-"]')
    const known = await live.evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-message-id"))
    )
    await composer.fill(text)
    await page
      .locator('button[aria-label="Send message"]')
      .click({ force: true })
    const handle = await page.waitForFunction(
      (ids) =>
        Array.from(
          document.querySelectorAll('[data-message-id^="sim-wfc-live-"]')
        )
          .filter((el) => !el.hasAttribute("data-streaming"))
          .map((el) => el.getAttribute("data-message-id"))
          .find((id) => id && !ids.includes(id)),
      known,
      { timeout: 40_000 }
    )
    return String(await handle.jsonValue())
  }
  const olderId = await send("PR digest for acme/widgets please")
  const newerId = await send("Same PR digest for acme/gadgets please")
  const older = pair(page, olderId)
  const newer = pair(page, newerId)
  // Both finished turns carry the Details-row Save, and no offer.
  await older.locator("[data-save-as-workflow]").first().waitFor()
  await page.waitForTimeout(4_000)
  assert.equal(await page.locator("[data-workflow-suggestion]").count(), 0)
  const measure = () =>
    page.evaluate(
      ([a, b]) => {
        const scroller = document.querySelector<HTMLElement>(
          ".messages-scroll-view"
        )
        const top = (id: string) =>
          document
            .querySelector(`[data-message-id="${id}"]`)
            ?.getBoundingClientRect().top ?? -1
        return {
          scrollTop: scroller?.scrollTop ?? -1,
          scrollHeight: scroller?.scrollHeight ?? -1,
          older: top(a),
          newer: top(b),
        }
      },
      [olderId, newerId] as const
    )
  const before = await measure()
  // The judge's answer for the OLDER turn arrives now, after the next message.
  await page.evaluate((pairId) => {
    const sim = window.__dittoSimulator as unknown as {
      emitChatFrame: (frame: Record<string, unknown>) => boolean
    }
    sim.emitChatFrame({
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
          status: "open",
          stepCount: 7,
          toolCount: 4,
          integrations: ["github"],
          title: "Weekly merged-PR digest",
          signature: "late",
        },
      },
    })
  }, olderId)
  await page.waitForTimeout(1_200)
  const after = await measure()
  assert.deepEqual(after, before, `${label}: nothing moved when it arrived`)
  assert.equal(
    await page.locator("[data-workflow-suggestion]").count(),
    0,
    `${label}: a late offer doesn't ask under an older turn`
  )
  // Its turn keeps its Save exactly where it was: on the Details row.
  assert.equal(
    await older
      .locator(".chat-response-utility-row [data-save-as-workflow]")
      .count(),
    1
  )
  assert.equal(await older.locator("[data-save-as-workflow]").count(), 1)
  assert.equal(await newer.locator("[data-save-as-workflow]").count(), 1)
  // Never reported seen: it was never on screen.
  assert(!(await requestLog(page)).seenSuggestions.includes(olderId))
  await shot(page, `${label}-01-quiet`)
  await page.context().close()
}

/** A chat workflow's first run says what its check found. */
async function firstRun(
  viewport: { width: number; height: number },
  tag: string
) {
  const label = `first-run-${tag}`
  const page = await openScenario(viewport)
  await simCall(page, "setFirstRunCheck", {
    verdict: "partial",
    summary: "It read 2 of the 4 release notes your chat read.",
  })
  await openSavedReview(page)
  await page.getByLabel("Only when I start it").check()
  await page.getByRole("button", { name: "Create workflow" }).click()
  await page
    .getByText("From your chat · review and create", { exact: true })
    .waitFor({ state: "detached", timeout: 20_000 })
  const start = async () => {
    await main(page).getByRole("button", { name: "Run now" }).first().click()
    // Its inputs start at their usual values; start it.
    await main(page)
      .getByLabel(/Repository/)
      .first()
      .waitFor({ timeout: 10_000 })
    await main(page).getByRole("button", { name: "Run", exact: true }).click()
  }
  await start()
  const check = main(page).locator("[data-first-run-check]")
  await check.waitFor({ timeout: 30_000 })
  assert.equal(await check.getAttribute("data-first-run-check"), "partial")
  assert.equal(
    (await check.innerText()).replace(/\s+/g, " ").trim(),
    "First run check: It read 2 of the 4 release notes your chat read. Fix it"
  )
  await check.scrollIntoViewIfNeeded()
  await shot(page, `${label}-01-check`)
  await page.context().close()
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

  // The same workflow's NEXT empty run doesn't assume a fault: it worked (or
  // at least ran) before, so this reads as a quiet week.
  await main(page)
    .getByRole("button", { name: "Back to workflow", exact: true })
    .click()
  await main(page).getByRole("button", { name: "Run now" }).first().click()
  await main(page)
    .getByText("Finished. Nothing new this time.", { exact: true })
    .waitFor({ timeout: 20_000 })
  assert.equal(
    await main(page).getByText("Finished, but found nothing").count(),
    0,
    `${label}: a later empty run isn't called a fault`
  )
  assert.equal(
    await main(page)
      .locator('[data-run-empty-tone="quiet"] button.bg-primary')
      .count(),
    0,
    `${label}: Fix it is not the filled action on a quiet run`
  )
  await shot(page, `${label}-03b-later-run-quiet`)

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

  // Fix it, from the first run (the oldest in the history): the editor asks
  // what should change, filled in.
  await main(page)
    .locator("section", {
      has: page.getByRole("heading", { name: "Run history" }),
    })
    .last()
    .getByRole("button")
    .last()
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
  // DITTO-2635: only the closing prose is in a chat bubble. The card is not
  // inside it, nor inside any other filled frame, and sits above it.
  const frame = await page
    .locator('[data-message-id="sim-workflow-proposal-long-card"]')
    .first()
    .evaluate((turn) => {
      const bubbles = [...turn.querySelectorAll(".chat-answer-bubble")]
      const proposal = turn.querySelector("[data-recipe-proposal-card]")!
      const bubble = bubbles[0]
      const style = bubble ? getComputedStyle(bubble) : undefined
      const replyCard = proposal.closest(".chat-message-card")
      return {
        bubbles: bubbles.length,
        text: bubble?.textContent?.trim() ?? "",
        cardInBubble: !!bubble?.contains(proposal),
        cardAbove: bubble
          ? proposal.getBoundingClientRect().bottom <=
            bubble.getBoundingClientRect().top
          : false,
        bubbleFill: style?.backgroundColor ?? "",
        bubbleRadius: parseFloat(style?.borderTopLeftRadius ?? "0"),
        replyCardFill: replyCard
          ? getComputedStyle(replyCard).backgroundColor
          : "",
      }
    })
  assert.equal(frame.bubbles, 1, `${label}: exactly one bubble in the turn`)
  assert.match(frame.text, /^I built a workflow/, `${label}: bubble = reply`)
  assert.equal(frame.cardInBubble, false, `${label}: card outside the bubble`)
  assert(frame.cardAbove, `${label}: card above the bubble`)
  assert(
    !/rgba\(0, 0, 0, 0\)|transparent/.test(frame.bubbleFill) &&
      frame.bubbleRadius >= 12,
    `${label}: the answer is a filled, rounded bubble (${frame.bubbleFill}, ${frame.bubbleRadius}px)`
  )
  assert.match(
    frame.replyCardFill,
    /rgba\(0, 0, 0, 0\)|transparent/,
    `${label}: the turn itself is unframed`
  )
  await shot(page, `${label}-01-proposal`)
  const before = await card.evaluate((el) => el.getBoundingClientRect().top)
  await card.getByRole("button", { name: "Save workflow" }).click()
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
  // The card's second step finishes with suggested next steps: Create sends
  // that, as the card carried it.
  const created = (await createWrites(page)).at(-1)
  assert.deepEqual(
    created?.body.steps.map((s) => s.suggestNextSteps ?? null),
    [null, true],
    `${label}: the card's suggestNextSteps is sent on Create`
  )
  await shot(page, `${label}-02-created`)
  await page.context().close()
}

const FAILURE_REASON =
  "Ditto finished the work but couldn't format the result. Run it again."
const FAILURE_DETAIL =
  "output_format: the step's answer did not match its declared output: the answer was not JSON"
const USUAL_FAILURE_COPY =
  "Check that step's instructions and tools in the workflow, then run it again. The error details say exactly what went wrong."
// What a failed run must never put in front of the person unasked.
const RAW_ERROR = /step 0|output_format|not JSON|declared output|timed out/

/**
 * A failed run says what happened in plain words: on its page, and inline on
 * the chat card that started it. The technical error is under "Show error
 * details" only, and no step is ever "step 0".
 */
async function failedRun(
  viewport: { width: number; height: number },
  tag: string
) {
  const label = `failed-${tag}`
  const page = await openScenario(viewport)
  await simCall(page, "openSettingsTab", "workflows")
  const row = page
    .locator("#main-content .workflow-directory-row", {
      hasText: "Pricing comparison",
    })
    .first()
  await row.waitFor({ timeout: 20_000 })
  await row.getByRole("button", { name: /Pricing comparison/ }).click()

  // Its first run can't format the first step's answer.
  await main(page).getByRole("button", { name: "Run now" }).first().click()
  const card = main(page).locator("[data-run-failure]")
  await card.waitFor({ timeout: 20_000 })
  assert.equal(await card.getAttribute("data-run-failure"), "output_format")
  await card
    .getByText("This run stopped at step 1: “Research and compare pricing”.", {
      exact: true,
    })
    .waitFor()
  assert.equal(
    (await card.locator("[data-run-failure-reason]").innerText()).trim(),
    FAILURE_REASON,
    `${label}: the plain reason is the explanation`
  )
  assert.equal(
    await card.getByText(USUAL_FAILURE_COPY).count(),
    0,
    `${label}: the reason replaces the usual copy`
  )
  // One filled action, Run again; Open workflow beside it, quiet.
  const actions = await card
    .locator("button")
    .evaluateAll((buttons) =>
      buttons.map((b) => [
        b.textContent?.trim() ?? "",
        b.classList.contains("bg-primary"),
      ])
    )
  assert.deepEqual(
    actions,
    [
      ["Run again", true],
      ["Open workflow", false],
      ["Show error details", false],
    ],
    `${label}: Run again is the one filled action`
  )
  // The failed step says the same reason in its row; nothing raw anywhere.
  assert(
    (
      await main(page)
        .getByRole("button", { name: /Research and compare pricing/ })
        .innerText()
    ).includes(FAILURE_REASON),
    `${label}: the failed step says why`
  )
  assert(
    !RAW_ERROR.test(await main(page).innerText()),
    `${label}: no raw error on the run page`
  )
  await card.scrollIntoViewIfNeeded()
  await shot(page, `${label}-01-run-page`)

  // The technical error, when asked for: the detail, and still no "step 0".
  await card.getByRole("button", { name: "Show error details" }).click()
  await card.getByText(FAILURE_DETAIL, { exact: true }).waitFor()
  assert(
    !(await main(page).innerText()).includes("step 0"),
    `${label}: no "step 0" in the error details`
  )
  await shot(page, `${label}-02-error-details`)

  // Run again: a new run, which completes.
  const failedUrl = page.url()
  await card.getByRole("button", { name: "Run again" }).click()
  await page.waitForFunction((before) => location.href !== before, failedUrl)
  await main(page)
    .getByText(/^Completed in /)
    .waitFor({ timeout: 25_000 })
  assert.equal(await main(page).locator("[data-run-failure]").count(), 0)
  await shot(page, `${label}-03-ran-again`)

  // A failure the backend has no plain reason for: the usual copy, the step
  // numbered as the editor numbers it, and Open workflow as the action.
  await main(page)
    .getByRole("button", { name: "Back to workflow", exact: true })
    .click()
  await simCall(page, "failNextRun", "error")
  await main(page).getByRole("button", { name: "Run now" }).first().click()
  await card.waitFor({ timeout: 20_000 })
  assert.equal(await card.getAttribute("data-run-failure"), "other")
  await card
    .getByText("This run stopped at step 1: “Research and compare pricing”.", {
      exact: true,
    })
    .waitFor()
  assert.equal(
    (await card.locator("[data-run-failure-reason]").innerText())
      .replace(/\s+/g, " ")
      .trim(),
    USUAL_FAILURE_COPY
  )
  assert.equal(await card.getByRole("button", { name: "Run again" }).count(), 0)
  assert(
    await card
      .getByRole("button", { name: "Open workflow" })
      .evaluate((b) => b.classList.contains("bg-primary")),
    `${label}: Open workflow is the action when the workflow needs a look`
  )
  assert(
    !RAW_ERROR.test(await main(page).innerText()),
    `${label}: no raw error without a reason either`
  )
  await card.scrollIntoViewIfNeeded()
  await shot(page, `${label}-04-run-page-no-reason`)
  await page.context().close()

  // In a chat: the card that started the run says why it failed, inline.
  const chat = await openScenario(viewport)
  await simCall(chat, "openThread", "sim-workflow-proposal-long")
  const proposal = chat
    .locator(
      '[data-message-id="sim-workflow-proposal-long-card"] [data-recipe-proposal-card]'
    )
    .first()
  await proposal.waitFor({ timeout: 20_000 })
  await proposal.evaluate((el) => el.scrollIntoView({ block: "center" }))
  await proposal.getByRole("button", { name: "Save workflow" }).click()
  const runNow = proposal.getByRole("button", { name: "Run now" })
  await runNow.waitFor({ timeout: 15_000 })
  const inline = proposal.locator('[data-run-outcome="failed"]')
  await simCall(chat, "failNextRun", "output_format")
  await runNow.click()
  await inline.waitFor({ timeout: 25_000 })
  assert.equal((await inline.innerText()).trim(), FAILURE_REASON)
  assert(
    !RAW_ERROR.test(await proposal.innerText()),
    `${label}: no raw error inline`
  )
  await proposal.getByRole("button", { name: "Open run" }).waitFor()
  await proposal.evaluate((el) => el.scrollIntoView({ block: "center" }))
  await shot(chat, `${label}-05-inline-reason`)

  // With no plain reason: where it stopped, numbered as the editor does.
  await simCall(chat, "failNextRun", "error")
  await runNow.click()
  await proposal
    .getByText("Stopped at step 2: Draft morning digest.", { exact: true })
    .waitFor({ timeout: 25_000 })
  assert(
    !RAW_ERROR.test(await proposal.innerText()),
    `${label}: no raw error inline without a reason`
  )
  await proposal.evaluate((el) => el.scrollIntoView({ block: "center" }))
  await shot(chat, `${label}-06-inline-stopped-at`)

  // Open run leads to the run page, which says the same.
  await proposal.getByRole("button", { name: "Open run" }).click()
  await main(chat)
    .getByText("This run stopped at step 2: “Draft morning digest”.", {
      exact: true,
    })
    .waitFor({ timeout: 20_000 })
  await chat.context().close()
}

/**
 * Suggested workflows: opening a draft doesn't use the suggestion up (it is
 * accepted when the workflow is created), a deleted source chat says so, the
 * starter prompt can be closed for good, and the flag hides all of it.
 */
async function recommendations(
  viewport: { width: number; height: number },
  tag: string
) {
  const label = `recs-${tag}`
  const context = await browser.newContext({
    viewport,
    timezoneId: "America/New_York",
    locale: "en-US",
  })
  const page = await context.newPage()
  pages.push(page)
  page.on("pageerror", (error) => issues.push(`pageerror: ${error.message}`))
  await page.addInitScript(() => {
    const style = document.createElement("style")
    style.textContent = "[data-solid-pulse] { display: none !important; }"
    document.addEventListener("DOMContentLoaded", () =>
      document.head.append(style)
    )
  })
  await page.goto(`${BASE}/?scenario=workflow-recommendations`, {
    waitUntil: "domcontentloaded",
  })
  await page.waitForFunction(() => !!window.__dittoSimulator, undefined, {
    timeout: 30_000,
  })

  // The empty chat's starter, with a small × that closes it for good.
  const starter = page.locator("[data-workflow-starter]")
  // Boot settles on a thread; ask for a new chat once it has.
  const newChat = async () => {
    await page.waitForTimeout(1_500)
    await page.evaluate(() =>
      (
        window.__dittoSimulator as unknown as { openNewChat: () => void }
      ).openNewChat()
    )
    await page.waitForTimeout(500)
    if (
      viewport.width >= 768 &&
      !(await page.locator(".chat-starters").count())
    )
      await page.keyboard.press("Alt+n")
    await page.locator(".chat-starters").waitFor({ timeout: 20_000 })
  }
  await newChat()
  await starter.waitFor({ timeout: 20_000 })
  const dismiss = page.locator("[data-workflow-starter-dismiss]")
  const box = await dismiss.boundingBox()
  assert(
    box && box.width >= 40 && box.height >= 40,
    `${label}: the × is a full-size target (${JSON.stringify(box)})`
  )
  await starter.scrollIntoViewIfNeeded()
  await shot(page, `${label}-01-starter`)
  await dismiss.click()
  await starter.waitFor({ state: "detached", timeout: 5_000 })
  // Three everyday starters again, and it stays closed after a reload.
  assert.equal(await page.locator(".chat-starters > button").count(), 3)
  await page.reload({ waitUntil: "domcontentloaded" })
  await page.waitForFunction(() => !!window.__dittoSimulator, undefined, {
    timeout: 30_000,
  })
  await newChat()
  await page.waitForTimeout(1_500)
  assert.equal(await starter.count(), 0, `${label}: the starter stays closed`)

  // Workflows: Create opens the review; cancelling leaves the suggestion.
  await simCall(page, "openSettingsTab", "workflows")
  const section = page.locator(".workflow-suggestions")
  await section.waitFor({ timeout: 20_000 })
  const digest = section
    .locator(".workflow-suggestion")
    .filter({ hasText: "Weekly backend PR digest" })
    .first()
  await digest.getByRole("button", { name: "Review", exact: true }).click()
  await page
    .getByText("From your chat · review and create", { exact: true })
    .waitFor({ timeout: 20_000 })
  assert.equal(
    (await requestLog(page)).draftEntries.at(-1),
    "recommendation",
    `${label}: the draft says it started from the suggestion`
  )
  await page.getByRole("button", { name: "Cancel" }).first().click()
  await digest.waitFor({ timeout: 10_000 })
  await digest.getByRole("button", { name: "Review", exact: true }).waitFor()
  await shot(page, `${label}-02-still-suggested-after-cancel`)

  // Created: now it is accepted, and gone.
  await digest.getByRole("button", { name: "Review", exact: true }).click()
  await page
    .getByText("From your chat · review and create", { exact: true })
    .waitFor({ timeout: 20_000 })
  await page.getByRole("button", { name: "Create workflow" }).click()
  await page
    .getByText("From your chat · review and create", { exact: true })
    .waitFor({ state: "detached", timeout: 20_000 })
  await page.getByRole("button", { name: "Back to workflows" }).click()
  await page
    .locator("#main-content .workflow-directory-row")
    .first()
    .waitFor({ timeout: 15_000 })
  assert.equal(
    await page
      .locator(".workflow-suggestion")
      .filter({ hasText: "Weekly backend PR digest" })
      .count(),
    0,
    `${label}: a suggestion is accepted once its workflow is created`
  )

  // The flag off: no section, no nav count, nothing asked.
  await simCall(page, "setFlags", { workflow_recommendations: false })
  await page
    .locator(".workflow-suggestions")
    .waitFor({ state: "detached", timeout: 10_000 })
  assert.equal(await page.locator("[data-workflows-nav-count]").count(), 0)
  assert.equal(await page.locator("[data-sonner-toast]").count(), 0)
  await context.close()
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
    await section("blocked", () => blockedInput(viewport, tag))
    await section("create", () => createFailure(viewport, tag))
    await section("connect", () => connectApp(viewport, tag))
    await section("flags", () => flagsOff(viewport, tag))
    await section("first-run", () => firstRun(viewport, tag))
    await section("recs", () => recommendations(viewport, tag))
    await section("outcome", () => outcomes(viewport, tag))
    await section("inputs", () => runInputs(viewport, tag))
    await section("card", () => proposalCard(viewport, tag))
    await section("failed", () => failedRun(viewport, tag))
  }
  await section("late", lateChip)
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
