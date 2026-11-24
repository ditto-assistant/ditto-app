#!/usr/bin/env bun
/**
 * Browser verification for native-feeling right-click context menus against
 * the built simulator.
 *
 *   bun run build:simulator && node --experimental-strip-types scripts/tests/start-simulator-preview.ts
 *   SIMULATOR_URL=http://127.0.0.1:4173 bun scripts/tests/simulator-context-menu.ts
 */
import { strict as assert } from "node:assert"
import { mkdirSync } from "node:fs"
import { chromium } from "playwright"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173").replace(
  /\/$/,
  ""
)
const OUT = "artifacts/context-menu"
mkdirSync(OUT, { recursive: true })

async function main() {
  const browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    deviceScaleFactor: 2,
    colorScheme: "dark",
  })
  const page = await context.newPage()
  const consoleErrors: string[] = []
  page.on("pageerror", (err) => consoleErrors.push(String(err)))

  await page.goto(`${BASE}/?snapshotTheme=dark`, { timeout: 120_000 })
  await page.waitForFunction(() => !!window.__dittoSimulator, null, {
    timeout: 120_000,
  })

  // Dismiss any first-run dialog overlays.
  for (let i = 0; i < 4; i++) {
    if (!(await page.locator('[data-slot="dialog-overlay"]').count())) break
    await page.keyboard.press("Escape")
    await page
      .locator('[data-slot="dialog-overlay"]')
      .first()
      .waitFor({
        state: "detached",
        timeout: 2_000,
      })
      .catch(() => {})
  }

  // Wait for sidebar chat apps or agents to render.
  const appRow = page
    .locator(".bot-chat-apps .bot-row__open[data-unread]")
    .first()
  await appRow.waitFor({ state: "visible", timeout: 30_000 })

  // 1. Right-click unread messaging app in expanded sidebar -> Mark all read.
  const unreadAppsBefore = await page
    .locator(".bot-chat-apps .bot-row__open[data-unread]")
    .count()
  await appRow.click({ button: "right" })
  const menu = page.getByTestId("ditto-context-menu")
  await menu.waitFor({ state: "visible", timeout: 5_000 })

  const box = await menu.boundingBox()
  assert(box, "context menu must have a bounding box")
  assert(
    box.x >= 0 &&
      box.y >= 0 &&
      box.x + box.width <= 1280 &&
      box.y + box.height <= 860,
    `context menu clipped off-screen: ${JSON.stringify(box)}`
  )
  await page.screenshot({ path: `${OUT}/sidebar-app-context-menu.png` })

  const markAllRead = menu.locator('[data-context-menu-item="mark-all-read"]')
  await markAllRead.waitFor({ state: "visible", timeout: 3_000 })
  assert.equal(await markAllRead.getAttribute("aria-disabled"), null)
  await markAllRead.click()
  await menu.waitFor({ state: "detached", timeout: 5_000 })
  await page.waitForFunction(
    (before) =>
      document.querySelectorAll(".bot-chat-apps .bot-row__open[data-unread]")
        .length < before,
    unreadAppsBefore,
    { timeout: 5_000 }
  )

  // 2. Keyboard navigation & Escape dismissal on Main Ditto card.
  const mainCard = page.locator(".bot-primary__card").first()
  await mainCard.click({ button: "right" })
  await menu.waitFor({ state: "visible", timeout: 5_000 })
  await page.keyboard.press("ArrowDown")
  const activeCount = await menu.locator('[data-active="true"]').count()
  assert.equal(activeCount, 1, "ArrowDown should highlight one menu item")
  await page.keyboard.press("Escape")
  await menu.waitFor({ state: "detached", timeout: 5_000 })

  // 3. Shift+Right-Click escape hatch should NOT open Ditto's custom menu.
  await mainCard.click({ button: "right", modifiers: ["Shift"] })
  assert.equal(
    await menu.count(),
    0,
    "Shift+Right-Click must allow the native browser context menu"
  )

  // 4. Collapse sidebar to StudioRail and right-click Launcher & an app on the rail.
  const toggleSidebar = page
    .getByRole("button", { name: "Collapse sidebar" })
    .first()
  await toggleSidebar.waitFor({ state: "visible", timeout: 5_000 })
  await toggleSidebar.click()
  const rail = page.locator(".studio-rail")
  await rail.waitFor({ state: "visible", timeout: 5_000 })
  const railLauncher = rail.locator(".launcher__trigger").first()
  await railLauncher.click({ button: "right" })
  await menu.waitFor({ state: "visible", timeout: 5_000 })
  const railBox = await menu.boundingBox()
  assert(
    railBox && railBox.x >= 0 && railBox.x + railBox.width <= 1280,
    `rail context menu clipped: ${JSON.stringify(railBox)}`
  )
  await page.screenshot({ path: `${OUT}/rail-launcher-context-menu.png` })
  await page.keyboard.press("Escape")
  await menu.waitFor({ state: "detached", timeout: 5_000 })

  // 5. Open Main chat and test right-click on a message bubble + native preservation in composer.
  await page.evaluate(() => window.__dittoSimulator!.openThread("main"))
  const assistantBubble = page
    .locator(".chat-message-row.is-assistant .chat-message-card p")
    .last()
  await assistantBubble.waitFor({ state: "visible", timeout: 30_000 })
  await assistantBubble.scrollIntoViewIfNeeded()
  await assistantBubble.click({ button: "right" })
  await menu.waitFor({ state: "visible", timeout: 5_000 })
  await menu
    .locator('[data-context-menu-item="copy-message"]')
    .waitFor({ state: "visible", timeout: 3_000 })
  await page.screenshot({ path: `${OUT}/chat-message-context-menu.png` })
  await page.keyboard.press("Escape")
  await menu.waitFor({ state: "detached", timeout: 5_000 })

  // Composer textarea must keep native right-click menu.
  const composer = page.locator("textarea").first()
  if (await composer.isVisible().catch(() => false)) {
    await composer.click({ button: "right" })
    assert.equal(
      await menu.count(),
      0,
      "Right-clicking inside composer textarea must preserve native menu"
    )
  }

  assert.equal(
    consoleErrors.length,
    0,
    `Unexpected page errors: ${consoleErrors.join("; ")}`
  )
  console.log("PASS: simulator-context-menu verified all right-click flows")
  await browser.close()
}

await main()
