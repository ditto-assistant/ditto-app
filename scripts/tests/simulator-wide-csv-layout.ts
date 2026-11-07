#!/usr/bin/env bun
/**
 * Wide-CSV horizontal scrolling in the Files preview (ditto-app#2104).
 *
 * SIMULATOR_URL=http://127.0.0.1:4173/ bun scripts/tests/simulator-wide-csv-layout.ts
 * WIDE_CSV_REPORT=.tmp/wide-csv-layout.json keeps the per-viewport geometry.
 *
 * Opens the `?scenario=wide-csv` cue sheet (12 columns, long cells) in the
 * real app shell and, at phone, tablet and desktop widths, requires that:
 *  - the sheet actually overflows its scroller (coverage: a narrow fixture
 *    would pass every other check vacuously);
 *  - the page itself does not scroll sideways and the preview stays inside the
 *    viewport (the "without breaking page layout" half of the claim);
 *  - a real input gesture moves the sheet sideways: a horizontal wheel on
 *    desktop, a one-finger touch drag on touch viewports (after proving the
 *    drag pans a plain box and is blocked by `touch-action: pan-y`);
 *  - the last column can be brought fully into view.
 * Every failure is named; zero measured viewports is itself a failure.
 */
import { writeFileSync } from "node:fs"
import {
  type BrowserContext,
  type CDPSession,
  chromium,
  type Page,
} from "playwright"
import { version } from "../../package.json"

const base = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173/").replace(
  /\/?$/,
  "/"
)
const target = `${base}files?scenario=wide-csv&artifact=sim-wide-csv&owner=main`

const viewports = [
  { id: "phone-320", width: 320, height: 568, touch: true },
  { id: "phone-390", width: 390, height: 844, touch: true },
  { id: "tablet-768", width: 768, height: 1024, touch: true },
  { id: "desktop-1024", width: 1024, height: 768, touch: false },
  { id: "desktop-1440", width: 1440, height: 900, touch: false },
]

type Geometry = Awaited<ReturnType<typeof measure>>

// A one-finger drag through the compositor. CDP's synthesizeScrollGesture
// scrolls nothing in headless Chromium, so it would fail every viewport for a
// reason unrelated to the CSS; raw touch events do pan, and honour touch-action.
async function touchDrag(
  cdp: CDPSession,
  x: number,
  y: number,
  dx: number,
  dy: number
) {
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y }],
  })
  const steps = 12
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: x + (dx * i) / steps, y: y + (dy * i) / steps }],
    })
    await new Promise((resolve) => setTimeout(resolve, 16))
  }
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  })
}

// The harness must be able to report a failure: a plain overflow box has to
// pan, and the same box with `touch-action: pan-y` (the #2103 bug) must not.
async function verifyTouchHarness(context: BrowserContext) {
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  const result: Record<string, number> = {}
  for (const [name, style] of [
    ["plain", ""],
    ["pan-y", "touch-action:pan-y;"],
  ]) {
    await page.setContent(
      `<meta name="viewport" content="width=device-width"><div id="s" style="${style}width:300px;height:300px;overflow:auto"><div style="width:1500px;height:600px"></div></div>`
    )
    await touchDrag(cdp, 200, 150, -150, 0)
    await page.waitForTimeout(250)
    result[name] = await page.evaluate(
      () => document.getElementById("s")!.scrollLeft
    )
  }
  await page.close()
  if (!(result.plain > 40) || result["pan-y"] !== 0)
    throw new Error(
      `touch harness cannot discriminate: ${JSON.stringify(result)}`
    )
  return result
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>(".csv-preview")
    const preview = document.querySelector<HTMLElement>(".file-preview")
    const rows = scroller?.querySelectorAll("tr") ?? []
    const firstRow = rows[1]
    const cells = firstRow ? Array.from(firstRow.querySelectorAll("td")) : []
    const last = cells.at(-1) as HTMLElement | undefined
    const box = (node: Element | null | undefined) => {
      if (!node) return null
      const r = node.getBoundingClientRect()
      const style = getComputedStyle(node)
      return {
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
        hidden: style.display === "none" || style.visibility === "hidden",
      }
    }
    return {
      rows: rows.length,
      columns: cells.length,
      lastText: last?.textContent?.slice(0, 16) ?? "",
      innerWidth: window.innerWidth,
      pageScrollWidth: document.documentElement.scrollWidth,
      pageScrollX: window.scrollX,
      scroller: box(scroller),
      preview: box(preview),
      last: box(last),
      scrollLeft: scroller?.scrollLeft ?? -1,
      scrollWidth: scroller?.scrollWidth ?? -1,
      clientWidth: scroller?.clientWidth ?? -1,
      overflowX: scroller ? getComputedStyle(scroller).overflowX : "",
      touchAction: scroller ? getComputedStyle(scroller).touchAction : "",
    }
  })
}

const report: unknown[] = []
let failures = 0
let measured = 0
const harness: Record<string, Record<string, number>> = {}
const browser = await chromium.launch({ headless: true })
try {
  for (const vp of viewports) {
    const errors: string[] = []
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      hasTouch: vp.touch,
      isMobile: vp.touch && vp.width < 768,
    })
    const page = await context.newPage()
    await page.addInitScript(
      (v) =>
        localStorage.setItem(
          "whats-new-dismissed-versions",
          JSON.stringify([v])
        ),
      version
    )
    let before: Geometry | null = null
    let afterGesture: Geometry | null = null
    let atEnd: Geometry | null = null
    let landedAt = ""
    try {
      // Inside the try: a harness that cannot discriminate is this
      // viewport's named failure, and the report is still written.
      if (vp.touch) harness[vp.id] = await verifyTouchHarness(context)
      const response = await page.goto(target, {
        waitUntil: "domcontentloaded",
      })
      if (!response || !response.ok())
        throw new Error(`navigation failed: ${response?.status()}`)
      await page
        .locator(".csv-preview td", { hasText: "LAST-COLUMN 1:" })
        .first()
        .waitFor({ state: "attached", timeout: 45_000 })
      await page.waitForTimeout(300)
      before = await measure(page)
      measured++

      // Identity and coverage first: an absent or narrow sheet proves nothing.
      if (!before.scroller || before.scroller.hidden || !before.scroller.width)
        errors.push("not-rendered:scroller")
      if (!before.preview || before.preview.hidden)
        errors.push("not-rendered:preview")
      if (before.columns !== 12)
        errors.push(`coverage:columns=${before.columns}`)
      if (before.rows < 25) errors.push(`coverage:rows=${before.rows}`)
      if (!before.lastText.startsWith("LAST-COLUMN 1"))
        errors.push(`identity:last-cell=${before.lastText}`)
      if (before.scrollWidth <= before.clientWidth + 200)
        errors.push(
          `coverage:not-overflowing scrollWidth=${before.scrollWidth} clientWidth=${before.clientWidth}`
        )

      // Page layout must hold: the sheet scrolls, the page does not.
      if (before.pageScrollWidth > before.innerWidth + 1)
        errors.push(
          `page-overflow:documentScrollWidth=${before.pageScrollWidth} innerWidth=${before.innerWidth}`
        )
      if (before.preview && before.preview.right > before.innerWidth + 1)
        errors.push(`preview-overflow:right=${before.preview.right}`)
      if (before.scroller && before.scroller.right > before.innerWidth + 1)
        errors.push(`scroller-overflow:right=${before.scroller.right}`)
      if (
        before.last &&
        before.scroller &&
        before.last.right <= before.scroller.right
      )
        errors.push("coverage:last-column-already-visible")

      // A real gesture, not a scrollLeft assignment.
      const s = before.scroller
      if (s && s.width > 0) {
        const visibleRight = Math.min(s.right, before.innerWidth)
        const visibleLeft = Math.max(s.left, 0)
        const x = visibleLeft + (visibleRight - visibleLeft) * 0.7
        const y = Math.max(s.top, 0) + 120
        if (vp.touch) {
          const cdp = await context.newCDPSession(page)
          await touchDrag(
            cdp,
            Math.round(x),
            Math.round(y),
            -Math.round((visibleRight - visibleLeft) * 0.5),
            0
          )
        } else {
          await page.mouse.move(x, y)
          await page.mouse.wheel(400, 0)
        }
        await page.waitForTimeout(400)
        afterGesture = await measure(page)
        if (afterGesture.scrollLeft < 40)
          errors.push(
            `gesture-did-not-scroll:${vp.touch ? "touch" : "wheel"} scrollLeft=${afterGesture.scrollLeft} pageScrollX=${afterGesture.pageScrollX}`
          )
        if (afterGesture.pageScrollX !== 0)
          errors.push(`gesture-moved-page:scrollX=${afterGesture.pageScrollX}`)
      }

      // The last column must be reachable in full, inside the viewport.
      await page.evaluate(() => {
        const node = document.querySelector<HTMLElement>(".csv-preview")
        if (node) node.scrollLeft = node.scrollWidth
      })
      await page.waitForTimeout(150)
      atEnd = await measure(page)
      if (!atEnd.last || !atEnd.scroller)
        errors.push("missing-structure:last-cell")
      else if (
        atEnd.last.right > atEnd.scroller.right + 1 ||
        atEnd.last.right > atEnd.innerWidth + 1
      )
        errors.push(
          `last-column-unreachable:cellRight=${atEnd.last.right} scrollerRight=${atEnd.scroller.right} innerWidth=${atEnd.innerWidth}`
        )
    } catch (error) {
      errors.push(`harness:${String(error).slice(0, 300)}`)
    } finally {
      landedAt = page.url()
      await context.close()
    }
    if (errors.length) failures++
    report.push({
      viewport: vp.id,
      landedAt,
      errors,
      before,
      afterGesture,
      atEnd,
    })
    console.log(
      `${errors.length ? "FAIL" : "ok  "} ${vp.id} ${errors.join(" | ")}`
    )
  }
} finally {
  await browser.close()
}

writeFileSync(
  process.env.WIDE_CSV_REPORT ?? ".tmp/wide-csv-layout.json",
  JSON.stringify({ target, measured, failures, harness, report }, null, 2)
)
console.log(JSON.stringify({ viewports: viewports.length, measured, failures }))
if (measured !== viewports.length || failures > 0) process.exit(1)
