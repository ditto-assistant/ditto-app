#!/usr/bin/env bun
/**
 * Browser probe for FB-120 / DITTO-3043: a composer draft stays with its own
 * chat, and the first message of a newly opened agent chat is always visible.
 *
 *   SIMULATOR_URL=http://127.0.0.1:3018 bun scripts/tests/simulator-agent-drafts.ts
 *   AGENT_DRAFT_VIEWPORTS=desktop,mobile
 *
 * "New chat" always starts empty (DITTO-2586), so text left in an unsent new
 * chat is not expected back.
 *
 * Drives the built simulator through the sidebar's "New chat" action (what
 * Live Mode's create_agent opens too) and the composer's own submit paths.
 */
import { type Browser, chromium, type Page } from "playwright"
import { readComposerValue } from "./composerLocator"

/** The agent row ··· button's name: "Actions for <name>" on the main agent, "Agent actions for <name>" otherwise. */
const agentActionsName = (name: string) =>
  new RegExp(
    `^(?:Agent actions|Actions) for ${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`
  )

const url = process.env.SIMULATOR_URL
if (!url) throw new Error("SIMULATOR_URL is required")
const viewports: Record<string, { width: number; height: number }> = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
}
const selected = (process.env.AGENT_DRAFT_VIEWPORTS ?? "desktop,mobile")
  .split(",")
  .map((name) => name.trim())
for (const name of selected)
  if (!Object.hasOwn(viewports, name))
    throw new Error(`Unknown viewport: ${name}`)
const only = process.env.AGENT_DRAFT_SCENARIOS?.split(",").map((name) =>
  name.trim()
)

const MAIN_DRAFT = "unfinished thought for Ditto"
const composer = (page: Page) => page.getByTestId("chat-composer-textarea")
const settle = (page: Page) => page.waitForTimeout(400)
const value = async (page: Page) => {
  await settle(page)
  return (await composer(page).count())
    ? readComposerValue(composer(page).first())
    : "<no composer>"
}
const active = (page: Page) =>
  page.evaluate(() => window.__dittoSimulator!.activeChat().threadId)

/** Holds thread creation so there is time to type while the send waits. */
const queries: Record<string, string> = {
  "typing-on-during-send": "?simWire=1&simLatency=0&simSlow=/threads:1500",
}

async function fresh(browser: Browser, name: string, query = "") {
  const context = await browser.newContext({
    viewport: viewports[name],
    hasTouch: name === "mobile",
    isMobile: name === "mobile",
  })
  const page = await context.newPage()
  page.setDefaultTimeout(10_000)
  await page.goto(url! + query, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(() => !!window.__dittoSimulator)
  await page.evaluate(() => window.__dittoSimulator!.openMainThread())
  await composer(page).waitFor({ state: "visible" })
  await page.waitForTimeout(1500)
  return page
}

/** A phone can already be on its app menu, which is also its start screen. */
async function openAppMenu(page: Page) {
  const button = page.getByRole("button", { name: "Open app menu" })
  await button.or(page.locator("#mobile-sidebar")).first().waitFor()
  if (!(await page.locator("#mobile-sidebar").isVisible())) await button.click()
  await page.locator("#mobile-sidebar").waitFor()
  await page.waitForTimeout(600)
}

async function newThread(page: Page, agent: string) {
  if ((page.viewportSize()?.width ?? 1440) < 1024) {
    await openAppMenu(page)
    // Phone rows have no ··· button: a long press or Shift+F10 opens the menu.
    await page
      .locator(".bot-row__open")
      .filter({
        has: page.locator(".bot-row__name", { hasText: agent }),
        visible: true,
      })
      .first()
      .press("Shift+F10")
  } else {
    const trigger = page
      .getByRole("button", { name: agentActionsName(agent) })
      .filter({ visible: true })
      .first()
    await trigger.hover().catch(() => {})
    await trigger.click()
  }
  await page.getByRole("menuitem", { name: "New chat", exact: true }).click()
  await composer(page).waitFor({ state: "visible" })
  await settle(page)
}

const openMain = async (page: Page) => {
  await page.evaluate(() => window.__dittoSimulator!.openMainThread())
  await settle(page)
}

/** Switches Space through its own control and waits until it is active. */
async function openSpace(page: Page, name: string) {
  const mobile = (page.viewportSize()?.width ?? 1440) < 1024
  if (mobile) {
    await openAppMenu(page)
  }
  const scope = page.locator(mobile ? "#mobile-sidebar" : ".studio-panel-head")
  await scope
    .getByRole("button", {
      name: /^Memory: .*Activate to switch memories\.$/,
    })
    .click()
  // The menu scales in; the keyboard selects without chasing the moving item.
  await page
    .locator(".workspace-menu")
    .getByRole("menuitemradio", { name: new RegExp(`^${name}`) })
    .press("Enter")
  await scope
    .getByRole("button", {
      name: `Memory: ${name}. Activate to switch memories.`,
      exact: true,
    })
    .waitFor()
  await page.waitForTimeout(1500)
  if (mobile) await openMain(page)
}

/** Every user row's text, only what is on screen in the feed. */
const feedHas = async (page: Page, text: string) => {
  try {
    await page
      .locator("#main-content [data-turn-key]")
      .filter({ hasText: text })
      .first()
      .waitFor({ state: "visible", timeout: 6000 })
    return true
  } catch {
    return false
  }
}

/** What Live Mode dispatches for create_agent's first_message. */
const livePrompt = (page: Page, text: string) =>
  page.evaluate(
    (text) =>
      new Promise<{ status: string; reason?: string }>((resolve) => {
        const detail = {
          text,
          source: "voice",
          handled: false,
          complete: resolve,
          control: { signal: new AbortController().signal, accept: () => {} },
        }
        window.dispatchEvent(new CustomEvent("ditto:live-prompt", { detail }))
        if (!detail.handled) resolve({ status: "unclaimed" })
        setTimeout(() => resolve({ status: "timeout" }), 20_000)
      }),
    text
  )

type Check = (name: string, ok: boolean, detail?: string) => void
const scenarios: Record<string, (page: Page, check: Check) => Promise<void>> = {
  async "main-to-new-agent"(page, check) {
    await openMain(page)
    await composer(page).fill(MAIN_DRAFT)
    await settle(page)
    await newThread(page, "Research agent")
    let v = await value(page)
    check("new agent chat opens empty", v === "", v)
    await composer(page).fill("draft for research")
    await openMain(page)
    v = await value(page)
    check("Main keeps its own draft", v === MAIN_DRAFT, v)
    await newThread(page, "Research agent")
    v = await value(page)
    check("New chat starts empty again", v === "", v)
    await openMain(page)
    v = await value(page)
    check("Main still keeps its draft", v === MAIN_DRAFT, v)
  },
  async "agent-to-agent"(page, check) {
    await newThread(page, "Research agent")
    await composer(page).fill("only for research")
    await settle(page)
    await newThread(page, "Planning agent")
    const v = await value(page)
    check("a second agent's new chat opens empty", v === "", v)
    await newThread(page, "Research agent")
    const back = await value(page)
    check("New chat on the first starts empty", back === "", back)
  },
  async reload(page, check) {
    await openMain(page)
    await composer(page).fill(MAIN_DRAFT)
    await settle(page)
    await newThread(page, "Research agent")
    await composer(page).fill("research, before reload")
    await settle(page)
    await page.reload({ waitUntil: "domcontentloaded" })
    await page.waitForFunction(() => !!window.__dittoSimulator)
    await composer(page).waitFor({ state: "visible" })
    await page.waitForTimeout(1500)
    await openMain(page)
    const v = await value(page)
    check("Main's draft survives the reload", v === MAIN_DRAFT, v)
    await newThread(page, "Research agent")
    const r = await value(page)
    check("New chat starts empty after the reload", r === "", r)
  },
  async "space-switch"(page, check) {
    await newThread(page, "Research agent")
    await composer(page).fill("personal only")
    await settle(page)
    await openSpace(page, "Writing")
    let v = await value(page)
    check("the other Space's composer is empty", v === "", v)
    await openSpace(page, "Personal Space")
    await newThread(page, "Research agent")
    v = await value(page)
    check("New chat starts empty back in the first Space", v === "", v)
  },
  async "typed-first-message"(page, check) {
    await openMain(page)
    await composer(page).fill(MAIN_DRAFT)
    await settle(page)
    await newThread(page, "Research agent")
    await composer(page).fill("first task typed")
    await page
      .getByRole("button", { name: "Send message", exact: true })
      .click()
    const seen = await feedHas(page, "first task typed")
    const thread = await active(page)
    check("the first message is visible", seen, `thread=${thread}`)
    check("it lands in a thread of its own", !!thread, String(thread))
    let v = await value(page)
    check("the composer is empty after the send", v === "", v)
    await openMain(page)
    v = await value(page)
    check("Main keeps its draft", v === MAIN_DRAFT, v)
    check(
      "the message is not in Main",
      !(await page
        .locator("#main-content [data-turn-key]")
        .filter({ hasText: "first task typed" })
        .count())
    )
    await newThread(page, "Research agent")
    v = await value(page)
    check("the sent text does not come back", v === "", v)
  },
  async "typing-on-during-send"(page, check) {
    await newThread(page, "Research agent")
    await composer(page).fill("slow first task")
    await page
      .getByRole("button", { name: "Send message", exact: true })
      .click()
    await page.waitForTimeout(500)
    await composer(page).fill("and another thing")
    check(
      "the first message is visible",
      await feedHas(page, "slow first task"),
      `thread=${await active(page)}`
    )
    // Past the held request, so the created thread is the one on screen.
    await page.waitForFunction(
      () => !!window.__dittoSimulator!.activeChat().threadId,
      undefined,
      { timeout: 6000 }
    )
    await page.waitForTimeout(1600)
    const v = await value(page)
    check("the newer text goes along", v === "and another thing", v)
  },
  async "live-keeps-new-thread-draft"(page, check) {
    await newThread(page, "Research agent")
    await composer(page).fill("half typed for research")
    await settle(page)
    const receipt = await livePrompt(page, "spoken task")
    check(
      "the spoken message is visible",
      await feedHas(page, "spoken task"),
      JSON.stringify(receipt)
    )
    const v = await value(page)
    check("the half-typed draft follows", v === "half typed for research", v)
  },
  async "live-first-message"(page, check) {
    await openMain(page)
    await composer(page).fill(MAIN_DRAFT)
    await settle(page)
    await newThread(page, "Research agent")
    const receipt = await livePrompt(page, "first task by voice")
    check(
      "Live's first message is accepted",
      ["started", "queued", "completed"].includes(receipt.status),
      JSON.stringify(receipt)
    )
    check(
      "Live's first message is visible",
      await feedHas(page, "first task by voice"),
      `thread=${await active(page)}`
    )
    let v = await value(page)
    check("the new chat's composer is empty", v === "", v)
    await page.reload({ waitUntil: "domcontentloaded" })
    await page.waitForFunction(() => !!window.__dittoSimulator)
    await composer(page).waitFor({ state: "visible" })
    await page.waitForTimeout(1500)
    await openMain(page)
    v = await value(page)
    check("Main's draft survives, also a reload", v === MAIN_DRAFT, v)
  },
}

for (const name of only ?? [])
  if (!Object.hasOwn(scenarios, name))
    throw new Error(`Unknown scenario: ${name}`)

const browser = await chromium.launch()
let failures = 0
let checks = 0
for (const vp of selected)
  for (const [name, run] of Object.entries(scenarios)) {
    if (only && !only.includes(name)) continue
    let page: Page
    try {
      page = await fresh(browser, vp, queries[name])
    } catch (error) {
      checks++
      failures++
      console.log(
        `FAIL ${vp}/${name}: could not open: ${String(error).split("\n")[0]}`
      )
      continue
    }
    try {
      await run(page, (label, ok, detail) => {
        checks++
        if (!ok) failures++
        console.log(
          `${ok ? "PASS" : "FAIL"} ${vp}/${name}: ${label}${detail !== undefined && (!ok || process.env.VERBOSE) ? ` [${detail}]` : ""}`
        )
      })
    } catch (error) {
      checks++
      failures++
      console.log(
        `FAIL ${vp}/${name}: threw ${String(error).split("\n").slice(0, 3).join(" ")}`
      )
    }
    if (process.env.SHOTS)
      await page.screenshot({ path: `${process.env.SHOTS}-${vp}-${name}.png` })
    await page.context().close()
  }
await browser.close()
console.log(`checks: ${checks}  failures: ${failures}`)
if (failures || !checks) process.exit(1)
