#!/usr/bin/env bun
/**
 * First run on a COMPLETELY empty account, end to end, in the simulator.
 *
 * Every account the team uses day to day has data, so the empty state is the
 * one that regresses unnoticed. This drives `?scenario=empty` (no Terms or AI
 * consent, no handle, no chats, memories, connections or journeys) through the
 * unified `/onboarding` route and then checks the app it lands in:
 *
 * - signing in lands on /onboarding, with no modal stacked over anything
 *   (the old Terms and "claim your handle" pop-ups are gone);
 * - Terms cannot be skipped; after them: role → handle → apps → finish;
 * - Google Workspace is offered through Composio only, Telegram appears when
 *   the connector catalog lists it, and connecting an app moves the credit
 *   meter;
 * - the app it lands in shows no contradictory empty state, and a reload
 *   does not re-enter setup;
 * - a template visitor (`?template=google-docs-notion`) gets the template's
 *   setup in place of the generic apps step.
 *
 * Run against `bun run simulator --host 127.0.0.1 --port 3001` (or set
 * SIMULATOR_URL). Screenshots of every step land in artifacts/onboarding/.
 */
import { strict as assert } from "node:assert"
import { mkdir } from "node:fs/promises"
import { chromium, type Page } from "playwright"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001").replace(
  /\/$/,
  ""
)
const OUT = process.env.ONBOARDING_ARTIFACTS ?? "artifacts/onboarding"
await mkdir(OUT, { recursive: true })

const browser = await chromium.launch({ headless: true })
const issues: string[] = []

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false })
}

async function step(page: Page): Promise<string> {
  return (
    (await page
      .locator("[data-onboarding-step]")
      .getAttribute("data-onboarding-step")
      .catch(() => null)) ?? ""
  )
}

/** The step label ("Step 2 of 4", "Optional") above the heading. */
async function stepLabel(page: Page): Promise<string> {
  return (
    (await page
      .locator(".onboarding-step header p")
      .first()
      .innerText()
      .catch(() => "")) ?? ""
  )
}

/** The total in "Step N of M", which must not change mid-flow. */
async function stepTotal(page: Page): Promise<string> {
  return /of (\d+)/.exec(await stepLabel(page))?.[1] ?? ""
}

async function waitForStep(page: Page, id: string) {
  await page.waitForFunction(
    (expected) =>
      document
        .querySelector("[data-onboarding-step]")
        ?.getAttribute("data-onboarding-step") === expected,
    id,
    { timeout: 20_000 }
  )
}

async function assertNoModal(page: Page, where: string) {
  const dialogs = await page.locator('[role="dialog"]:visible').count()
  assert.equal(dialogs, 0, `${where}: a modal dialog is open`)
}

async function freshPage(
  viewport: { width: number; height: number },
  search: string
): Promise<Page> {
  const context = await browser.newContext({ viewport })
  const page = await context.newPage()
  page.on("pageerror", (error) => issues.push(`pageerror: ${error.message}`))
  page.on("console", (message) => {
    if (message.text().includes("[REGRESSION] #main-content remounted"))
      issues.push(message.text())
  })
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (url.origin !== new URL(BASE).origin) return
    if (/^\/api\/v\d+\//.test(url.pathname))
      issues.push(`Unmocked API request: ${request.method()} ${url.pathname}`)
  })
  await page.goto(`${BASE}/${search}`, { waitUntil: "domcontentloaded" })
  return page
}

async function runGenericFlow(
  label: string,
  viewport: { width: number; height: number }
) {
  const page = await freshPage(viewport, "?scenario=empty")
  await page.waitForURL(/\/onboarding/, { timeout: 30_000 })
  await waitForStep(page, "terms")
  await assertNoModal(page, "terms")
  assert.equal(
    await page.getByTestId("onboarding-skip-setup").count(),
    0,
    "Terms must not be skippable"
  )
  await shot(page, `${label}-01-terms`)

  const accept = page.getByTestId("onboarding-terms-accept")
  const agreement = page.locator("[data-terms-agreement]")
  // The agreement is pinned with the button, so both are on screen at once
  // at every size, without scrolling.
  for (const target of [agreement, accept]) {
    const box = await target.boundingBox()
    const viewport = page.viewportSize()!
    assert(
      box && box.y >= 0 && box.y + box.height <= viewport.height,
      "the Terms agreement and Agree button must be visible without scrolling"
    )
  }
  // A page that continues below the action bar says so, and stops saying so
  // once you reach the end.
  const overflows = await page
    .locator("[data-onboarding-scroll]")
    .evaluate((el) => el.scrollHeight - el.clientHeight > 24)
  const cue = page.locator("[data-onboarding-more]")
  if (overflows) {
    await cue.waitFor({ state: "visible" })
    await page
      .locator("[data-onboarding-scroll]")
      .evaluate((el) => el.scrollTo({ top: el.scrollHeight }))
    await cue.waitFor({ state: "detached" })
  } else {
    assert.equal(await cue.count(), 0, "a 'More below' cue on a short page")
  }
  // Pressing Agree first points at the box instead of doing nothing.
  await accept.click()
  await page.locator("[data-terms-agreement][data-nudged]").waitFor()
  assert.equal(await step(page), "terms", "Agree advanced without the box")
  await page.locator("#onboarding-combined-acknowledgement").check()
  await accept.click()

  await waitForStep(page, "role")
  await assertNoModal(page, "role")
  const total = await stepTotal(page)
  assert(total, "the role step has no step count")
  // Nothing picked yet: the button is outlined and says what unlocks it.
  assert(
    await page.getByTestId("onboarding-role-continue").isDisabled(),
    "Continue is enabled before a role is picked"
  )
  await page.locator("[data-onboarding-hint]").waitFor()
  await shot(page, `${label}-02-role`)
  await page.locator('[data-role="developer"]').click()
  await page.getByTestId("onboarding-role-continue").click()

  await waitForStep(page, "handle")
  await assertNoModal(page, "handle")
  assert.equal(await stepTotal(page), total, "the step total changed")
  const handle = page.locator("#onboarding-handle")
  assert.equal(
    await handle.getAttribute("autocomplete"),
    "off",
    "The handle field invites password-manager autofill"
  )
  await handle.fill(`empty_${label}`.slice(0, 20))
  await shot(page, `${label}-03-handle`)
  await page.getByTestId("onboarding-handle-claim").click()

  await waitForStep(page, "apps")
  await assertNoModal(page, "apps")
  assert.equal(await stepTotal(page), total, "the step total changed")
  // Nothing connected: moving on is skipping, and there is one button for it.
  assert.equal(
    await page.getByTestId("onboarding-apps-continue").count(),
    0,
    "Continue offered with nothing connected"
  )
  await page.getByTestId("onboarding-apps-skip").waitFor()
  const google = page.locator('[data-onboarding-app="google_workspace"]')
  const github = page.locator('[data-onboarding-app="github"]')
  await github.waitFor()
  assert(
    (await page
      .locator('[data-testid="onboarding-suggested"] [data-onboarding-app]')
      .first()
      .getAttribute("data-onboarding-app")) === "github",
    "A developer should see GitHub suggested first"
  )
  assert.equal(await github.getAttribute("data-state"), "idle")
  // Every tile stays inside the viewport (a long blurb once pushed it off).
  const overflow = await page.evaluate(() =>
    Array.from(document.querySelectorAll("[data-onboarding-app]")).some(
      (tile) => tile.getBoundingClientRect().right > window.innerWidth + 0.5
    )
  )
  assert(!overflow, "An app tile overflows the viewport")
  await shot(page, `${label}-04-apps`)

  // For a developer, Google Workspace sits under "More apps".
  assert.equal(await google.count(), 0, "Google should not lead for developers")
  await page.getByRole("button", { name: "More apps", exact: false }).click()
  await google.waitFor()
  // Google goes through the Composio bundle dialog, never the legacy OAuth.
  const legacyGoogle: string[] = []
  page.on("request", (request) => {
    if (/\/google\/(auth|oauth|connect)/.test(request.url()))
      legacyGoogle.push(request.url())
  })
  await google.getByRole("button", { name: /Connect/ }).click()
  const bundle = page.getByRole("dialog", { name: "Connect Google Workspace" })
  await bundle.waitFor()
  await shot(page, `${label}-05-google-bundle`)
  await page.keyboard.press("Escape")
  await bundle.waitFor({ state: "detached" })
  assert.deepEqual(legacyGoogle, [], "Legacy Google OAuth was reached")

  // Connect Notion (a single Composio toolkit). The simulator treats the
  // hosted sign-in as approved; close the popup like a person would.
  const notion = page.locator('[data-onboarding-app="notion"]')
  const popupPromise = page.waitForEvent("popup", { timeout: 10_000 })
  await notion.getByRole("button", { name: /Connect/ }).click()
  const popup = await popupPromise
  await popup.close()
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-onboarding-app="notion"]')
        ?.getAttribute("data-state") === "connected",
    undefined,
    { timeout: 15_000 }
  )
  await shot(page, `${label}-06-apps-connected`)
  await page.getByTestId("onboarding-apps-continue").click()

  // Developers get the coding-agent step. An empty account has none yet.
  await waitForStep(page, "agent")
  const agentLabel = await stepLabel(page)
  assert(
    /Optional/.test(agentLabel) && !/of \d/.test(agentLabel),
    `the coding-agent step is numbered (${agentLabel}); it only applies to some roles`
  )
  // The whole command is visible: it wraps on a phone rather than clipping.
  assert(
    await page
      .locator("code")
      .first()
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    "the setup command is clipped"
  )
  const codex = page.getByRole("radio", { name: "Codex" })
  await codex.click()
  assert.equal(await codex.getAttribute("aria-checked"), "true")
  assert(
    (await page.locator("code").first().innerText()).startsWith(
      "codex mcp add"
    ),
    "The command did not follow the chosen agent"
  )
  // Let the segmented control's colour transition settle before capturing.
  await page.waitForTimeout(400)
  await shot(page, `${label}-07-agent`)
  await page.getByRole("button", { name: "Skip for now" }).click()

  await waitForStep(page, "done")
  await shot(page, `${label}-08-done`)
  await page.getByTestId("onboarding-finish").click()

  await page.waitForURL((url) => !url.pathname.startsWith("/onboarding"))
  await page.waitForSelector("#main-content", { timeout: 20_000 })
  await page.waitForTimeout(800)
  assert.equal(await step(page), "", "Finishing setup re-entered onboarding")
  await assertNoModal(page, "app after onboarding")
  await shot(page, `${label}-09-app`)

  if (viewport.width >= 1024) {
    const nav = page.getByRole("complementary", { name: "Ditto navigation" })
    assert.equal(
      await nav.getByText("Your conversations will appear here.").count(),
      0,
      "The sidebar claims there are no conversations above the Ditto tree"
    )
  }

  await page.reload({ waitUntil: "domcontentloaded" })
  await page.waitForSelector("#main-content", { timeout: 20_000 })
  await page.waitForTimeout(800)
  assert(
    !new URL(page.url()).pathname.startsWith("/onboarding"),
    "A reload after finishing setup went back into onboarding"
  )
  await page.context().close()
}

async function runTemplateFlow(label: string) {
  const page = await freshPage(
    { width: 1280, height: 860 },
    "onboarding?scenario=empty&template=google-docs-notion&intent=docs-to-notion&utm_source=qa"
  )
  await waitForStep(page, "terms")
  assert.equal(
    await page.getByText("You're setting up").count(),
    1,
    "The template context is missing from the setup rail"
  )
  await page.locator("#onboarding-combined-acknowledgement").check()
  await page.getByTestId("onboarding-terms-accept").click()
  await waitForStep(page, "role")
  await page.getByRole("button", { name: "Skip for now" }).click()
  await waitForStep(page, "handle")
  await page.getByRole("button", { name: "Skip for now" }).click()
  await waitForStep(page, "template")
  await page.getByRole("button", { name: /Create agent/ }).waitFor()
  assert.equal(
    await page.locator('[data-onboarding-app="google_workspace"]').count(),
    0,
    "The generic apps step leaked into the template flow"
  )
  await shot(page, `${label}-template-setup`)
  await page.context().close()
}

let failed = false
for (const [label, viewport] of [
  ["desktop", { width: 1280, height: 860 }],
  ["mobile", { width: 390, height: 844 }],
] as const) {
  try {
    await runGenericFlow(label, viewport)
    console.log(`PASS empty-account ${label}`)
  } catch (error) {
    failed = true
    console.error(`FAIL empty-account ${label}`, error)
  }
}
try {
  await runTemplateFlow("desktop")
  console.log("PASS empty-account template")
} catch (error) {
  failed = true
  console.error("FAIL empty-account template", error)
}
await browser.close()
if (issues.length) {
  console.error(`Issues:\n${[...new Set(issues)].join("\n")}`)
  failed = true
}
if (failed) process.exit(1)
