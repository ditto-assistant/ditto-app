#!/usr/bin/env bun
/**
 * Browser layering probe: controls opened from inside the "Agent message via
 * MCP" audit dialog must sit above it. The dialog portals into
 * #v2-top-drawer-root, a stacking context at z-index 4000; a menu or popover
 * portalled anywhere else on <body> paints underneath it, so its rows are
 * covered by the dialog (or, where the dialog does not reach, float over the
 * sidebar) and cannot be clicked.
 *
 *   SIMULATOR_URL=http://127.0.0.1:3019 bun scripts/tests/simulator-agent-dialog-layering.ts
 *
 * Checks, at desktop and phone widths:
 * - the reply's "Recalled N memories" list opens and every row is the
 *   topmost element at its centre and 2px inside its top and bottom edges
 *   (the label's 44px hit area must not reach over the first row);
 * - the reply's "More actions" menu opens and every item is topmost;
 * - Playwright can click a recalled row (its actionability check fails when
 *   another element would take the pointer), and doing so closes the dialog
 *   and opens the memory viewer, which is topmost.
 *
 * SCREENSHOT_DIR=<dir> saves screenshots. Exits non-zero on any failure and
 * on an empty match: a probe that inspected no rows must not read as a pass.
 */
import { mkdir } from "node:fs/promises"
import { chromium, type Page } from "playwright"

const url = process.env.SIMULATOR_URL
if (!url) throw new Error("SIMULATOR_URL is required")
const THREAD = "sim-agent-view-dialog"
const VIEWPORTS = [
  { name: "desktop-1440", width: 1440, height: 900 },
  { name: "phone-390", width: 390, height: 844 },
]

type Hit = { label: string; topmost: boolean; covering: string }

/**
 * Every match must be hit (itself or something inside it) at nine points:
 * its centre line and 2px inside its top and bottom edges, each sampled 8px
 * from the left, at the centre and 8px from the right. Something narrow (a
 * label's hit area) can cover one corner and miss the centre column. One
 * entry per match, naming the first point that was covered.
 */
async function topmost(page: Page, selector: string): Promise<Hit[]> {
  return page.evaluate((sel) => {
    const describe = (el: Element | null) => {
      if (!el) return "nothing"
      const id = el.id ? `#${el.id}` : ""
      const testid = el.closest("[data-testid]")?.getAttribute("data-testid")
      return `${el.tagName.toLowerCase()}${id}${testid ? ` in [${testid}]` : ""}`
    }
    return Array.from(document.querySelectorAll<HTMLElement>(sel))
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => {
        el.scrollIntoView({ block: "nearest" })
        const rect = el.getBoundingClientRect()
        const columns = [
          ["left", rect.left + 8],
          ["middle", rect.left + rect.width / 2],
          ["right", rect.right - 8],
        ] as const
        const rows = [
          ["top", rect.top + 2],
          ["centre", rect.top + rect.height / 2],
          ["bottom", rect.bottom - 2],
        ] as const
        let covering = ""
        for (const [row, y] of rows) {
          for (const [column, x] of columns) {
            const hit = document.elementFromPoint(x, y)
            if (!hit || !(hit === el || el.contains(hit))) {
              covering = `${describe(hit)} at ${row}-${column}`
              break
            }
          }
          if (covering) break
        }
        return {
          label: (el.textContent ?? "").trim().slice(0, 40),
          topmost: covering === "",
          covering,
        }
      })
  }, selector)
}

const browser = await chromium.launch()
const failures: string[] = []
let inspected = 0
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
    const dialog = page.locator('[data-testid="agent-activity-dialog"]')
    await dialog.waitFor({ timeout: 5000 })

    // 1. Recalled memories, opened from inside the dialog.
    const recalled = dialog.locator('[data-testid="recalled-memories-trigger"]')
    await recalled.waitFor({ timeout: 5000 })
    await recalled.click()
    const rows = '[data-testid="recalled-memory-row"]'
    await page
      .locator(rows)
      .first()
      .waitFor({ timeout: 5000 })
      .catch(() =>
        failures.push(`${viewport.name}: recalled rows never rendered`)
      )
    await page.waitForTimeout(300)
    const dir = process.env.SCREENSHOT_DIR
    if (dir) {
      await mkdir(dir, { recursive: true })
      await page.screenshot({ path: `${dir}/${viewport.name}-recalled.png` })
    }
    const recalledHits = await topmost(page, rows)
    if (recalledHits.length === 0)
      failures.push(`${viewport.name}: recalled inspected=0`)
    for (const hit of recalledHits) {
      inspected++
      if (!hit.topmost)
        failures.push(
          `${viewport.name}: recalled row "${hit.label}" covered by ${hit.covering}`
        )
    }
    console.log(viewport.name, "recalled", JSON.stringify(recalledHits))
    // Playwright's own hit-target check, without clicking yet.
    for (const [i, row] of (await page.locator(rows).all()).entries()) {
      await row
        .click({ trial: true, timeout: 3000 })
        .catch((error: Error) =>
          failures.push(
            `${viewport.name}: recalled row ${i} not clickable: ${error.message.split("\n")[0]}`
          )
        )
    }

    // 2. The reply's "More actions" menu, opened from inside the dialog.
    await page.keyboard.press("Escape").catch(() => {})
    await page.waitForTimeout(200)
    if (!(await dialog.isVisible())) {
      await trigger.click()
      await dialog.waitFor({ timeout: 5000 })
    }
    const more = dialog.getByRole("button", { name: "More actions" }).last()
    await more
      .click({ timeout: 5000 })
      .catch((error: Error) =>
        failures.push(
          `${viewport.name}: More actions not clickable: ${error.message.split("\n")[0]}`
        )
      )
    const items = '[data-slot="dropdown-menu-content"] [role="menuitem"]'
    await page
      .locator(items)
      .first()
      .waitFor({ timeout: 5000 })
      .catch(() => failures.push(`${viewport.name}: menu never rendered`))
    await page.waitForTimeout(300)
    if (dir) await page.screenshot({ path: `${dir}/${viewport.name}-menu.png` })
    const menuHits = await topmost(page, items)
    if (menuHits.length === 0)
      failures.push(`${viewport.name}: menu inspected=0`)
    for (const hit of menuHits) {
      inspected++
      if (!hit.topmost)
        failures.push(
          `${viewport.name}: menu item "${hit.label}" covered by ${hit.covering}`
        )
    }
    console.log(viewport.name, "menu", JSON.stringify(menuHits))

    // 3. Opening a recalled memory from inside the dialog shows its viewer.
    // Match the title by text, not role: a viewer opened under the dialog is
    // aria-hidden by its background lock, which a role query cannot see.
    const viewer = page
      .locator('[data-modal-root="true"] h2')
      .filter({ hasText: /^(Memory|Your Prompt)$/ })
    // Setup failures are recorded too, so the sweep reaches every viewport.
    try {
      await page.keyboard.press("Escape").catch(() => {})
      await page.waitForTimeout(200)
      if (!(await dialog.isVisible())) {
        await trigger.click()
        await dialog.waitFor({ timeout: 5000 })
      }
      if (!(await page.locator(rows).first().isVisible()))
        await dialog
          .locator('[data-testid="recalled-memories-trigger"]')
          .click({ timeout: 5000 })
      await page.locator(rows).first().click({ timeout: 5000 })
      await viewer.first().waitFor({ timeout: 8000 })
      await page.waitForTimeout(500)
      if (await dialog.isVisible())
        failures.push(
          `${viewport.name}: audit dialog still open over the viewer`
        )
      if (dir)
        await page.screenshot({ path: `${dir}/${viewport.name}-viewer.png` })
      const viewerHits = await topmost(
        page,
        '[role="dialog"][data-modal-root="true"] h2'
      )
      const title = viewerHits.find((hit) =>
        /^(Memory|Your Prompt)$/.test(hit.label)
      )
      inspected++
      if (!title)
        failures.push(`${viewport.name}: memory viewer title not found`)
      else if (!title.topmost)
        failures.push(
          `${viewport.name}: memory viewer covered by ${title.covering}`
        )
      console.log(viewport.name, "viewer", JSON.stringify(title ?? null))
    } catch (error) {
      failures.push(
        `${viewport.name}: opening a recalled memory failed: ${String(error).split("\n")[0]}`
      )
    }

    if (pageErrors.length)
      failures.push(`${viewport.name}: page errors ${pageErrors.join("; ")}`)
    await context.close()
  }
} finally {
  await browser.close()
}

console.log(`inspected=${inspected} failures=${failures.length}`)
if (inspected === 0) failures.push("coverage: inspected nothing")
if (failures.length) {
  console.error(`FAIL (${failures.length})\n${failures.join("\n")}`)
  process.exit(1)
}
console.log("PASS")
