import assert from "node:assert/strict"
import { readFileSync, writeFileSync } from "node:fs"
import { chromium } from "playwright"

const css = readFileSync(
  process.env.WORKBOOK_LAYOUT_CSS ??
    "src/components/v2/WorkbookWorkflowPreview.css",
  "utf8"
)
const rows: unknown[] = []
let failures = 0
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage()
  for (const width of [320, 390, 600, 601, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    for (const kind of ["none", "find", "filter", "error", "all"]) {
      const conditional = ["find", "filter", "error"]
        .filter((row) => kind === row || kind === "all")
        .map(
          (row) =>
            `<div class="workbook-${row}" style="height:44px;min-height:44px;flex:none">${row}</div>`
        )
        .join("")
      await page.setContent(
        `<style>*{box-sizing:border-box}body{margin:0}.workbook-preview{height:900px}.workbook-tabs{height:44px;flex:none}.workbook-status{height:48px;flex:none}.v2-preview-bar{height:56px;flex:none}${css}</style><section class="workbook-preview"><header class="v2-preview-bar">Back to Library</header><div class="workbook-tabs">Tabs</div><div class="workbook-toolbar">Tools</div>${conditional}<div class="workbook-formula">Formula</div><div class="workbook-body"><div class="workbook-scroll"><h1>Data</h1><table><tr><td>Visible data</td></tr></table></div><aside class="workbook-sidebar">Sheets</aside></div><footer class="workbook-status">Status</footer></section>`
      )
      const measured = await page.evaluate(() => {
        const rect = (selector: string) => {
          const node = document.querySelector(selector)
          if (!node) throw new Error(`Missing fixture ${selector}`)
          const r = node.getBoundingClientRect()
          return {
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
            bottom: r.bottom,
          }
        }
        return {
          body: rect(".workbook-body"),
          sidebar: rect(".workbook-sidebar"),
          heading: rect("h1"),
          conditional: Array.from(
            document.querySelectorAll(
              ".workbook-find,.workbook-filter,.workbook-error"
            ),
            (n) => ({ bottom: n.getBoundingClientRect().bottom })
          ),
        }
      })
      const errors: string[] = []
      for (const [name, r] of Object.entries({
        body: measured.body,
        sidebar: measured.sidebar,
        heading: measured.heading,
      }))
        if (r.width <= 0 || r.height <= 0) errors.push(`zero-${name}`)
      if (
        width <= 600 &&
        (Math.abs(measured.sidebar.y - measured.body.y) > 1 ||
          Math.abs(measured.sidebar.bottom - measured.body.bottom) > 1)
      )
        errors.push("sidebar-not-body-bound")
      if (
        measured.conditional.some((row) => row.bottom > measured.sidebar.y + 1)
      )
        errors.push("sidebar-overlaps-conditional-row")
      rows.push({ width, kind, measured, errors })
      if (errors.length) failures++
    }
    for (const state of ["loading", "error", "mounted"]) {
      await page.setContent(
        `<style>*{box-sizing:border-box}body{margin:0}.v2-preview-bar{height:56px}${css}</style><section class="v2-file-preview has-workbook"><header class="v2-preview-bar">Back to Library</header><div class="v2-preview-canvas">${state === "mounted" ? '<section class="workbook-preview"><header class="v2-preview-bar">Editor back</header></section>' : `<div>${state}</div>`}</div></section>`
      )
      const measured = await page.evaluate(() => {
        const node = document.querySelector(
          ".v2-file-preview > .v2-preview-bar"
        )!
        const r = node.getBoundingClientRect()
        return {
          display: getComputedStyle(node).display,
          width: r.width,
          height: r.height,
        }
      })
      const errors =
        state === "mounted"
          ? measured.display !== "none"
            ? ["duplicate-mounted-bar"]
            : []
          : measured.width <= 0 ||
              measured.height <= 0 ||
              measured.display === "none"
            ? ["missing-pending-error-back"]
            : []
      rows.push({ width, state, measured, errors })
      if (errors.length) failures++
    }
  }
} finally {
  await browser.close()
}
const report = { checked: rows.length, failures, rows }
writeFileSync(
  process.env.WORKBOOK_LAYOUT_REPORT ?? ".tmp/workbook-layout-report.json",
  JSON.stringify(report, null, 2)
)
console.log(JSON.stringify({ checked: rows.length, failures }))
assert.equal(rows.length, 40)
assert.equal(
  failures,
  0,
  `${failures} real-engine workbook layout cases failed`
)
