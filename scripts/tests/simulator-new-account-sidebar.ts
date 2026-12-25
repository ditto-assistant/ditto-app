#!/usr/bin/env bun
/**
 * A new account's agents pane before its first message (DITTO-2145).
 *
 * A fresh account has no Main row until it sends a message (the backend
 * writes Main on the first explicit write), so the pane used to show only
 * "Your agents" and "New agent" until then: an app that looks broken at the
 * signup-to-first-use step. Ditto must lead the pane from the first load, as
 * its name alone, with no "Your main agent" subtitle.
 *
 * Drives `?scenario=empty` (a completely empty account) and `?scenario=new-user`
 * on a desktop viewport, gets past the welcome dialog the way a person would,
 * and checks the pane before any message. Clicking Ditto must keep the person
 * in Ditto's chat, its avatar must animate while the first reply streams
 * (DITTO-2163), and after the first message the pane still holds exactly one
 * Ditto.
 *
 * Run against `bun run simulator --host 127.0.0.1 --port 3001` (or set
 * SIMULATOR_URL). Screenshots land in artifacts/new-account-sidebar/.
 */
import { strict as assert } from "node:assert"
import { mkdir } from "node:fs/promises"
import { chromium, type Page } from "playwright"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001").replace(
  /\/$/,
  ""
)
const OUT = process.env.SIDEBAR_ARTIFACTS ?? "artifacts/new-account-sidebar"
await mkdir(OUT, { recursive: true })

const browser = await chromium.launch({ headless: true })
const issues: string[] = []

async function passWelcome(page: Page): Promise<void> {
  const welcome = page.getByTestId("welcome-modal")
  const shown = await welcome
    .waitFor({ state: "visible", timeout: 15_000 })
    .then(() => true)
    .catch(() => false)
  if (!shown) return
  const consent = page.locator("#welcome-consent")
  if (await consent.count()) await consent.check()
  await page.getByTestId("welcome-continue").click()
  await welcome.waitFor({ state: "detached", timeout: 15_000 })
}

async function assertDittoLeadsPane(
  page: Page,
  where: string,
  shot: string
): Promise<void> {
  const nav = page.getByRole("complementary", { name: "Ditto navigation" })
  await nav.getByText("Your agents").first().waitFor({ timeout: 20_000 })
  const ditto = nav.locator(".bot-primary__card")
  await ditto
    .waitFor({ state: "visible", timeout: 5_000 })
    .catch(() => undefined)
  await page.screenshot({ path: `${OUT}/${shot}.png` })
  assert.equal(
    await ditto.count(),
    1,
    `${where}: Ditto is missing from the agents pane before the first message`
  )
  assert.equal(
    await ditto.evaluate((card) => {
      const copy = card.cloneNode(true) as HTMLElement
      // Ditto's name is drawn as the brand wordmark.
      copy
        .querySelectorAll("[data-ditto-wordmark]")
        .forEach((mark) => mark.replaceWith(mark.getAttribute("aria-label")!))
      return (copy.textContent ?? "").replace(/\s+/g, " ").trim()
    }),
    "Main Ditto",
    `${where}: the Ditto row shows more than its name`
  )
  assert.equal(
    await nav.getByText("Your main agent").count(),
    0,
    `${where}: the "Your main agent" subtitle is still shown`
  )
}

async function run(scenario: "empty" | "new-user"): Promise<void> {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 860 },
  })
  const page = await context.newPage()
  page.on("pageerror", (error) =>
    issues.push(`${scenario} pageerror: ${error.message}`)
  )
  page.on("console", (message) => {
    if (message.text().includes("[REGRESSION] #main-content remounted"))
      issues.push(`${scenario}: ${message.text()}`)
  })
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (url.origin !== new URL(BASE).origin) return
    if (/^\/api\/v\d+\//.test(url.pathname))
      issues.push(
        `${scenario} unmocked API request: ${request.method()} ${url.pathname}`
      )
  })
  try {
    await checkPane(page, scenario)
  } catch (error) {
    // "Never rendered" and "rendered without Ditto" are different findings.
    await page
      .screenshot({ path: `${OUT}/${scenario}-failure.png` })
      .catch(() => undefined)
    throw error
  } finally {
    await context.close()
  }
}

async function checkPane(
  page: Page,
  scenario: "empty" | "new-user"
): Promise<void> {
  await page.goto(`${BASE}/?scenario=${scenario}`, {
    waitUntil: "domcontentloaded",
  })
  // An unconsented fresh account holds the shell behind the welcome modal
  // until consent is accepted; wait for whichever mounts first.
  await page
    .locator('[data-testid="welcome-modal"], #main-content')
    .first()
    .waitFor({ state: "visible", timeout: 30_000 })
  await passWelcome(page)
  await page.waitForSelector("#main-content", { timeout: 30_000 })
  await assertDittoLeadsPane(page, `${scenario} first load`, `${scenario}-1`)

  await page.locator(".bot-primary__card").click()
  const current = await page
    .waitForSelector(".bot-primary__card[aria-current=page]", {
      timeout: 5_000,
    })
    .then(() => true)
    .catch(() => false)
  assert(current, `${scenario}: opening Ditto did not leave Ditto current`)
  await page.screenshot({ path: `${OUT}/${scenario}-2-opened.png` })

  // The first message writes Main; the pane keeps exactly one Ditto.
  const composer = page.getByRole("textbox", { name: /Message Ditto/ })
  await composer.fill("Hello Ditto")
  // Watch from before the send: the first reply can be short.
  const animated = page
    .waitForSelector(".bot-primary__card .agent-avatar[data-working]", {
      state: "attached",
      timeout: 15_000,
    })
    .then(() => true)
    .catch(() => false)
  await composer.press("Enter")
  // Ditto's avatar works while its first reply streams, as a listed Main's
  // does (DITTO-2163).
  assert(
    await animated,
    `${scenario}: Ditto's avatar did not animate during its first reply`
  )
  await page.screenshot({ path: `${OUT}/${scenario}-3-working.png` })
  await page.getByText("Hello Ditto").first().waitFor({ timeout: 15_000 })
  await page.waitForTimeout(1_500)
  await assertDittoLeadsPane(
    page,
    `${scenario} after the first message`,
    `${scenario}-4-sent`
  )
  // No reload step: the simulator's empty account can drop its just-saved
  // Terms acceptance on an immediate reload and show the Terms gate instead,
  // which says nothing about the pane.
}

let failed = false
for (const scenario of ["empty", "new-user"] as const) {
  try {
    await run(scenario)
    console.log(`PASS new-account-sidebar ${scenario}`)
  } catch (error) {
    failed = true
    console.error(`FAIL new-account-sidebar ${scenario}`, error)
  }
}
await browser.close()
if (issues.length) {
  console.error(`Issues:\n${[...new Set(issues)].join("\n")}`)
  failed = true
}
if (failed) process.exit(1)
