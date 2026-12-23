#!/usr/bin/env bun
/**
 * Disconnecting a chat app from its drawer asks the question ON TOP of that
 * drawer. On a phone, tapping Disconnect in the Slack drawer used to do
 * nothing visible: the confirmation queued BEHIND the open drawer and only
 * appeared after the drawer was closed with X, over a page the person was no
 * longer looking at.
 *
 * Opens Settings → Connectors at phone size with touch input, opens Slack,
 * taps Disconnect, and requires the confirmation to be the visible drawer
 * while Slack's drawer is set aside. Then confirms with a held touch and
 * requires the Settings tab under the drawer to be unchanged, and Slack's
 * drawer to come back.
 *
 * Run against `bun run simulator --host 127.0.0.1 --port 3001` (or set
 * SIMULATOR_URL). Screenshots land in artifacts/confirm-tap/.
 */
import { strict as assert } from "node:assert"
import { mkdir } from "node:fs/promises"
import { chromium } from "playwright"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001").replace(
  /\/$/,
  ""
)
if (!["127.0.0.1", "localhost"].includes(new URL(BASE).hostname))
  throw new Error("Simulator only")
const OUT = process.env.CONFIRM_TAP_ARTIFACTS ?? "artifacts/confirm-tap"
await mkdir(OUT, { recursive: true })

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROME_PATH,
  args: ["--no-sandbox"],
})
const page = await browser.newPage({
  viewport: { width: 412, height: 915 },
  isMobile: true,
  hasTouch: true,
})
try {
  await page.goto(`${BASE}/settings/apps`, { waitUntil: "domcontentloaded" })
  await page
    .locator(".settings-page-tabs")
    .waitFor({ state: "visible", timeout: 60_000 })
  const selectedTab = () =>
    page.locator(".settings-page-tab[aria-selected='true']").getAttribute("id")
  assert.equal(await selectedTab(), "settings-page-tab-apps")

  await page.getByPlaceholder(/Search apps/).fill("Slack")
  // The fixture's Slack connection needs attention, so its row is labelled
  // "Reconnect Slack"; it opens the same drawer as Manage.
  const slackRow = page.getByRole("button", {
    name: /^(Manage|Reconnect|Review) Slack/,
  })
  await slackRow.waitFor({ state: "visible", timeout: 30_000 })
  await slackRow.tap()
  const visibleDialogs = page.locator(
    "[data-slot='dialog-content']:not([hidden])"
  )
  const slackDrawer = visibleDialogs.filter({ hasText: "Chat history" })
  await slackDrawer.waitFor({ state: "visible" })
  await page.waitForTimeout(400)
  await slackDrawer
    .getByRole("button", { name: /^Disconnect$/ })
    .first()
    .tap()

  // The question must be what the person sees now, not queued behind Slack.
  const confirm = page.locator(".confirmation-drawer:not([hidden])")
  const shown = await confirm
    .waitFor({ state: "visible", timeout: 2_000 })
    .then(() => true)
    .catch(() => false)
  await page.screenshot({ path: `${OUT}/after-disconnect-tap.png` })
  assert.ok(
    shown,
    "tapping Disconnect in the Slack drawer did not show its confirmation (it is queued behind the drawer)"
  )
  assert.equal(
    await slackDrawer.count(),
    0,
    "Slack's drawer is still showing alongside its confirmation"
  )
  console.log("ok confirmation replaced the Slack drawer")

  await page.waitForTimeout(400) // let the drawer motion settle
  const confirmButton = confirm.getByRole("button", { name: /^Disconnect$/ })
  const box = await confirmButton.boundingBox()
  assert.ok(box, "confirm button has no box")
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  const url = page.url()
  // A real finger stays down for a while; dispatch it like one.
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y }],
  })
  await page.waitForTimeout(150)
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  })
  await page.waitForTimeout(800)
  await page.screenshot({ path: `${OUT}/after-confirm.png` })
  assert.equal(
    await selectedTab(),
    "settings-page-tab-apps",
    "the confirming tap switched the Settings tab beneath the drawer"
  )
  assert.equal(page.url(), url, "the confirming tap navigated")
  assert.equal(await confirm.count(), 0, "the confirmation stayed open")
  await slackDrawer.waitFor({ state: "visible", timeout: 2_000 })
  console.log("ok Slack's drawer returned after confirming")
  console.log("PASS")
} catch (error) {
  await page.screenshot({ path: `${OUT}/failure.png` }).catch(() => {})
  throw error
} finally {
  await browser.close()
}
