#!/usr/bin/env bun
/** Real CSS layout guard for canvas and compatibility-fallback document outlines.
 * Fixtures mirror the rendered grid-item wrappers, including display: contents.
 * Run with Node through run-browser-test.ts; --emit writes a CUA fixture only.
 */
import { strict as assert } from "node:assert"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"

const workspaceCSS = readFileSync(
  process.env.OUTLINE_WORKSPACE_CSS ??
    "src/components/v2/V2DocumentWorkspace.css",
  "utf8"
)
const baseCSS = readFileSync("src/components/v2/v2.css", "utf8")
const editorCSS = readFileSync(
  "src/components/artifacts/DocumentEditor.css",
  "utf8"
)
const toolbarCSS = readFileSync(
  "src/components/artifacts/DocumentEditorToolbar.css",
  "utf8"
)
const widths = [1440, 1188, 1187, 1048, 1047, 768, 390, 320]
type Variant = {
  width: number
  canvas: boolean
  editing: boolean
  open: boolean
  workspaceLast: boolean
}
function fixture(v: Variant) {
  const paneWidth = v.width - (v.width >= 1024 ? 288 : 0)
  const narrow = paneWidth < 900
  const heading = "Google Drive Access Rollout Memo"
  const notes = Array.from(
    { length: 36 },
    (_, i) =>
      `<h2>Partner Note ${i + 1}</h2><p>Keep workspace access opt-in, explainable, and tied to the customer workflow. Preserve the visible document while reviewing its outline.</p>`
  ).join("")
  const page = `<div class="artifact-markdown-preview ${v.canvas ? "v2-doc-page" : ""}" role="textbox" aria-label="Document content" contenteditable="${v.canvas && v.editing}"><h1>${heading}</h1>${notes}</div>`
  const toolbar = v.editing
    ? '<div class="v2-doc-toolbar-shell" data-narrow="false"><div class="v2-doc-toolbar v2-doc-toolbar-adaptive" role="toolbar">Document formatting</div><div class="v2-doc-toolbar-scrollbar"></div></div>'
    : '<div class="v2-doc-toolbar v2-doc-reading-toolbar" role="toolbar">Document tools</div>'
  const content = v.canvas
    ? `${toolbar}<div class="v2-document-content-scroll v2-doc-canvas">${page}</div>`
    : `<p class="v2-doc-compatibility" role="status">This document includes formatting that needs source editing.</p><div class="v2-document-editor" style="display:flex;flex-direction:column;height:100%;min-height:0;overflow:auto"><div class="v2-document-content-scroll">${page}</div><footer class="v2-document-status">Document words</footer></div>`
  const outline = v.open
    ? `<aside class="v2-document-outline" aria-label="Outline"><div class="v2-document-outline-heading">Outline</div><nav aria-label="Document outline"><ol><li><button>${heading}</button></li>${Array.from({ length: 36 }, (_, i) => `<li><button>Partner Note ${i + 1}</button></li>`).join("")}</ol></nav></aside>`
    : ""
  const id = JSON.stringify(v)
  const css = v.workspaceLast
    ? baseCSS + editorCSS + toolbarCSS + workspaceCSS
    : baseCSS + workspaceCSS + editorCSS + toolbarCSS
  return `<!doctype html><html><head><title>Outline layout fixture</title><style>${css}</style><style>html,body{margin:0;height:100%;font-family:Arial,sans-serif}.fixture-shell{position:absolute;left:${v.width >= 1024 ? 288 : 0}px;right:0;top:112px;bottom:0;--v2-surface:#fff;--v2-ink:#202124;--v2-canvas:#eee;--v2-raised:#eee;--v2-line:#ccc;--v2-muted:#555}.v2-preview-canvas{height:100%}</style></head><body><main data-outline-fixture='${id}' class="fixture-shell v2-file-preview is-document"><div class="v2-preview-canvas"><div class="v2-document-workspace ${v.open ? "is-outline-open" : "is-outline-collapsed"} ${narrow ? "is-outline-narrow" : ""}">${outline}<div class="v2-document-workspace-content"><div class="v2-preview-wysiwyg"><div class="v2-document-editor v2-doc-editor">${content}</div></div></div></div></div></main></body></html>`
}

// Read actual rectangles; zero/missing elements are failures, never empty passes.
function measure() {
  const root = document.querySelector<HTMLElement>("[data-outline-fixture]")
  const workspace = document.querySelector<HTMLElement>(
    ".v2-document-workspace"
  )
  const documentContent = document.querySelector<HTMLElement>(
    '[aria-label="Document content"]'
  )
  const heading = documentContent?.querySelector<HTMLElement>("h1")
  const scroll = documentContent?.closest<HTMLElement>(
    ".v2-document-content-scroll"
  )
  const outline = document.querySelector<HTMLElement>('[aria-label="Outline"]')
  const toolbar = document.querySelector<HTMLElement>('[role="toolbar"]')
  const rect = (e?: HTMLElement | null) =>
    e
      ? (e.getBoundingClientRect().toJSON() as {
          x: number
          y: number
          width: number
          height: number
          right: number
          bottom: number
        })
      : null
  return {
    id: root?.dataset.outlineFixture,
    workspace: rect(workspace),
    content: rect(documentContent),
    heading: rect(heading),
    headingText: heading?.textContent,
    headingCount: documentContent?.querySelectorAll("h1,h2").length,
    scroll: rect(scroll),
    outline: rect(outline),
    toolbar: rect(toolbar),
    outlinePosition: outline && getComputedStyle(outline).position,
    contentDisplay:
      document.querySelector(".v2-document-workspace-content") &&
      getComputedStyle(
        document.querySelector(".v2-document-workspace-content")!
      ).display,
  }
}
type Measurement = ReturnType<typeof measure>
function failuresFor(v: Variant, r: Measurement): string[] {
  const failures: string[] = []
  if (r.id !== JSON.stringify(v)) failures.push("identity-mismatch")
  if (
    r.headingText !== "Google Drive Access Rollout Memo" ||
    r.headingCount !== 37
  )
    failures.push("fixture-coverage")
  for (const key of ["workspace", "content", "heading", "scroll"] as const) {
    const box = r[key]
    if (!box) failures.push(`missing-${key}`)
    else if (box.width <= 0 || box.height <= 0)
      failures.push(`not-rendered-${key}`)
  }
  if (v.open && (!r.outline || r.outline.width <= 0 || r.outline.height <= 0))
    failures.push("missing-outline")
  if (
    r.scroll &&
    (r.scroll.y >= 900 || r.scroll.height < 100 || r.scroll.bottom > 901)
  )
    failures.push("scroll-below-or-outside-pane")
  if (
    r.heading &&
    r.scroll &&
    (r.heading.y >= 900 ||
      r.heading.y < r.scroll.y - 1 ||
      r.heading.right > r.scroll.right + 1)
  )
    failures.push("heading-outside-visible-scroll")
  if (v.canvas && (r.contentDisplay !== "contents" || !r.toolbar))
    failures.push("missing-canvas-structure")
  if (r.toolbar && r.scroll && r.scroll.y < r.toolbar.bottom - 1)
    failures.push("canvas-overlaps-toolbar")
  const paneWidth = v.width - (v.width >= 1024 ? 288 : 0)
  const overlay = v.width < 768 || paneWidth < 760
  if (v.open && r.outline && r.scroll) {
    if (r.outline.y >= 900 || r.outline.bottom > 901)
      failures.push("outline-below-or-outside-pane")
    if (!overlay && r.scroll.right > r.outline.x + 1)
      failures.push("content-overlaps-outline-column")
    if (overlay && r.outlinePosition !== "absolute")
      failures.push("missing-narrow-overlay")
  }
  return failures
}

if (process.argv.includes("--emit")) {
  const width = Number(process.env.OUTLINE_FIXTURE_WIDTH ?? 1440)
  const v = {
    width,
    canvas: process.env.OUTLINE_FIXTURE_CANVAS !== "false",
    editing: process.env.OUTLINE_FIXTURE_EDITING !== "false",
    open: true,
    workspaceLast: true,
  }
  mkdirSync(".tmp", { recursive: true })
  writeFileSync(".tmp/outline-layout.html", fixture(v))
  console.log("Fixture emitted", JSON.stringify(v))
} else {
  const { chromium } = await import("playwright")
  const browser = await chromium.launch({ headless: true })
  const rows: {
    variant: Variant
    measurement: Measurement
    failures: string[]
  }[] = []
  try {
    const page = await browser.newPage()
    // Prove the oracle rejects empty, renamed and zero-size structure.
    const sample = {
      width: 1440,
      canvas: true,
      editing: true,
      open: true,
      workspaceLast: true,
    }
    await page.setViewportSize({ width: sample.width, height: 900 })
    await page.setContent("<main>Missing fixture</main>")
    assert(
      failuresFor(sample, await page.evaluate(measure)).includes(
        "missing-heading"
      )
    )
    await page.setContent(
      fixture(sample).replace(
        'aria-label="Document content"',
        'aria-label="Renamed content"'
      )
    )
    assert(
      failuresFor(sample, await page.evaluate(measure)).includes(
        "missing-content"
      )
    )
    await page.setContent(
      fixture(sample).replace(
        "</head>",
        '<style>[aria-label="Document content"]{display:none!important}</style></head>'
      )
    )
    assert(
      failuresFor(sample, await page.evaluate(measure)).includes(
        "not-rendered-content"
      )
    )
    for (const width of widths)
      for (const canvas of [true, false])
        for (const editing of [true, false])
          for (const open of [true, false])
            for (const workspaceLast of [true, false]) {
              const variant = { width, canvas, editing, open, workspaceLast }
              await page.setViewportSize({ width, height: 900 })
              await page.setContent(fixture(variant))
              const measurement = await page.evaluate(measure)
              rows.push({
                variant,
                measurement,
                failures: failuresFor(variant, measurement),
              })
            }
  } finally {
    await browser.close()
  }
  const failed = rows.filter((r) => r.failures.length)
  const report = {
    checked: rows.length,
    canvas: rows.filter((r) => r.variant.canvas).length,
    fallback: rows.filter((r) => !r.variant.canvas).length,
    editing: rows.filter((r) => r.variant.editing).length,
    reading: rows.filter((r) => !r.variant.editing).length,
    selftestFailuresDetected: 3,
    failures: failed.length,
    rows,
  }
  mkdirSync(".tmp", { recursive: true })
  writeFileSync(
    resolve(
      process.env.OUTLINE_LAYOUT_REPORT ?? ".tmp/outline-layout-report.json"
    ),
    JSON.stringify(report, null, 2)
  )
  console.log(JSON.stringify({ ...report, rows: failed }, null, 2))
  assert.equal(rows.length, 128, "all required branches must be measured")
  assert.equal(failed.length, 0, "document Outline geometry failed")
}
