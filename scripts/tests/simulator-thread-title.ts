#!/usr/bin/env bun
/**
 * Browser probe for the new-thread title row.
 *
 * The claim is visual: after sending a first message the new sidebar row must
 * never read "New Thread"/"New chat". While the title is being generated the
 * row shows a loading shimmer; then the generated title replaces it.
 *
 * A unit test cannot answer that — it asserts what a component returns, not
 * what the assembled sidebar paints after a real send through the real store.
 * So this drives the built simulator, where `mockChatAgents` implements
 * `POST /api/v5/chat-agents/{id}/threads/{threadId}/title`.
 *
 *   SIMULATOR_URL=http://127.0.0.1:3018 bun scripts/tests/simulator-thread-title.ts
 *   THREAD_TITLE_SCENARIOS=fast,slow
 *
 * Two scenarios, because the interesting states need different setups and the
 * simulator answers its own fetches IN-PAGE (a Playwright `page.route` never
 * sees them, which is how the first version of this probe managed to report
 * "no title was requested" while the feature worked):
 *
 *   fast — the mock answers immediately, which is the realistic case. The whole
 *          lifecycle is watched by a MutationObserver, so a writer default that
 *          paints for a single frame is still caught, and the row must end on
 *          the title the mock derives from the prompt.
 *   slow — an endpoint override holds the title response back, so the shimmer
 *          has a window to be observed in. The probe FAILS if it cannot catch
 *          the shimmer; otherwise the check would pass on a build that simply
 *          renders nothing while pending.
 *
 * `fast` is a REGRESSION GUARD, not evidence of the fix: measured against a
 * build with the shimmer reverted it still passes, because an instant mock
 * answers before the row first paints, so there is no window in which a writer
 * default could be shown. `slow` is the discriminating scenario — on that same
 * reverted build it fails twice, once for the missing shimmer and once for
 * "New chat" painting ~80 times. Do not read a `fast`-only pass as proof.
 */
import { type Browser, chromium, type Page } from "playwright"

const url = process.env.SIMULATOR_URL
if (!url) throw new Error("SIMULATOR_URL is required")
const latencyMs = Number.parseInt(
  process.env.THREAD_TITLE_LATENCY_MS ?? "1200",
  10
)
const scenarios = (process.env.THREAD_TITLE_SCENARIOS ?? "fast,slow")
  .split(",")
  .map((name) => name.trim())
  .filter(Boolean)

const PROMPT = "Help me plan the Q3 product launch"
/** What the simulator mock derives from PROMPT: first six words, sentence-cased. */
const MOCK_TITLE = "Help me plan the Q3 product"
/** What the slow scenario's override returns, so it is distinguishable. */
const OVERRIDE_TITLE = "Delayed launch planning"
const AGENT = "Main Ditto"

const ROW_TITLE =
  ".v2-chat-contact-conversations button[data-chat-thread-id] strong"
const SHIMMER = ".v2-thread-title-pending__bar"

const root = (page: Page) =>
  page.getByRole("region", { name: "Dittos and chats", exact: true })

async function openDirectory(page: Page) {
  await page.locator("#main-content").waitFor()
  const back = root(page).getByRole("button", { name: "Back to chat contacts" })
  if (await back.isVisible()) await back.click()
  await root(page)
    .getByRole("button", { name: /^Filter chats: (Dittos|Recents)$/ })
    .waitFor({ state: "visible" })
}

/**
 * Records every writer default that reaches a row title, for the whole page
 * lifetime. Polled as well as observed: a default could be painted and replaced
 * without a mutation the observer is registered for.
 */
async function watchForWriterDefaults(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as {
      __titleLeaks: string[]
      __leakStop: boolean
      __titleScans: number
    }
    w.__titleLeaks = []
    w.__leakStop = false
    w.__titleScans = 0
    const scan = () => {
      w.__titleScans++
      if (w.__leakStop) return
      for (const node of document.querySelectorAll(
        ".v2-chat-contact-conversations button[data-chat-thread-id] strong"
      )) {
        const text = (node.textContent ?? "").trim().toLowerCase()
        if (text === "new thread" || text === "new chat")
          w.__titleLeaks.push(text)
      }
    }
    // Order and target both matter. An init script runs at document creation,
    // when `document.documentElement` is still null, so observing IT throws and
    // aborts the rest of this script — including the interval below. That
    // produced a watcher which installed its array, never scanned once, and
    // reported a clean run against a build that painted "New chat" for
    // seconds. Observe `document`, which always exists, and start the interval
    // FIRST so no later throw can silence it.
    setInterval(scan, 16)
    new MutationObserver(scan).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
    })
  })
}

const leaks = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __titleLeaks: string[] }).__titleLeaks
  )

/** How many times the watcher actually looked. Zero means it proved nothing. */
const scanCount = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __titleScans: number }).__titleScans
  )

/** Opens a new chat in AGENT, types PROMPT and sends it. */
async function sendFirstMessage(page: Page) {
  await openDirectory(page)
  const toggle = root(page).getByRole("button", {
    name: `${AGENT} chats`,
    exact: true,
  })
  if ((await toggle.getAttribute("aria-expanded")) !== "true")
    await toggle.click()
  await root(page)
    .getByRole("button", { name: `New chat in ${AGENT}`, exact: true })
    .click()
  await page
    .getByRole("heading", { name: `New chat in ${AGENT}`, exact: true })
    .waitFor({ state: "visible" })
  await page.getByTestId("chat-composer-textarea").fill(PROMPT)
  await page.getByRole("button", { name: "Send message", exact: true }).click()
  await page.waitForFunction(
    () => !!window.__dittoSimulator!.activeChat().threadId
  )
}

/** Brings the agent's own thread list on screen so its rows render. */
async function showAgentRows(page: Page) {
  await openDirectory(page)
  await root(page)
    .getByRole("button", { name: `Open ${AGENT} details`, exact: true })
    .click()
}

const waitForRowTitle = (page: Page, expected: string, timeout = 10_000) =>
  page.waitForFunction(
    ({ selector, expected }) =>
      [...document.querySelectorAll(selector)].some(
        (node) => (node.textContent ?? "").trim() === expected
      ),
    { selector: ROW_TITLE, expected },
    { timeout }
  )

const rowTitles = (page: Page) =>
  page.$$eval(ROW_TITLE, (nodes) =>
    nodes.map((node) => (node.textContent ?? "").trim())
  )

async function newPage(browser: Browser) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  })
  const page = await context.newPage()
  await watchForWriterDefaults(page)
  await page.goto(url!, { waitUntil: "domcontentloaded" })
  // The control surface is installed when the app boots, not when the document
  // parses; setting an override before this point silently does nothing.
  await page.waitForFunction(() => !!window.__dittoSimulator)
  return page
}

/**
 * The realistic path: the mock answers at once. Nothing may ever paint a
 * writer default, and the row must settle on the derived title.
 */
async function fast(browser: Browser, fail: (message: string) => void) {
  const page = await newPage(browser)
  await sendFirstMessage(page)
  await showAgentRows(page)
  try {
    await waitForRowTitle(page, MOCK_TITLE)
  } catch {
    fail(
      `fast: row never showed ${JSON.stringify(MOCK_TITLE)}; rows: ${JSON.stringify(await rowTitles(page))}`
    )
  }
  const scans = await scanCount(page)
  const seen = await leaks(page)
  console.log(
    `fast: watcher scans=${scans} writer-default sightings=${seen.length}`
  )
  if (scans === 0)
    fail(
      "fast: the writer-default watcher never scanned, so its clean result proves nothing"
    )
  if (seen.length > 0)
    fail(
      `fast: a writer default painted ${seen.length}x: ${JSON.stringify([...new Set(seen)])}`
    )
  await page.screenshot({ path: "artifacts/simulator-thread-title-fast.png" })
  await page.context().close()
}

/**
 * The slow path: hold the title response back so the pending state is real.
 * The shimmer MUST be observed, then be replaced by the title.
 */
async function slow(browser: Browser, fail: (message: string) => void) {
  const page = await newPage(browser)
  await page.evaluate(
    ({ title, delayMs }) => {
      window.__dittoSimulator!.setEndpointOverride("/title", {
        status: 200,
        body: { title, status: "renamed" },
        method: "POST",
        delayMs,
        times: 1,
      })
    },
    { title: OVERRIDE_TITLE, delayMs: latencyMs }
  )
  const installed = await page.evaluate(() =>
    window.__dittoSimulator!.listEndpointOverrides()
  )
  if (!Array.isArray(installed) || installed.length !== 1)
    fail(
      `slow: the title override did not install: ${JSON.stringify(installed)}`
    )

  await sendFirstMessage(page)
  await showAgentRows(page)

  let sawShimmer = false
  try {
    await page
      .locator(SHIMMER)
      .first()
      .waitFor({ state: "visible", timeout: 6_000 })
    sawShimmer = true
    await page.screenshot({
      path: "artifacts/simulator-thread-title-shimmer.png",
    })
  } catch {
    fail(
      `slow: no shimmer appeared while the title was held for ${latencyMs}ms; rows: ${JSON.stringify(await rowTitles(page))}`
    )
  }

  // Nothing may have painted a default up to this point either.
  const pendingScans = await scanCount(page)
  const duringPending = await leaks(page)
  console.log(
    `slow: watcher scans=${pendingScans} writer-default sightings=${duringPending.length}`
  )
  if (pendingScans === 0)
    fail(
      "slow: the writer-default watcher never scanned, so its clean result proves nothing"
    )
  if (duringPending.length > 0)
    fail(
      `slow: a writer default painted while pending: ${JSON.stringify([...new Set(duringPending)])}`
    )

  try {
    await waitForRowTitle(page, OVERRIDE_TITLE)
  } catch {
    fail(
      `slow: row never showed the delivered title ${JSON.stringify(OVERRIDE_TITLE)}; rows: ${JSON.stringify(await rowTitles(page))}`
    )
  }
  // The override replaced the mock's own handler, so the simulator's stored
  // title is still the writer default and a later refetch legitimately repaints
  // it. Stop leak detection here; the fast scenario covers the full lifecycle.
  await page.evaluate(() => {
    ;(window as unknown as { __leakStop: boolean }).__leakStop = true
  })

  if (sawShimmer && (await page.locator(SHIMMER).count()) > 0)
    fail("slow: the shimmer stayed after the title arrived")

  const remaining = await page.evaluate(() =>
    window.__dittoSimulator!.listEndpointOverrides()
  )
  if (Array.isArray(remaining) && remaining.length > 0)
    fail(
      "slow: the title override was never consumed — the app did not request a title"
    )

  await page.screenshot({ path: "artifacts/simulator-thread-title-slow.png" })
  await page.context().close()
}

const all: Record<
  string,
  (b: Browser, f: (m: string) => void) => Promise<void>
> = { fast, slow }

async function run() {
  const browser = await chromium.launch()
  const failures: string[] = []
  const fail = (message: string) => failures.push(message)
  let ran = 0
  for (const name of scenarios) {
    const scenario = all[name]
    if (!scenario) throw new Error(`Unknown scenario: ${name}`)
    ran++
    try {
      await scenario(browser, fail)
    } catch (error) {
      fail(`${name}: threw ${error instanceof Error ? error.message : error}`)
    }
  }
  await browser.close()
  for (const failure of failures) console.error(`FAIL ${failure}`)
  console.log(`scenarios run: ${ran}  failures: ${failures.length}`)
  console.log(`Result: ${ran - failures.length}/${ran} passed`)
  if (failures.length > 0) process.exit(1)
}

await run()
