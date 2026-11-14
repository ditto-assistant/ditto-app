#!/usr/bin/env bun
/**
 * DITTO-2802: no history is paged into a transcript nobody can see.
 *
 * SIMULATOR_URL=http://127.0.0.1:4173 bun scripts/tests/simulator-hidden-history-probe.ts
 *   HIDDEN_HISTORY_CASES=cards-window-grow,leave-memories   (default: all)
 *
 * cards-window-grow  The notification cards cover a transcript that still
 *                    fits its viewport, then the window grows so the feed is
 *                    underfilled. Zero older pages may start while covered;
 *                    "Done" must fill it again, as an uncovered feed would.
 * leave-<surface>    An older page is in flight when the reader leaves for
 *                    Memories, Settings or the cards. That request is
 *                    aborted, no further page starts while away, the pages
 *                    already loaded stay, and back on the chat that page is
 *                    asked for again, unprompted, with the same cursor.
 *
 * Requests are the simulator's own records (`simWire=1`, so a mocked request
 * follows its AbortSignal and records `aborted`). Every case asserts the
 * precondition it depends on (the cards really cover the feed, a page really
 * was in flight, the surface really left) and exits 2, INCONCLUSIVE, when one
 * does not hold rather than passing on a case it never reached. Exit 1 is a
 * failed assertion.
 */
import { type Browser, chromium, type Page } from "playwright"
import { pair } from "./feedRenderFixtures"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173").replace(
  /\/$/,
  ""
)
if (!["127.0.0.1", "localhost"].includes(new URL(BASE).hostname))
  throw new Error("Simulator only")

const ALL_CASES = [
  "cards-window-grow",
  "leave-memories",
  "leave-settings",
  "leave-cards",
] as const
type CaseName = (typeof ALL_CASES)[number]
const CASES = (process.env.HIDDEN_HISTORY_CASES ?? ALL_CASES.join(","))
  .split(",")
  .map((name) => name.trim())
  .filter(Boolean) as CaseName[]
for (const name of CASES)
  if (!ALL_CASES.includes(name)) throw new Error(`Unknown case: ${name}`)

class Inconclusive extends Error {}

type SimRequest = {
  path: string
  start: number
  end?: number
  aborted?: boolean
  bodyBytes?: number
}

/** Older pages of one thread: the head read carries no cursor. */
const olderPages = (requests: SimRequest[], session: string) =>
  requests.filter((request) => {
    if (!/\/conversations\?/.test(request.path)) return false
    const params = new URLSearchParams(request.path.split("?")[1] ?? "")
    return params.get("session_id") === session && !!params.get("cursor")
  })
const cursorOf = (request: SimRequest) =>
  new URLSearchParams(request.path.split("?")[1] ?? "").get("cursor")

const requests = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __dittoSimRequests?: SimRequest[] })
        .__dittoSimRequests ?? []
  )

const sim = (page: Page) =>
  page.waitForFunction(
    () =>
      !!(window as unknown as { __dittoSimulator?: unknown }).__dittoSimulator
  )

const cachedPairs = (page: Page, session: string) =>
  page.evaluate(
    (id) =>
      (
        window as unknown as {
          __dittoSimulator: {
            queryStates: () => { queryKey: unknown[]; itemCount?: number }[]
          }
        }
      ).__dittoSimulator
        .queryStates()
        .find(
          (query) =>
            query.queryKey[0] === "conversations" && query.queryKey[3] === id
        )?.itemCount ?? 0,
    session
  )

const feedGeometry = (page: Page) =>
  page.evaluate(() => {
    const view = document.querySelector<HTMLElement>(".messages-scroll-view")
    return view
      ? {
          connected: view.isConnected,
          maxScroll: view.scrollHeight - view.clientHeight,
          clientHeight: view.clientHeight,
          rows: view.querySelectorAll(".message-pair[data-message-id]").length,
        }
      : null
  })

/** No conversations request in flight for `quietMs` in a row. */
async function settle(page: Page, session: string, quietMs = 1200) {
  const deadline = Date.now() + 60_000
  let quietSince = Date.now()
  while (Date.now() < deadline) {
    const open = olderPages(await requests(page), session).some(
      (request) => request.end === undefined
    )
    const fetching = await page.evaluate(
      (id) =>
        (
          window as unknown as {
            __dittoSimulator: {
              queryStates: () => { queryKey: unknown[]; fetchStatus: string }[]
            }
          }
        ).__dittoSimulator
          .queryStates()
          .some(
            (query) =>
              query.queryKey[0] === "conversations" &&
              query.queryKey[3] === id &&
              query.fetchStatus !== "idle"
          ),
      session
    )
    if (open || fetching) quietSince = Date.now()
    else if (Date.now() - quietSince >= quietMs) return
    await page.waitForTimeout(100)
  }
  throw new Error("Conversation requests never settled")
}

async function seedAndOpen(page: Page, rows: unknown[], title: string) {
  await sim(page)
  const session = await page.evaluate(
    ([name, data]) =>
      (
        window as unknown as {
          __dittoSimulator: {
            seedFeedFixture: (title: string, items: unknown[]) => string
          }
        }
      ).__dittoSimulator.seedFeedFixture(name, data),
    [title, rows] as const
  )
  await page.evaluate(
    (id) =>
      (
        window as unknown as {
          __dittoSimulator: { openThread: (id: string) => void }
        }
      ).__dittoSimulator.openThread(id),
    session
  )
  await page.waitForFunction(
    () =>
      document.querySelectorAll(".message-pair[data-message-id]").length > 0,
    undefined,
    { timeout: 60_000 }
  )
  await settle(page, session)
  return session
}

const transcriptCovered = (page: Page) =>
  page.evaluate(
    () =>
      document
        .querySelector(".chat-transcript-layer")
        ?.getAttribute("aria-hidden") === "true" &&
      !!document.querySelector("#v2-attention-card-surface")
  )

async function openCards(page: Page) {
  const bell = page.locator('button[aria-label^="Notifications"]').first()
  if (!(await bell.isVisible().catch(() => false)))
    throw new Inconclusive("No notifications button: cards view unreachable")
  await bell.click()
  await page
    .getByRole("button", { name: "View all", exact: true })
    .first()
    .click({ timeout: 10_000 })
  await page
    .locator("#v2-attention-card-surface")
    .waitFor({ state: "visible", timeout: 10_000 })
  if (!(await transcriptCovered(page)))
    throw new Inconclusive("Cards opened but the transcript is not covered")
}

async function closeCards(page: Page) {
  await page
    .locator("#v2-attention-card-surface")
    .getByRole("button", { name: "Done", exact: true })
    .click({ timeout: 10_000 })
  await page.waitForFunction(
    () =>
      document
        .querySelector(".chat-transcript-layer")
        ?.getAttribute("aria-hidden") !== "true"
  )
}

const shortRows = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    ...pair(`short-${i}`, `Q${i}`, `A${i}`),
    timestamp: new Date(Date.UTC(2026, 9, 30, 12) - i * 60_000).toISOString(),
  }))
const tallRows = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    ...pair(
      `tall-${i}`,
      `Question ${i}`,
      Array.from(
        { length: 24 },
        (_, line) => `Answer ${i}, paragraph ${line + 1}.`
      ).join("\n\n")
    ),
    timestamp: new Date(Date.UTC(2026, 9, 30, 12) - i * 60_000).toISOString(),
  }))

async function newPage(browser: Browser, query: Record<string, string>) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
  })
  const page = await context.newPage()
  const params = new URLSearchParams({ simWire: "1", ...query })
  await page.goto(`${BASE}/?${params}`, { waitUntil: "domcontentloaded" })
  return page
}

type Result = Record<string, unknown> & { case: CaseName; pass: boolean }

async function cardsWindowGrow(browser: Browser): Promise<Result> {
  const page = await newPage(browser, { simLatency: "150" })
  try {
    const session = await seedAndOpen(page, shortRows(150), "Hidden grow")
    const before = await feedGeometry(page)
    if (!before || before.maxScroll <= 0)
      throw new Inconclusive(
        `Feed must fill its viewport before the window grows: ${JSON.stringify(before)}`
      )
    await openCards(page)
    const mark = (await requests(page)).length
    const pairsBefore = await cachedPairs(page, session)
    await page.setViewportSize({ width: 1280, height: 2600 })
    await page.waitForTimeout(3000)
    // The grown window must actually leave the feed underfilled, or a zero
    // below proves nothing.
    const covered = await feedGeometry(page)
    const pairsHidden = await cachedPairs(page, session)
    const stillCovered = await transcriptCovered(page)
    // One mark, taken while still covered: everything before it started
    // hidden, everything after it started once "Done" was pressed.
    const snapshot = await requests(page)
    const returned = snapshot.length
    const hidden = olderPages(snapshot.slice(mark), session)
    await closeCards(page)
    const deadline = Date.now() + 30_000
    let after = await feedGeometry(page)
    while ((!after || after.maxScroll <= 0) && Date.now() < deadline) {
      await page.waitForTimeout(200)
      after = await feedGeometry(page)
    }
    const resumed = olderPages((await requests(page)).slice(returned), session)
    if (!stillCovered)
      throw new Inconclusive("The cards stopped covering the transcript")
    // Paging while covered is itself the proof the feed was underfilled.
    if (hidden.length === 0 && (covered?.maxScroll ?? 1) > 0)
      throw new Inconclusive(
        `The grown window did not underfill the feed: ${JSON.stringify(covered)}`
      )
    return {
      case: "cards-window-grow",
      // Covered and underfilled, the feed can only fill again by paging.
      pass:
        hidden.length === 0 &&
        resumed.length > 0 &&
        !!after &&
        after.maxScroll > 0,
      hiddenOlderPages: hidden.length,
      hiddenBytes: hidden.reduce((n, r) => n + (r.bodyBytes ?? 0), 0),
      pairsBefore,
      pairsWhileCovered: pairsHidden,
      geometryWhileCovered: covered,
      olderPagesAfterDone: resumed.length,
      geometryAfterDone: after,
    }
  } finally {
    await page.context().close()
  }
}

async function leaveMidPage(
  browser: Browser,
  surface: "memories" | "settings" | "cards"
): Promise<Result> {
  // Older pages take 4 s; the head page fills the viewport on its own.
  const page = await newPage(browser, {
    simLatency: "100",
    simSlow: "cursor=:4000",
  })
  const name = `leave-${surface}` as CaseName
  try {
    const session = await seedAndOpen(page, tallRows(60), `Leave ${surface}`)
    const pairsBefore = await cachedPairs(page, session)
    const feed = page.locator(".messages-scroll-view").first()
    const mark = (await requests(page)).length
    const deadline = Date.now() + 20_000
    let inFlight: SimRequest | undefined
    while (!inFlight && Date.now() < deadline) {
      await feed.hover({ position: { x: 8, y: 8 } })
      await page.mouse.wheel(0, -5_000_000)
      await page.waitForTimeout(150)
      inFlight = olderPages((await requests(page)).slice(mark), session).find(
        (request) => request.end === undefined
      )
    }
    if (!inFlight)
      throw new Inconclusive("No older page started from a scroll gesture")
    const inFlightIndex = (await requests(page)).findIndex(
      (request) =>
        request.path === inFlight!.path && request.start === inFlight!.start
    )
    if (surface === "memories")
      await page.evaluate(() =>
        (
          window as unknown as {
            __dittoSimulator: { openMemoriesSurface: () => void }
          }
        ).__dittoSimulator.openMemoriesSurface()
      )
    else if (surface === "settings")
      await page.evaluate(() =>
        (
          window as unknown as {
            __dittoSimulator: { openSettingsTab: (tab: string) => void }
          }
        ).__dittoSimulator.openSettingsTab("general")
      )
    else await openCards(page)
    const leftAt = (await requests(page)).length
    if (surface !== "cards") {
      await page.waitForFunction(
        () => !document.querySelector(".messages-scroll-view"),
        undefined,
        { timeout: 10_000 }
      )
    }
    // Past the slow page's own completion: an unaborted request lands here.
    await page.waitForTimeout(5000)
    const all = await requests(page)
    const leftRequest = all[inFlightIndex]
    const startedAway = olderPages(all.slice(leftAt), session)
    const pairsAway = await cachedPairs(page, session)
    const returnAt = (await requests(page)).length
    if (surface === "cards") await closeCards(page)
    else
      await page.evaluate(
        (id) =>
          (
            window as unknown as {
              __dittoSimulator: { openThread: (id: string) => void }
            }
          ).__dittoSimulator.openThread(id),
        session
      )
    await page.waitForFunction(
      () =>
        document.querySelectorAll(".message-pair[data-message-id]").length > 0,
      undefined,
      { timeout: 30_000 }
    )
    const rowsBack = (await feedGeometry(page))?.rows ?? 0
    // The page the reader asked for is asked for again on return, with no
    // gesture: a reader parked at the oldest row has no scroll left to ask.
    const resumeDeadline = Date.now() + 4000
    let next: SimRequest | undefined
    while (!next && Date.now() < resumeDeadline) {
      await page.waitForTimeout(150)
      next = olderPages((await requests(page)).slice(returnAt), session)[0]
    }
    const resumedWithoutGesture = !!next
    const backDeadline = Date.now() + 20_000
    while (!next && Date.now() < backDeadline) {
      await feed.hover({ position: { x: 8, y: 8 } })
      await page.mouse.wheel(0, -5_000_000)
      await page.waitForTimeout(150)
      next = olderPages((await requests(page)).slice(returnAt), session)[0]
    }
    const sameCursor = !!next && cursorOf(next) === cursorOf(inFlight)
    return {
      case: name,
      pass:
        leftRequest?.aborted === true &&
        startedAway.length === 0 &&
        pairsAway === pairsBefore &&
        rowsBack > 0 &&
        resumedWithoutGesture &&
        sameCursor,
      resumedWithoutGesture,
      inFlightAborted: leftRequest?.aborted === true,
      inFlightCompletedAway:
        leftRequest?.end !== undefined && leftRequest.aborted !== true,
      olderPagesStartedAway: startedAway.length,
      bytesLoadedAway:
        (leftRequest?.aborted ? 0 : (leftRequest?.bodyBytes ?? 0)) +
        startedAway.reduce((n, r) => n + (r.bodyBytes ?? 0), 0),
      pairsBefore,
      pairsWhileAway: pairsAway,
      rowsAfterReturn: rowsBack,
      nextPageAfterReturn: next ? cursorOf(next) : null,
      abortedCursor: cursorOf(inFlight),
      sameCursor,
    }
  } finally {
    await page.context().close()
  }
}

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROME_PATH,
  args: ["--no-sandbox"],
})
const results: (Result | { case: CaseName; inconclusive: string })[] = []
try {
  for (const name of CASES) {
    try {
      const result =
        name === "cards-window-grow"
          ? await cardsWindowGrow(browser)
          : await leaveMidPage(
              browser,
              name.slice("leave-".length) as "memories" | "settings" | "cards"
            )
      results.push(result)
      console.log(`${result.pass ? "PASS" : "FAIL"} ${JSON.stringify(result)}`)
    } catch (error) {
      if (!(error instanceof Inconclusive)) throw error
      results.push({ case: name, inconclusive: error.message })
      console.log(`INCONCLUSIVE ${name}: ${error.message}`)
    }
  }
} finally {
  await browser.close()
}
const failed = results.filter((r) => "pass" in r && !r.pass).length
const inconclusive = results.filter((r) => "inconclusive" in r).length
const passed = results.length - failed - inconclusive
console.log(
  `Result: ${passed}/${results.length} passed, ${failed} failed, ${inconclusive} inconclusive`
)
process.exit(failed ? 1 : inconclusive ? 2 : 0)
