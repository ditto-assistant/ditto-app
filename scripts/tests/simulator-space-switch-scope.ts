#!/usr/bin/env bun
/**
 * Repeated space switches must land on the ACTIVE space, scope and all
 * (DITTO-2802, production ref dbsc1dfrfp5h6s0ldal0).
 *
 * The report: after several switches between the ditto and subnet company
 * spaces the agents did not load and a "Couldn't open that chat" toast
 * (`stream_not_found`, 404) appeared; the request log showed the app asking
 * the new space for the Main chat of the space just left. A switch made from
 * a Space's Main applies `/chat` through ViewUrlSync inside the projection
 * that writes the new alias, while every graph-scoped read still answers for
 * the old space. This harness runs that production route path
 * (`?simRouting=url`; the simulator otherwise drives surfaces directly) from
 * each space's Main, with four timings:
 *
 *   plain           nothing else in flight
 *   access-refetch  the access list is refetching (held 2.5 s)
 *   sidebar-fetch   a chat-sidebar refetch is in flight (held 1.5 s)
 *   back-and-forth  A -> B -> A inside one held access + sidebar window
 *   drilled         the pane is drilled into an agent's chats ("All chats")
 *
 * After every switch it requires: the selected chat is the active space's
 * Main (or its alias), no chat-sidebar lookup names another space's Main, no
 * request started after the switch settled names another graph, no "Couldn't
 * open that chat" toast, and the agent pane shows the active space's agents
 * (no skeleton, none of the other space's rows). It prints how many switches
 * each check saw fail, so a base run gives the reproduction rate, and the
 * per-switch request counts for surfaces that are not on screen.
 *
 * Run against a served simulator build (SIMULATOR_URL), e.g. via
 * `bun run test:simulator-space-switch-refetch:ci`.
 */
import { type Browser, chromium, type Page } from "playwright"

/** The agent row ··· button's name: "Actions for <name>" on the main agent, "Agent actions for <name>" otherwise. */
const agentActionsName = (name: string) =>
  new RegExp(
    `^(?:Agent actions|Actions) for ${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`
  )

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173").replace(
  /\/$/,
  ""
)
const CYCLES = Number(process.env.SWITCH_SCOPE_CYCLES ?? "3")
if (!Number.isInteger(CYCLES) || CYCLES < 1)
  throw new Error("SWITCH_SCOPE_CYCLES must be a positive integer")
const ONLY = (process.env.SWITCH_SCOPE_VARIANTS ?? "")
  .split(",")
  .map((v) => v.trim())
  .filter(Boolean)
const LAND_MS = 20_000
const COMPOSER =
  "[data-testid='chat-composer-textarea'], textarea#home-chat-input"
const TOAST_TEXT = "Couldn't open that chat"

type Space = { alias: string; kg: string; label: RegExp; marker?: string }
const DITTO: Space = {
  alias: "omniaura/ditto",
  kg: "app_ditto_simulator",
  label: /^Memory: ditto/,
  // An agent row only the ditto space lists.
  marker: "App Feedback",
}
const SUBNET: Space = {
  alias: "omniaura/ditto/subnet",
  kg: "app_subnet_simulator",
  label: /^Memory: subnet/,
}
const PERSONAL: Space = {
  alias: "main",
  kg: "",
  label: /^Memory: (Personal Space|Main)/,
}

type Variant = {
  name:
    | "plain"
    | "access-refetch"
    | "sidebar-fetch"
    | "back-and-forth"
    | "drilled"
  slow: string
}
const VARIANTS: Variant[] = (
  [
    { name: "plain", slow: "" },
    { name: "access-refetch", slow: "/api/v5/knowledge-graphs$:2500" },
    { name: "sidebar-fetch", slow: "/chat-sidebar:1500" },
    {
      name: "back-and-forth",
      slow: "/api/v5/knowledge-graphs$:2500,/chat-sidebar:1500",
    },
    { name: "drilled", slow: "" },
  ] as const
).filter((v) => ONLY.length === 0 || ONLY.includes(v.name))

type SimRequest = { path: string; method: string; start: number; end?: number }
type Sim = {
  queryStates: () => {
    queryKey: unknown[]
    fetchStatus: string
    status: string
  }[]
  selectDittosGraph: (alias: string) => void
  activeChat: () => { threadId: string | null }
}
type Win = {
  __dittoSimulator: Sim
  __dittoSimRequests?: SimRequest[]
  __d2802Toasts?: string[]
  __SOLID_PULSE__: { run: (c: string, a: unknown) => Promise<unknown> }
}

type Failure = { variant: string; step: string; check: string; detail: string }
const failures: Failure[] = []
const checks = {
  switches: 0,
  staleSelection: 0,
  crossSpaceLookup: 0,
  wrongGraphAfterSettle: 0,
  toast: 0,
  agentsMissing: 0,
}
/**
 * Request paths (query stripped, ids folded) per `plain` switch, for "not
 * visible, don't load": the other variants add refetches of their own.
 */
const perSwitch = new Map<string, number>()
let plainSwitches = 0

const fold = (path: string) =>
  path
    .split("?")[0]
    .replace(/\/users\/[^/]+/, "/users/:uid")
    .replace(/\/(main%3A|external%3A|sim-)[^/]+/g, "/:id")
    .replace(/\/[0-9a-f]{8,}(?=\/|$)/g, "/:id")

function fail(
  variant: string,
  step: string,
  check: keyof typeof checks,
  detail: string
) {
  checks[check]++
  failures.push({ variant, step, check, detail })
}

/** Evaluate in the page; `fn` is serialized, so it may only read `window`. */
const sim = <T>(page: Page, fn: () => T) => page.evaluate(fn)

async function requestsSince(page: Page, from: number): Promise<SimRequest[]> {
  return page.evaluate(
    (from) =>
      ((window as unknown as Win).__dittoSimRequests ?? []).slice(
        from
      ) as SimRequest[],
    from
  )
}

async function requestCount(page: Page): Promise<number> {
  return sim(
    page,
    () => ((window as unknown as Win).__dittoSimRequests ?? []).length
  )
}

async function waitForQuery(
  page: Page,
  head: string,
  fetching: boolean,
  timeout = 10_000
) {
  await page.waitForFunction(
    ({ head, fetching }) => {
      const qs = (window as unknown as Win).__dittoSimulator
        .queryStates()
        .filter((q) => q.queryKey[0] === head)
      return fetching
        ? qs.some((q) => q.fetchStatus === "fetching")
        : qs.length > 0 && qs.every((q) => q.fetchStatus !== "fetching")
    },
    { head, fetching },
    { timeout, polling: 10 }
  )
}

async function invalidate(page: Page, key: unknown[]) {
  await page.evaluate((key) => {
    void (window as unknown as Win).__SOLID_PULSE__.run("query.invalidate", {
      key,
    })
  }, key)
}

/** Open the current space's Main from the agent pane, as a person would. */
async function openMain(page: Page, space: Space, where: string) {
  const card = page.locator(".bot-primary__card").first()
  await card.waitFor({ state: "visible", timeout: LAND_MS })
  await card.click()
  if (!space.kg) return
  const want = `main:${space.kg}`
  try {
    await page.waitForFunction(
      (want) =>
        (window as unknown as Win).__dittoSimulator.activeChat().threadId ===
        want,
      want,
      { timeout: LAND_MS, polling: 20 }
    )
  } catch {
    const got = await sim(
      page,
      () => (window as unknown as Win).__dittoSimulator.activeChat().threadId
    )
    throw new Error(`${where}: opening Main selected ${got}, not ${want}`)
  }
}

/** Drill the pane into one agent's chats, as "All chats" in its menu does. */
async function drillIn(page: Page, space: Space) {
  // The ditto space's own agent; elsewhere the space's Ditto (Main).
  const name = space.marker ?? "Ditto"
  await page
    .getByRole("button", { name: agentActionsName(name) })
    .first()
    .click()
  await page.getByRole("menuitem", { name: "All chats" }).click()
  await page
    .locator(".bot-threads")
    .first()
    .waitFor({ state: "visible", timeout: LAND_MS })
}

/** Wait until the switch has visibly landed and nothing is still loading. */
async function settle(page: Page, space: Space) {
  await page
    .getByRole("button", { name: space.label })
    .first()
    .waitFor({ state: "visible", timeout: LAND_MS })
  await page
    .locator(COMPOSER)
    .first()
    .waitFor({ state: "visible", timeout: LAND_MS })
  // No mocked request in flight for a quiet 300 ms.
  const t0 = Date.now()
  let quietSince = Date.now()
  while (Date.now() - t0 < LAND_MS) {
    const open = await sim(
      page,
      () =>
        ((window as unknown as Win).__dittoSimRequests ?? []).filter(
          (r) => r.end === undefined
        ).length
    )
    if (open > 0) quietSince = Date.now()
    else if (Date.now() - quietSince >= 300) return
    await page.waitForTimeout(50)
  }
}

async function checkLanded(
  page: Page,
  variant: string,
  step: string,
  from: Space,
  to: Space,
  mark: number
) {
  checks.switches++
  const thread = await sim(
    page,
    () => (window as unknown as Win).__dittoSimulator.activeChat().threadId
  )
  if (thread !== null && thread !== `main:${to.kg}`)
    fail(variant, step, "staleSelection", `selected ${thread} in ${to.alias}`)

  const reqs = await requestsSince(page, mark)
  for (const r of reqs) {
    const m = /\/chat-sidebar\/items\/main%3A([^/?]+)(?:\?(.*))?$/.exec(r.path)
    if (!m) continue
    const kg = new URLSearchParams(m[2] ?? "").get("kg") ?? ""
    if (decodeURIComponent(m[1]) !== kg)
      fail(variant, step, "crossSpaceLookup", `${r.method} ${r.path}`)
  }
  if (variant === "plain") {
    plainSwitches++
    for (const r of reqs) {
      const key = fold(r.path)
      perSwitch.set(key, (perSwitch.get(key) ?? 0) + 1)
    }
  }

  // The agent pane: settled, and showing this space's rows only.
  const pane = await page.evaluate(() => {
    const root = document.querySelector(".bot-sidebar")
    return {
      present: !!root,
      drilled:
        root?.querySelector(".bot-threads")?.getAttribute("aria-label") ?? "",
      skeleton: !!root?.querySelector(".bot-skeleton"),
      primary: !!root?.querySelector(".bot-primary__card"),
      names: [...(root?.querySelectorAll(".bot-row__name") ?? [])].map(
        (n) => n.textContent?.trim() ?? ""
      ),
    }
  })
  if (pane.drilled) {
    fail(
      variant,
      step,
      "agentsMissing",
      `pane still drilled into "${pane.drilled}" in ${to.alias}`
    )
    // Recover so the rest of the route still runs.
    await page.getByRole("button", { name: "Back to agents" }).first().click()
  } else if (!pane.present || pane.skeleton || !pane.primary)
    fail(
      variant,
      step,
      "agentsMissing",
      JSON.stringify({ ...pane, names: pane.names.length })
    )
  else if (to.marker && !pane.names.includes(to.marker))
    fail(variant, step, "agentsMissing", `no ${to.marker} row in ${to.alias}`)
  else if (from.marker && to !== from && pane.names.includes(from.marker))
    fail(
      variant,
      step,
      "agentsMissing",
      `${from.marker} row still listed in ${to.alias}`
    )

  // Anything requested AFTER the switch settled must name the active graph.
  const settledAt = await requestCount(page)
  await page.waitForTimeout(1_000)
  for (const r of await requestsSince(page, settledAt)) {
    const params = new URLSearchParams(r.path.split("?")[1] ?? "")
    for (const name of ["kg", "graph"]) {
      const v = params.get(name)
      if (v === null) continue
      const ok =
        v === to.kg ||
        v === to.alias ||
        (to.kg === "" && (v === "main" || v === "user_memories_simulator"))
      if (!ok)
        fail(variant, step, "wrongGraphAfterSettle", `${r.method} ${r.path}`)
    }
  }

  const toasts = await sim(
    page,
    () => (window as unknown as Win).__d2802Toasts?.splice(0) ?? []
  )
  if (toasts.length) fail(variant, step, "toast", toasts.join(" | "))
}

async function runVariant(browser: Browser, variant: Variant) {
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
  // Toasts can come and go between two checks: record them as they appear.
  await context.addInitScript((text) => {
    const w = window as unknown as Win
    w.__d2802Toasts = []
    const seen = new WeakSet<Node>()
    new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes) {
          if (seen.has(node)) continue
          seen.add(node)
          const content = node.textContent ?? ""
          if (content.includes(text))
            w.__d2802Toasts!.push(content.slice(0, 200))
        }
    }).observe(document, { childList: true, subtree: true })
  }, TOAST_TEXT)
  const page = await context.newPage()
  let crashed = false
  page.on("crash", () => {
    crashed = true
  })
  const query = new URLSearchParams({
    scenario: "large-space-20k",
    graph: DITTO.alias,
    simLatency: "0",
    simRouting: "url",
  })
  if (variant.slow) query.set("simSlow", variant.slow)
  try {
    await page.goto(`${BASE}/chat?${query}`, { waitUntil: "commit" })
    await page.locator(COMPOSER).first().waitFor({ timeout: 120_000 })
    await page.waitForFunction(
      () =>
        !!(window as unknown as Win).__dittoSimulator &&
        !!(window as unknown as Win).__SOLID_PULSE__,
      undefined,
      { timeout: 60_000 }
    )
    await settle(page, DITTO)
    await sim(page, () => (window as unknown as Win).__d2802Toasts?.splice(0))
    // ditto <-> subnet each cycle, with one trip through Personal Space.
    const route: Space[] = []
    for (let c = 0; c < CYCLES; c++) route.push(SUBNET, DITTO)
    route.push(PERSONAL, SUBNET, DITTO)
    let here = DITTO
    for (const [i, to] of route.entries()) {
      const step = `${i + 1}:${here.alias}->${to.alias}`
      if (here !== PERSONAL)
        await openMain(page, here, `${variant.name} ${step}`)
      const mark = await requestCount(page)
      if (
        variant.name === "access-refetch" ||
        variant.name === "back-and-forth"
      ) {
        await waitForQuery(page, "accessibleKnowledgeGraphs", false, 30_000)
        await invalidate(page, ["accessibleKnowledgeGraphs"])
        await waitForQuery(page, "accessibleKnowledgeGraphs", true)
      }
      if (
        variant.name === "sidebar-fetch" ||
        variant.name === "back-and-forth"
      ) {
        await invalidate(page, ["sessions"])
        await waitForQuery(page, "sessions", true)
      }
      if (variant.name === "drilled") await drillIn(page, here)
      if (variant.name === "back-and-forth") {
        // Out and straight back inside the held window, then on to `to`.
        await page.evaluate(
          (a) =>
            (window as unknown as Win).__dittoSimulator.selectDittosGraph(a),
          to.alias
        )
        await page.waitForTimeout(150)
        await page.evaluate(
          (a) =>
            (window as unknown as Win).__dittoSimulator.selectDittosGraph(a),
          here.alias
        )
        await page.waitForTimeout(150)
      }
      await page.evaluate(
        (a) => (window as unknown as Win).__dittoSimulator.selectDittosGraph(a),
        to.alias
      )
      await settle(page, to)
      await checkLanded(page, variant.name, step, here, to, mark)
      here = to
    }
  } catch (error) {
    failures.push({
      variant: variant.name,
      step: "run",
      check: "landed",
      detail: crashed ? "renderer crashed" : String(error).slice(0, 400),
    })
  } finally {
    await context.close().catch(() => {})
  }
}

const browser = await chromium.launch()
try {
  for (const variant of VARIANTS) {
    const before = checks.switches
    await runVariant(browser, variant)
    const mine = failures.filter((f) => f.variant === variant.name)
    console.log(
      `${variant.name}: ${checks.switches - before} switches, ${mine.length} failed checks`
    )
  }
} finally {
  await Promise.race([
    browser.close(),
    new Promise((r) => setTimeout(r, 10_000)),
  ])
}

console.log(`switches exercised: ${checks.switches}`)
for (const [name, count] of Object.entries(checks))
  if (name !== "switches") console.log(`  ${name}: ${count}/${checks.switches}`)
const top = [...perSwitch.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25)
console.log(`requests per plain switch (mean of ${plainSwitches}, top 25):`)
for (const [path, n] of top)
  console.log(`  ${(n / Math.max(plainSwitches, 1)).toFixed(2)}  ${path}`)
for (const f of failures.slice(0, 40))
  console.log(`FAIL ${f.variant} ${f.step} ${f.check}: ${f.detail}`)
const expected = VARIANTS.length * (CYCLES * 2 + 3)
if (failures.length || checks.switches !== expected) {
  console.error(
    `FAIL: ${failures.length} failed checks; ${checks.switches}/${expected} switches checked`
  )
  process.exit(1)
}
console.log("PASS: every switch landed on the active space's scope")
