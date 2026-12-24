#!/usr/bin/env bun
/**
 * Browser layout probe: an "Agent message via MCP" row opens an audit dialog
 * whose reply is a table card. The dialog portals to #v2-top-drawer-root on
 * <body>, outside `.product-shell`, so the feed's width rules for the row and
 * the assistant bubble do not apply. Unfixed, the bubble shrink-wraps, the
 * card's `container-type: inline-size` contributes no intrinsic width, and
 * the table collapses into a ~100px word-per-line column beside empty space.
 *
 *   SIMULATOR_URL=http://127.0.0.1:3019 bun scripts/tests/simulator-agent-view-dialog.ts
 *
 * SCREENSHOT_DIR=<dir> saves one screenshot per viewport. Exits non-zero on
 * any failed geometry assertion, and on an empty match (a probe that matched
 * nothing must not read as a pass).
 */
import { mkdir } from "node:fs/promises"
import { chromium } from "playwright"

const url = process.env.SIMULATOR_URL
if (!url) throw new Error("SIMULATOR_URL is required")
const THREAD = "sim-agent-view-dialog"
const VIEWPORTS = [
  { name: "desktop-1280", width: 1280, height: 860 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "phone-390", width: 390, height: 844 },
]
// The card must use at least this share of the dialog body's inner width.
const MIN_FILL = 0.9

type Geometry = {
  bodyInner: number
  row: number
  bubble: number
  card: number
  view: number
  documentOverflow: number
  dialogOverflow: number
}

const browser = await chromium.launch()
const failures: string[] = []
let measured = 0
try {
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
    })
    const page = await context.newPage()
    const pageErrors: string[] = []
    page.on("pageerror", (error) => pageErrors.push(String(error)))
    await page.goto(url)
    await page.locator("#main-content").waitFor()
    await page.waitForFunction(() => !!window.__dittoSimulator)
    await page.waitForTimeout(1500)
    await page.evaluate((id) => window.__dittoSimulator?.openThread(id), THREAD)
    const trigger = page
      .locator('[data-testid="agent-activity-note-trigger"]')
      .first()
    await trigger.waitFor({ timeout: 15000 })
    await trigger.click()
    const body = page.locator('[data-testid="agent-activity-dialog-body"]')
    await body.waitFor({ timeout: 5000 })
    await page
      .locator(
        '[data-testid="agent-activity-dialog-body"] [data-testid="view-card"]'
      )
      .waitFor({ timeout: 5000 })
    await page.waitForTimeout(500)

    const geometry = await page.evaluate((): Geometry | null => {
      const bodyEl = document.querySelector<HTMLElement>(
        '[data-testid="agent-activity-dialog-body"]'
      )
      if (!bodyEl) return null
      const card = bodyEl.querySelector<HTMLElement>(
        '[data-testid="view-card"]'
      )
      const view = bodyEl.querySelector<HTMLElement>(".dt-view")
      const row = bodyEl.querySelector<HTMLElement>(".chat-message-row")
      const bubble = bodyEl.querySelector<HTMLElement>(".chat-message-bubble")
      if (!card || !view || !row || !bubble) return null
      const style = getComputedStyle(bodyEl)
      const bodyInner =
        bodyEl.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight)
      const dialog = bodyEl.closest<HTMLElement>('[role="dialog"]')
      return {
        bodyInner,
        row: row.getBoundingClientRect().width,
        bubble: bubble.getBoundingClientRect().width,
        card: card.getBoundingClientRect().width,
        view: view.getBoundingClientRect().width,
        documentOverflow:
          document.documentElement.scrollWidth - window.innerWidth,
        dialogOverflow: dialog ? dialog.scrollWidth - dialog.clientWidth : -1,
      }
    })
    // Diagnostics first, so a missing-structure failure still leaves the
    // screenshot and the page errors for that viewport.
    const dir = process.env.SCREENSHOT_DIR
    if (dir) {
      await mkdir(dir, { recursive: true })
      await page.screenshot({ path: `${dir}/${viewport.name}.png` })
    }
    if (pageErrors.length)
      failures.push(`${viewport.name}: page errors ${pageErrors.join("; ")}`)
    if (!geometry) {
      failures.push(
        `${viewport.name}: missing-structure (row/bubble/view-card)`
      )
      await context.close()
      continue
    }
    measured += 1
    console.log(viewport.name, JSON.stringify(geometry))
    if (geometry.bodyInner < 100)
      failures.push(`${viewport.name}: not-rendered body=${geometry.bodyInner}`)
    if (geometry.card < geometry.bodyInner * MIN_FILL)
      failures.push(
        `${viewport.name}: squeezed card=${geometry.card.toFixed(0)} of ${geometry.bodyInner.toFixed(0)}`
      )
    if (geometry.view < geometry.bodyInner * MIN_FILL)
      failures.push(
        `${viewport.name}: squeezed view=${geometry.view.toFixed(0)} of ${geometry.bodyInner.toFixed(0)}`
      )
    if (geometry.documentOverflow > 1)
      failures.push(
        `${viewport.name}: document-overflow ${geometry.documentOverflow}`
      )
    if (geometry.dialogOverflow > 1)
      failures.push(
        `${viewport.name}: dialog-overflow ${geometry.dialogOverflow}`
      )
    await context.close()
  }
} finally {
  await browser.close()
}

if (measured !== VIEWPORTS.length)
  failures.push(`coverage: measured ${measured} of ${VIEWPORTS.length}`)
if (failures.length) {
  console.error(`FAIL (${failures.length})\n${failures.join("\n")}`)
  process.exit(1)
}
console.log(`PASS viewports=${measured}`)
