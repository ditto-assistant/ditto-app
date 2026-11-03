import { appendFile } from "node:fs/promises"
import type { Page, Route } from "playwright"
import {
  FEED_FIXTURES,
  type FeedExpectation,
  type FeedFixture,
} from "./feedRenderFixtures"

/**
 * DITTO-2108 stage 4: render every fixture in `feedRenderFixtures.ts` in the
 * real feed and check it. One page per viewport runs every case in turn
 * (each in its own thread), with the chat socket on the in-page server so
 * stream faults travel the production client.
 *
 * Per case, besides the fixture's own oracle (what must be rendered):
 * - no page error and no console error (404s of the fixture's own broken
 *   images excepted, and counted);
 * - no `.message-pair` row removed once the case's rows were drawn;
 * - scroll stability: a reader at the latest message stays there while the
 *   case settles (slow images, late frames); a reader mid-history keeps the
 *   row at the bottom of the viewport where it was (no unattributed jump);
 * - no page-wide horizontal overflow.
 *
 * FEED_RENDER_CASES=a,b limits the cases; FEED_RENDER_OUT=<file> appends one
 * JSON line per case (the coverage table is built from it).
 */

const SIMULATOR_USER = "sim-user-001"
const SETTLE_MS = 2_500
const SLOW_MEDIA_MS = 4_000
/** A reader "at latest" may sit this far from the bottom (AT_LATEST_TOLERANCE_PX). */
const AT_LATEST_PX = 24
/** Largest drift of the reader's anchor row a mid-history reader may see. */
const ANCHOR_DRIFT_PX = 2

const SVG = (label: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#88a"/><text x="20" y="40" font-size="24">${label}</text></svg>`

export interface CaseResult {
  viewport: string
  id: string
  pass: boolean
  failures: string[]
  rows: number
  rowRemovals: number
  /** Rows the keyed list moved (same element, removed and re-inserted). */
  rowMoves: number
  pageErrors: string[]
  consoleErrors: string[]
  expectedMediaErrors: number
  maxFromLatest: number | null
  maxAnchorDrift: number | null
  overflowX: number
  oracle: Record<string, unknown>
  durationMs: number
}

export async function prepareFeedRenderCoverage(page: Page): Promise<void> {
  await page.addInitScript(() => {
    // Stream faults go through the production socket client.
    localStorage.setItem("ditto-simulator-real-ws", "1")
  })
  await page.route("**/qa-media/**", async (route: Route) => {
    const name = new URL(route.request().url()).pathname.split("/").pop() ?? ""
    if (name.startsWith("broken-")) {
      await route.fulfill({ status: 404, body: "missing" })
      return
    }
    if (name.startsWith("slow-") || name.startsWith("md-inline")) {
      await new Promise((resolve) => setTimeout(resolve, SLOW_MEDIA_MS))
    }
    await route.fulfill({
      status: 200,
      contentType: name.endsWith(".svg") ? "image/svg+xml" : "text/plain",
      body: SVG(name),
    })
  })
}

export async function runFeedRenderCoverage(
  page: Page,
  viewport: string
): Promise<Record<string, unknown>> {
  page.setDefaultTimeout(15_000)
  await page
    .getByTestId("chat-composer-textarea")
    .waitFor({ state: "visible", timeout: 45_000 })

  const only = new Set(
    (process.env.FEED_RENDER_CASES ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
  )
  const fixtures = FEED_FIXTURES.filter(
    (fixture) => !fixture.coveredBy && (only.size === 0 || only.has(fixture.id))
  )
  if (fixtures.length === 0) throw new Error("no feed render fixtures selected")

  const pageErrors: string[] = []
  const consoleErrors: string[] = []
  page.on("pageerror", (error) => pageErrors.push(error.message))
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text())
  })

  const results: CaseResult[] = []
  for (const fixture of fixtures) {
    const started = Date.now()
    pageErrors.length = 0
    consoleErrors.length = 0
    let result: CaseResult
    try {
      result = await runCase(page, viewport, fixture, pageErrors, consoleErrors)
    } catch (error) {
      const seen = await page
        .evaluate(() => ({
          thread: window.__dittoSimulator?.activeChat().threadId,
          rows: Array.from(
            document.querySelectorAll<HTMLElement>(
              ".messages-scroll-view .message-pair"
            )
          ).map((row) => row.dataset.messageId),
          text: (
            document.querySelector<HTMLElement>(".messages-scroll-view")
              ?.innerText ?? document.body.innerText
          ).slice(0, 300),
        }))
        .catch(() => null)
      result = {
        viewport,
        id: fixture.id,
        pass: false,
        failures: [
          `probe error: ${(error as Error).message.split("\n")[0]} ${JSON.stringify(seen)}`,
        ],
        rows: 0,
        rowRemovals: 0,
        rowMoves: 0,
        pageErrors: [...pageErrors],
        consoleErrors: [...consoleErrors],
        expectedMediaErrors: 0,
        maxFromLatest: null,
        maxAnchorDrift: null,
        overflowX: 0,
        oracle: {},
        durationMs: 0,
      }
    }
    result.durationMs = Date.now() - started
    results.push(result)
    if (process.env.FEED_RENDER_OUT)
      await appendFile(
        process.env.FEED_RENDER_OUT,
        `${JSON.stringify(result)}\n`
      )
  }

  const failed = results.filter((result) => !result.pass)
  const metrics = {
    cases: results.length,
    passed: results.length - failed.length,
    failed: failed.map(
      (result) => `${result.id}: ${result.failures.join("; ")}`
    ),
  }
  if (failed.length > 0)
    throw new Error(
      `${failed.length}/${results.length} feed render case(s) failed: ${JSON.stringify(metrics.failed)}`
    )
  return metrics
}

async function runCase(
  page: Page,
  viewport: string,
  fixture: FeedFixture,
  pageErrors: string[],
  consoleErrors: string[]
): Promise<CaseResult> {
  // Seed (or pick) the case's thread and open it.
  const threadId = fixture.thread
    ? fixture.thread
    : await page.evaluate(
        ({ id, items }) => {
          const raw = JSON.stringify(items).replaceAll(
            "__ORIGIN__",
            window.location.host
          )
          return window.__dittoSimulator!.seedFeedFixture(
            `QA ${id}`,
            JSON.parse(raw)
          )
        },
        { id: fixture.id, items: fixture.items ?? [] }
      )
  const fixtureIds = (fixture.items ?? [])
    .map((item) => (item as { id?: unknown }).id)
    .filter((id): id is string => typeof id === "string")

  if (fixture.flags?.length)
    await page.evaluate(
      (flags) =>
        window.__dittoSimulator!.setFlags(
          Object.fromEntries(flags.map((flag) => [flag, true]))
        ),
      fixture.flags
    )
  await page.evaluate((id) => window.__dittoSimulator!.openThread(id), threadId)
  // The case's rows are drawn (or the feed settled into its error state).
  await page.waitForFunction(
    ({ ids, threadId, wantsError }) => {
      if (window.__dittoSimulator!.activeChat().threadId !== threadId)
        return false
      const feed = document.querySelector(".messages-scroll-view")
      if (wantsError)
        return (document.body.innerText ?? "").includes(
          "Couldn't load this conversation"
        )
      if (!feed) return false
      const rows = Array.from(
        feed.querySelectorAll<HTMLElement>(".message-pair")
      )
      if (ids.length === 0) return rows.length > 0
      return rows.some((row) => ids.includes(row.dataset.messageId ?? ""))
    },
    { ids: fixtureIds, threadId, wantsError: !!fixture.expect.feedError },
    { timeout: 15_000 }
  )
  await page.waitForTimeout(300)

  if (fixture.readMidHistory)
    await page.evaluate(() => window.__dittoSetChatScrollFraction?.(0.5))

  // Instrument: row removals and per-frame scroll geometry from here on.
  await page.evaluate((mid) => {
    const feed = document.querySelector<HTMLElement>(".messages-scroll-view")
    const state = {
      removals: [] as string[],
      phases: [] as string[],
      removedRows: [] as Element[],
      adds: [] as string[],
      fromLatest: [] as number[],
      drift: [] as number[],
      overflowX: 0,
      stop: false,
    }
    ;(window as unknown as { __feedCase: typeof state }).__feedCase = state
    if (!feed) return
    const t0 = performance.now()
    new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue
          const rows = node.matches(".message-pair")
            ? [node]
            : Array.from(node.querySelectorAll(".message-pair"))
          for (const row of rows)
            state.adds.push(
              `${row.getAttribute("data-turn-key") ?? row.getAttribute("data-message-id")}@${Math.round(performance.now() - t0)}ms`
            )
        }
      for (const record of records)
        for (const node of record.removedNodes) {
          if (!(node instanceof Element)) continue
          const rows = node.matches(".message-pair")
            ? [node]
            : Array.from(node.querySelectorAll(".message-pair"))
          const describe = (el: Element | null) =>
            el
              ? `${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]}`
              : "-"
          for (const row of rows) state.removedRows.push(row)
          for (const row of rows)
            state.removals.push(
              `${row.getAttribute("data-turn-key") ?? row.getAttribute("data-message-id") ?? "?"}@${Math.round(performance.now() - t0)}ms(${row.getAttribute("data-message-id")},${row.getAttribute("data-turn-phase")}) via ${describe(node)} from ${describe(record.target as Element)}`
            )
        }
    }).observe(feed, { childList: true, subtree: true })
    // The reader's anchor: the row nearest the viewport's bottom edge.
    const box = () => feed.getBoundingClientRect()
    const rows = Array.from(feed.querySelectorAll<HTMLElement>(".message-pair"))
    const anchor = rows
      .filter((row) => {
        const rect = row.getBoundingClientRect()
        return rect.top < box().bottom && rect.bottom > box().top
      })
      .at(-1)
    // Rows carry data-turn-key on this branch; main's rows only have an id.
    const keyAttr = anchor?.hasAttribute("data-turn-key")
      ? "data-turn-key"
      : "data-message-id"
    const anchorKey = anchor?.getAttribute(keyAttr)
    const fromBottom = (row: Element) =>
      box().bottom - row.getBoundingClientRect().bottom
    const startFromBottom = anchor ? fromBottom(anchor) : 0
    const sample = () => {
      if (state.stop) return
      // The simulator's own reader works for either scroll model (this
      // branch's column-reverse feed and main's normal-flow one).
      const reading = window.__dittoReadChatScroll?.()
      if (reading && !("error" in reading))
        state.fromLatest.push(reading.distanceFromBottom)
      if (mid && anchorKey) {
        const row = feed.querySelector(
          `[${keyAttr}="${CSS.escape(anchorKey)}"]`
        )
        if (row) state.drift.push(Math.abs(fromBottom(row) - startFromBottom))
      }
      for (const row of feed.querySelectorAll("[data-turn-phase]")) {
        const phase = row.getAttribute("data-turn-phase") ?? ""
        if (!state.phases.includes(phase)) state.phases.push(phase)
      }
      state.overflowX = Math.max(
        state.overflowX,
        document.documentElement.scrollWidth - window.innerWidth
      )
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  }, !!fixture.readMidHistory)

  // Stream frames, through the in-page server.
  if (fixture.stream) {
    const streamID = `qa-stream-${fixture.id}`
    const turnID = `qa-turn-${fixture.id}`
    const topic = `thread:${SIMULATOR_USER}\u0000${threadId}`
    for (const step of fixture.stream) {
      if ("frame" in step) {
        await page.evaluate(
          (args) =>
            window.__dittoSimulator!.runScenarioAction("publishFrame", args),
          {
            topic,
            frame: JSON.parse(
              JSON.stringify({
                streamID,
                turnID,
                threadID: threadId,
                graphID: "",
                ...step.frame,
              }).replaceAll("__TURN__", turnID)
            ),
          }
        )
      } else if ("append" in step) {
        await page.evaluate(
          ({ threadId, items }) =>
            window.__dittoSimulator!.appendFeedFixture(threadId, items),
          { threadId, items: step.append }
        )
      } else {
        await page.evaluate(
          (name) => window.__dittoSimulator!.runScenarioAction(name),
          step.action
        )
      }
      if (step.waitMs) await page.waitForTimeout(step.waitMs)
    }
  }

  await page.waitForTimeout(
    fixture.media === "slow" ? SLOW_MEDIA_MS + 1_200 : SETTLE_MS
  )

  const geometry = await page.evaluate(() => {
    const state = (
      window as unknown as {
        __feedCase: {
          removals: string[]
          phases: string[]
          removedRows: Element[]
          adds: string[]
          fromLatest: number[]
          drift: number[]
          overflowX: number
          stop: boolean
        }
      }
    ).__feedCase
    state.stop = true
    // A keyed list that moves an element shows as removed + added; the same
    // element back in the feed is a move, a different one is a remount.
    const remounts = state.removals.filter(
      (_, index) => !state.removedRows[index]?.isConnected
    )
    const moves = state.removals.length - remounts.length
    return {
      removals: remounts,
      moves,
      phases: state.phases,
      adds: state.adds,
      maxFromLatest: state.fromLatest.length
        ? Math.max(...state.fromLatest)
        : null,
      maxDrift: state.drift.length ? Math.max(...state.drift) : null,
      overflowX: state.overflowX,
      rows: document.querySelectorAll(".messages-scroll-view .message-pair")
        .length,
    }
  })
  // Open every collapsed disclosure in the case's rows (Details, tool
  // results, summaries), as a reader would, so the oracle sees what they hold.
  for (let pass = 0; pass < 3; pass += 1) {
    const opened = await page.evaluate(() => {
      const toggles = Array.from(
        document.querySelectorAll<HTMLElement>(
          '.messages-scroll-view .message-pair [aria-expanded="false"]'
        )
      )
      for (const toggle of toggles) toggle.click()
      return toggles.length
    })
    if (opened === 0) break
    await page.waitForTimeout(250)
  }
  const oracle = await checkExpectation(page, fixture.expect)
  if (fixture.flags?.length)
    await page.evaluate(
      (flags) =>
        window.__dittoSimulator!.setFlags(
          Object.fromEntries(flags.map((flag) => [flag, false]))
        ),
      fixture.flags
    )

  const mediaErrors = consoleErrors.filter(
    (text) => text.includes("404") || text.includes("Failed to load resource")
  )
  const otherConsoleErrors = consoleErrors.filter(
    (text) =>
      !mediaErrors.includes(text) &&
      !(fixture.allowConsole ?? []).some((allowed) => text.includes(allowed))
  )
  const failures: string[] = []
  for (const phase of fixture.expect.phases ?? [])
    if (!geometry.phases.includes(phase))
      oracle.missing.push(`phase ${phase} (saw ${geometry.phases.join("/")})`)
  if (oracle.missing.length) oracle.ok = false
  oracle.found.phases = geometry.phases
  if (!oracle.ok) failures.push(`oracle: ${oracle.missing.join(", ")}`)
  if (pageErrors.length) failures.push(`page errors: ${pageErrors.join(" | ")}`)
  if (otherConsoleErrors.length)
    failures.push(
      `console errors: ${otherConsoleErrors.slice(0, 3).join(" | ")}`
    )
  if (mediaErrors.length && fixture.media !== "broken")
    failures.push(`unexpected resource errors: ${mediaErrors.length}`)
  if (geometry.removals.length)
    failures.push(
      `${geometry.removals.length} row(s) remounted after drawing: ${geometry.removals.slice(0, 3).join(", ")}; added: ${geometry.adds.slice(0, 4).join(", ")}`
    )
  if (
    !fixture.readMidHistory &&
    !fixture.expect.feedError &&
    geometry.maxFromLatest !== null &&
    geometry.maxFromLatest > AT_LATEST_PX
  )
    failures.push(
      `left the latest message by ${Math.round(geometry.maxFromLatest)} px`
    )
  if (
    fixture.readMidHistory &&
    (geometry.maxDrift === null || geometry.maxDrift > ANCHOR_DRIFT_PX)
  )
    failures.push(`reader's row drifted ${geometry.maxDrift} px`)
  if (geometry.overflowX > 1)
    failures.push(`page scrolls sideways by ${geometry.overflowX} px`)

  return {
    viewport,
    id: fixture.id,
    pass: failures.length === 0,
    failures,
    rows: geometry.rows,
    rowRemovals: geometry.removals.length,
    rowMoves: geometry.moves,
    pageErrors: [...pageErrors],
    consoleErrors: otherConsoleErrors,
    expectedMediaErrors: fixture.media === "broken" ? mediaErrors.length : 0,
    maxFromLatest: geometry.maxFromLatest,
    maxAnchorDrift: geometry.maxDrift,
    overflowX: geometry.overflowX,
    oracle: oracle.found,
    durationMs: 0,
  }
}

async function checkExpectation(
  page: Page,
  expect: FeedExpectation
): Promise<{ ok: boolean; missing: string[]; found: Record<string, unknown> }> {
  return page.evaluate((expect) => {
    const feed = document.querySelector<HTMLElement>(".messages-scroll-view")
    const missing: string[] = []
    const found: Record<string, unknown> = {}
    const scope = feed ?? document.body
    const textOf = scope.innerText ?? scope.textContent ?? ""
    for (const value of expect.text ?? []) {
      if (!textOf.includes(value)) missing.push(`text "${value}"`)
    }
    for (const value of expect.asUI ?? []) {
      const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT)
      let ui = false
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent?.includes(value)) continue
        if (!node.parentElement?.closest("pre, code")) ui = true
      }
      if (!ui) missing.push(`"${value}" as UI`)
    }
    for (const selector of expect.selector ?? []) {
      const count = scope.querySelectorAll(selector).length
      found[selector] = count
      if (count === 0) missing.push(`selector ${selector}`)
    }
    for (const value of expect.absentText ?? []) {
      if (textOf.includes(value)) missing.push(`absent "${value}" is shown`)
    }
    const rows = scope.querySelectorAll(".message-pair").length
    found.rows = rows
    if (expect.rows !== undefined && rows !== expect.rows)
      missing.push(`rows ${rows} != ${expect.rows}`)
    if (expect.feedError) {
      const shown = (document.body.innerText ?? "").includes(
        "Couldn't load this conversation"
      )
      found.feedError = shown
      if (!shown) missing.push("feed error state")
    }
    return { ok: missing.length === 0, missing, found }
  }, expect)
}

/**
 * Standalone entry (`bun scripts/tests/simulator-feed-render-coverage.ts`),
 * for builds whose scroll harness predates this probe (the main comparison):
 * SIMULATOR_URL, FEED_RENDER_VIEWPORTS=mobile,tablet,desktop.
 */
const STANDALONE_VIEWPORTS: Record<string, { width: number; height: number }> =
  {
    mobile: { width: 390, height: 844 },
    tablet: { width: 768, height: 1024 },
    desktop: { width: 1600, height: 900 },
  }

if (import.meta.main) {
  const { chromium } = await import("playwright")
  const url = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
  const viewports = (process.env.FEED_RENDER_VIEWPORTS ?? "mobile")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value in STANDALONE_VIEWPORTS)
  const browser = await chromium.launch({ headless: true })
  let failed = 0
  for (const viewport of viewports) {
    const page = await browser.newPage({
      viewport: STANDALONE_VIEWPORTS[viewport],
    })
    await prepareFeedRenderCoverage(page)
    await page.goto(url, { waitUntil: "commit" })
    await page.waitForFunction(() => !!window.__dittoSimulator, undefined, {
      timeout: 60_000,
    })
    try {
      const metrics = await runFeedRenderCoverage(page, viewport)
      console.log(`PASS [${viewport}] ${JSON.stringify(metrics)}`)
    } catch (error) {
      failed += 1
      console.log(
        `FAIL [${viewport}] ${(error as Error).message.slice(0, 2_000)}`
      )
    }
    await page.close()
  }
  await browser.close()
  process.exitCode = failed > 0 ? 1 : 0
}
