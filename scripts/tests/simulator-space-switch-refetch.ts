#!/usr/bin/env bun
/**
 * A space switch must land even while the access list is refetching
 * (DITTO-2802). That refetch is routine: the accessible-graphs query polls
 * every 15 s while a company graph is visible, and creating, archiving or
 * merging a space invalidates it right before switching.
 *
 * Before the fix the switch never landed. At native speed it ran a
 * synchronous loop that grew the renderer until it crashed; under CPU
 * throttling the tab sat idle on the old space. The throttled large-space
 * harness hit it whenever a switch happened to overlap a poll; this test
 * makes the overlap deterministic: it holds the access response
 * (`simSlow`), invalidates the access list, waits until it is really
 * fetching, then switches. Each direction, several cycles, fresh context.
 *
 * Run against a served simulator build (SIMULATOR_URL), e.g. via
 * `bun run test:simulator-space-switch-refetch:ci`.
 */
import { strict as assert } from "node:assert"
import { chromium, type Page } from "playwright"
import { readComposerValue } from "./composerLocator"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173").replace(
  /\/$/,
  ""
)
const CYCLES = Number(process.env.SWITCH_REFETCH_CYCLES ?? "3")
// Zero cycles would exercise nothing and still pass.
if (!Number.isInteger(CYCLES) || CYCLES < 1)
  throw new Error("SWITCH_REFETCH_CYCLES must be a positive integer")
const HOLD_MS = 2500
// The held access response plus generous margin; the unfixed build never
// lands at all.
const LAND_MS = 15_000
const COMPOSER =
  "[data-testid='chat-composer-textarea'], textarea#home-chat-input"
const ACCESS = "accessibleKnowledgeGraphs"

type Sim = {
  queryStates: () => { queryKey: unknown[]; fetchStatus: string }[]
  selectDittosGraph: (alias: string) => void
}

const accessFetching = (page: Page) =>
  page.evaluate(
    (key) =>
      (window as unknown as { __dittoSimulator: Sim }).__dittoSimulator
        .queryStates()
        .some((q) => q.queryKey[0] === key && q.fetchStatus === "fetching"),
    ACCESS
  )

async function waitForAccess(page: Page, fetching: boolean) {
  await page.waitForFunction(
    ({ key, fetching }) => {
      const queries = (
        window as unknown as { __dittoSimulator: Sim }
      ).__dittoSimulator
        .queryStates()
        .filter((q) => q.queryKey[0] === key)
      // An empty list is "every" too: wait until the access query exists.
      return (
        queries.length > 0 &&
        queries.every((q) => (q.fetchStatus === "fetching") === fetching)
      )
    },
    { key: ACCESS, fetching },
    { timeout: 30_000, polling: 20 }
  )
}

/** Invalidate the access list and wait until its refetch is in flight. */
async function overlapAccessRefetch(page: Page) {
  await waitForAccess(page, false)
  await page.evaluate((key) => {
    const pulse = (
      window as unknown as {
        __SOLID_PULSE__: { run: (c: string, a: unknown) => Promise<unknown> }
      }
    ).__SOLID_PULSE__
    void pulse.run("query.invalidate", { key: [key] })
  }, ACCESS)
  await page.waitForFunction(
    (key) =>
      (window as unknown as { __dittoSimulator: Sim }).__dittoSimulator
        .queryStates()
        .some((q) => q.queryKey[0] === key && q.fetchStatus === "fetching"),
    ACCESS,
    { timeout: 10_000, polling: 10 }
  )
}

/** Switch and require the destination to be usable. The page's own
 * evaluate never returns on the broken build, so it is bounded too. */
async function switchTo(
  page: Page,
  alias: string,
  label: RegExp,
  where: string
) {
  const t0 = Date.now()
  const write = page.evaluate(
    (alias) =>
      (
        window as unknown as { __dittoSimulator: Sim }
      ).__dittoSimulator.selectDittosGraph(alias),
    alias
  )
  const landed = await Promise.race([
    write.then(async () => {
      await page
        .getByRole("button", { name: label })
        .waitFor({ state: "visible", timeout: LAND_MS })
      const box = page.locator(COMPOSER).first()
      await box.waitFor({ state: "visible", timeout: LAND_MS })
      await box.fill("switch probe", { timeout: LAND_MS })
      assert.equal(await readComposerValue(box), "switch probe")
      await box.fill("")
      return true
    }),
    new Promise<false>((resolve) =>
      // Two visibility waits and a fill, each bounded by LAND_MS.
      setTimeout(() => resolve(false), 3 * LAND_MS + 5_000)
    ),
  ]).catch((error: unknown) => {
    throw new Error(`${where}: switch to ${alias} did not land: ${error}`)
  })
  if (!landed)
    throw new Error(
      `${where}: switch to ${alias} never returned within ${3 * LAND_MS + 5_000}ms`
    )
  return Date.now() - t0
}

const browser = await chromium.launch()
let exercised = 0
let failure: unknown
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  })
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url())
    if (
      ["http:", "https:"].includes(url.protocol) &&
      url.origin !== new URL(BASE).origin
    )
      await route.abort("blockedbyclient")
    else await route.continue()
  })
  const page = await context.newPage()
  page.on("crash", () => {
    failure ??= new Error("renderer crashed during a space switch")
  })
  const query = new URLSearchParams({
    scenario: "large-space-20k",
    graph: "omniaura/ditto",
    simLatency: "0",
    simSlow: `/api/v5/knowledge-graphs$:${HOLD_MS}`,
  })
  await page.goto(`${BASE}/?${query}`, { waitUntil: "commit" })
  await page.locator(COMPOSER).first().waitFor({ timeout: 120_000 })
  await page.waitForFunction(
    () =>
      !!(window as unknown as { __dittoSimulator?: unknown })
        .__dittoSimulator &&
      !!(window as unknown as { __SOLID_PULSE__?: unknown }).__SOLID_PULSE__,
    undefined,
    { timeout: 60_000 }
  )
  for (let cycle = 1; cycle <= CYCLES; cycle++) {
    for (const [alias, label] of [
      ["main", /^Memory: (Personal Space|Main)/],
      ["omniaura/ditto", /^Memory: ditto/],
    ] as const) {
      await overlapAccessRefetch(page)
      // The case this test exists for: the refetch is in flight as the
      // switch begins. Count it, so a run that never overlapped cannot pass.
      assert.ok(await accessFetching(page), "access refetch not in flight")
      exercised++
      const ms = await switchTo(page, alias, label, `cycle ${cycle}`)
      console.log(`cycle ${cycle}: ${alias} landed in ${ms}ms`)
    }
  }
} catch (error) {
  failure ??= error
} finally {
  await Promise.race([
    browser.close(),
    new Promise((resolve) => setTimeout(resolve, 10_000)),
  ])
}
console.log(
  `overlapped switches exercised: ${exercised}/${CYCLES * 2} (access refetch in flight at each)`
)
if (failure) {
  console.error(`FAIL: ${failure instanceof Error ? failure.message : failure}`)
  process.exit(1)
}
assert.equal(exercised, CYCLES * 2)
console.log("PASS: every space switch landed during an access refetch")
process.exit(0)
