#!/usr/bin/env bun
/**
 * Home stays inside the screen with long links in the Links module (DITTO-2557).
 *
 * SIMULATOR_URL=http://127.0.0.1:4173/ bun scripts/tests/simulator-home-links-layout.ts
 * HOME_LINKS_REPORT=.tmp/home-links-layout.json keeps the per-viewport geometry;
 * HOME_LINKS_SCREENSHOTS=.tmp/home-links saves one full-page PNG per viewport.
 *
 * Opens Home on `?scenario=long-links` (an unbroken Slack archive URL as a
 * title, a 95-character no-space PR title, a long ref, a long sender) and, at
 * every phone width from 320 to 430px plus tablet and desktop, requires that:
 *  - every scenario row rendered, and on phones at least two link titles and
 *    the document title really are longer than their rows (coverage: short
 *    fixtures would pass every other check vacuously);
 *  - neither the page nor Home's own scroller can scroll sideways;
 *  - no rendered element on Home ends past either edge of the viewport,
 *    after clipping by overflow-hidden ancestors (the greeting and app cards
 *    were cut off on the left);
 *  - long titles are truncated with an ellipsis inside their row, and each
 *    row's link keeps its href and new-tab target, its arrow, and (for "You
 *    might have missed") a 44px dismiss button inside the row;
 *  - a document with an unbroken title in Home's documents list (a grid of
 *    the same shape) truncates the same way and keeps its arrow on screen.
 * Before measuring, the probe proves it can fail: a 2,000px element injected
 * into the module on the first viewport must be reported, then is removed.
 * Every failure is named; zero measured viewports is itself a failure.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { chromium, type Page } from "playwright"
import { version } from "../../package.json"
import {
  LONG_HOME_DOCUMENT,
  LONG_HOME_LINK_IDS,
  longHomeLinks,
} from "../../src/simulator/scenarios/longHomeLinks"

const base = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173/").replace(
  /\/?$/,
  "/"
)
const target = `${base}?scenario=long-links&homeConcept=0`
const shots = process.env.HOME_LINKS_SCREENSHOTS
const reportPath =
  process.env.HOME_LINKS_REPORT ?? ".tmp/home-links-layout.json"

const viewports = [
  { id: "phone-320", width: 320, height: 568, touch: true },
  { id: "phone-375", width: 375, height: 812, touch: true },
  { id: "phone-390", width: 390, height: 844, touch: true },
  { id: "phone-414", width: 414, height: 896, touch: true },
  { id: "phone-430", width: 430, height: 932, touch: true },
  { id: "tablet-768", width: 768, height: 1024, touch: true },
  { id: "desktop-1280", width: 1280, height: 900, touch: false },
]

const linkId = (id: string) => `00000000-0000-4000-8000-${id.padStart(12, "0")}`
const expectedIds = LONG_HOME_LINK_IDS.map(linkId)
// The scenario's own URLs: each rendered row must still link to its URL.
const scenario = longHomeLinks((id, url) => ({ id: linkId(id), url }))
const fixture = new Map(
  [...scenario.recent, ...scenario.missed].map(
    (row) => [String(row.id), String(row.url)] as const
  )
)

type Geometry = Awaited<ReturnType<typeof measure>>

async function measure(page: Page, ids: string[]) {
  return page.evaluate(
    ({ ids, documentTitle }) => {
      const vw = document.documentElement.clientWidth
      const home = document.querySelector<HTMLElement>("[data-continue-home]")
      const scroller = document.querySelector<HTMLElement>(
        "[data-continue-home-scroll]"
      )
      const module = document.querySelector<HTMLElement>("[data-home-links]")
      const rendered = (el: Element) => {
        const r = el.getBoundingClientRect()
        const s = getComputedStyle(el)
        return (
          r.width > 0 &&
          r.height > 0 &&
          s.display !== "none" &&
          s.visibility !== "hidden"
        )
      }
      const label = (el: Element) => {
        const h = el as HTMLElement
        const data = Array.from(h.attributes)
          .filter((a) => a.name.startsWith("data-"))
          .map((a) => a.name)
          .join(",")
        const text = (h.textContent ?? "").trim().slice(0, 40)
        return `${h.tagName.toLowerCase()}${data ? `[${data}]` : ""}${text ? ` "${text}"` : ""}`
      }

      // Horizontal edges after clipping by any overflow-clipping ancestor.
      const visibleX = (el: Element) => {
        const r = el.getBoundingClientRect()
        let left = r.left
        let right = r.right
        for (
          let p = el.parentElement;
          p && p !== document.body;
          p = p.parentElement
        ) {
          if (p === scroller) break
          if (getComputedStyle(p).overflowX !== "visible") {
            const c = p.getBoundingClientRect()
            left = Math.max(left, c.left)
            right = Math.min(right, c.right)
          }
        }
        return { left, right }
      }

      const outside: string[] = []
      let inspected = 0
      if (home) {
        for (const el of home.querySelectorAll("*")) {
          if (!rendered(el)) continue
          const { left, right } = visibleX(el)
          if (right <= left) continue // fully clipped away
          inspected++
          if (left < -1 || right > vw + 1)
            outside.push(
              `${label(el)} left=${Math.round(left)} right=${Math.round(right)}`
            )
        }
      }

      const rows = ids.map((id) => {
        const li = module?.querySelector<HTMLElement>(
          `[data-home-link="${CSS.escape(id)}"]`
        )
        if (!li) return { id, present: false as const }
        const a = li.querySelector<HTMLAnchorElement>("a[href]")
        const title = a?.querySelector<HTMLElement>(".truncate")
        const arrow = a?.querySelector<SVGElement>(":scope > svg:last-child")
        const dismiss = li.querySelector<HTMLElement>("button")
        const box = (el: Element | null | undefined) => {
          if (!el || !rendered(el)) return null
          const r = el.getBoundingClientRect()
          return { left: r.left, right: r.right, width: r.width }
        }
        return {
          id,
          present: true as const,
          href: a?.getAttribute("href") ?? "",
          targetAttr: a?.getAttribute("target") ?? "",
          li: box(li),
          a: box(a),
          arrow: box(arrow),
          dismiss: box(dismiss),
          title: box(title),
          titleText: title?.textContent ?? "",
          titleOverflowing: title
            ? title.scrollWidth > title.clientWidth + 1
            : false,
          titleEllipsis: title ? getComputedStyle(title).textOverflow : "",
        }
      })

      // Home's documents list shares the Links grid's shape (DITTO-2557).
      const docButton = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[aria-labelledby="continue-desk-title"] button'
        )
      ).find((b) => b.textContent?.includes(documentTitle))
      const docTitle = docButton?.querySelector<HTMLElement>(".truncate")
      const docArrow = docButton?.querySelector<SVGElement>(
        ":scope > svg:last-child"
      )
      const edge = (el: Element | null | undefined) =>
        el && rendered(el) ? el.getBoundingClientRect().right : null
      const documentRow = docButton
        ? {
            present: true as const,
            right: edge(docButton),
            arrowRight: edge(docArrow),
            titleOverflowing: docTitle
              ? docTitle.scrollWidth > docTitle.clientWidth + 1
              : false,
            titleEllipsis: docTitle
              ? getComputedStyle(docTitle).textOverflow
              : "",
          }
        : { present: false as const }

      let scrollerLeftAfterPush = -1
      if (scroller) {
        scroller.scrollLeft = 10_000
        scrollerLeftAfterPush = scroller.scrollLeft
        scroller.scrollLeft = 0
      }

      return {
        vw,
        innerWidth: window.innerWidth,
        pageScrollWidth: document.documentElement.scrollWidth,
        homeRendered: !!home && rendered(home),
        moduleRendered: !!module && rendered(module),
        scroller: scroller
          ? {
              scrollWidth: scroller.scrollWidth,
              clientWidth: scroller.clientWidth,
              leftAfterPush: scrollerLeftAfterPush,
            }
          : null,
        inspected,
        outside,
        rows,
        documentRow,
      }
    },
    { ids, documentTitle: LONG_HOME_DOCUMENT.title }
  )
}

function check(g: Geometry, fixture: Map<string, string>): string[] {
  const errors: string[] = []
  // The phone widths are where the claim lives; a tablet or desktop column
  // may legitimately be wide enough for every title, so coverage (a title
  // that must truncate) is only demanded there.
  const phone = g.vw <= 430
  if (!g.homeRendered) errors.push("not-rendered:home")
  if (!g.moduleRendered) errors.push("not-rendered:links-module")
  if (!g.scroller) errors.push("missing-structure:home-scroller")
  if (g.inspected < 40) errors.push(`coverage:inspected=${g.inspected}`)

  if (g.pageScrollWidth > g.innerWidth + 1)
    errors.push(
      `page-overflow:scrollWidth=${g.pageScrollWidth} innerWidth=${g.innerWidth}`
    )
  if (g.scroller && g.scroller.scrollWidth > g.scroller.clientWidth + 1)
    errors.push(
      `home-overflow:scrollWidth=${g.scroller.scrollWidth} clientWidth=${g.scroller.clientWidth}`
    )
  if (g.scroller && g.scroller.leftAfterPush > 0)
    errors.push(`home-scrolls-sideways:scrollLeft=${g.scroller.leftAfterPush}`)
  if (g.outside.length)
    errors.push(
      `outside-viewport:${g.outside.length} e.g. ${g.outside.slice(0, 3).join(" ; ")}`
    )

  let overflowingTitles = 0
  for (const row of g.rows) {
    if (!row.present) {
      errors.push(`missing-row:${row.id}`)
      continue
    }
    if (!row.li || !row.a || !row.title || !row.arrow) {
      errors.push(`not-rendered:row-parts:${row.id}`)
      continue
    }
    if (row.href !== fixture.get(row.id))
      errors.push(`href-changed:${row.id}=${row.href}`)
    if (row.targetAttr !== "_blank") errors.push(`target:${row.id}`)
    if (row.title.right > row.li.right + 1)
      errors.push(`title-spills-row:${row.id}`)
    if (row.arrow.right > row.li.right + 1 || row.arrow.right > g.vw + 1)
      errors.push(`arrow-pushed-out:${row.id}`)
    if (row.titleOverflowing) {
      overflowingTitles++
      if (row.titleEllipsis !== "ellipsis")
        errors.push(`no-ellipsis:${row.id}=${row.titleEllipsis}`)
    }
  }
  // Missed rows carry the dismiss button; recent rows do not.
  for (const row of g.rows.slice(3)) {
    if (!row.present || !row.li) continue
    if (!row.dismiss) errors.push(`not-rendered:dismiss:${row.id}`)
    else {
      if (row.dismiss.width < 44)
        errors.push(`dismiss-target:${row.id}=${row.dismiss.width}`)
      if (row.dismiss.right > row.li.right + 1 || row.dismiss.right > g.vw + 1)
        errors.push(`dismiss-pushed-out:${row.id}`)
    }
  }
  const doc = g.documentRow
  if (!doc.present) errors.push("missing-row:long-document")
  else {
    if (doc.right === null || doc.arrowRight === null)
      errors.push("not-rendered:long-document")
    else if (doc.right > g.vw + 1 || doc.arrowRight > g.vw + 1)
      errors.push(
        `document-pushed-out:right=${doc.right} arrow=${doc.arrowRight}`
      )
    if (!doc.titleOverflowing) {
      if (phone) errors.push("coverage:document-title-fits")
    } else if (doc.titleEllipsis !== "ellipsis")
      errors.push(`no-ellipsis:long-document=${doc.titleEllipsis}`)
  }
  if (phone && overflowingTitles < 2)
    errors.push(`coverage:overflowing-titles=${overflowingTitles}`)
  return errors
}

const report: unknown[] = []
let failures = 0
let measured = 0
let harnessProven = false
const browser = await chromium.launch({ headless: true })
try {
  for (const [index, vp] of viewports.entries()) {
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
    let geometry: Geometry | null = null
    let landedAt = ""
    try {
      const response = await page.goto(target, {
        waitUntil: "domcontentloaded",
      })
      if (!response || !response.ok())
        throw new Error(`navigation failed: ${response?.status()}`)
      await page
        .locator(`[data-home-link="${expectedIds.at(-1)}"]`)
        .waitFor({ state: "attached", timeout: 45_000 })
      await page.waitForTimeout(400)

      if (index === 0) {
        // Prove the probe can report an overflow before trusting a pass.
        await page.evaluate(() => {
          const probe = document.createElement("div")
          probe.id = "layout-probe-wide"
          probe.style.cssText = "width:2000px;height:4px"
          document.querySelector("[data-home-links]")?.append(probe)
        })
        const poisoned = check(await measure(page, expectedIds), fixture)
        harnessProven =
          poisoned.some((e) => e.startsWith("outside-viewport:")) &&
          poisoned.some(
            (e) =>
              e.startsWith("home-overflow:") ||
              e.startsWith("home-scrolls-sideways:")
          )
        await page.evaluate(() =>
          document.getElementById("layout-probe-wide")?.remove()
        )
        if (!harnessProven)
          errors.push(`harness-cannot-fail:${poisoned.join(" | ")}`)
      }

      geometry = await measure(page, expectedIds)
      measured++
      errors.push(...check(geometry, fixture))

      if (shots) {
        mkdirSync(shots, { recursive: true })
        await page
          .locator("[data-home-links]")
          .scrollIntoViewIfNeeded()
          .catch(() => undefined)
        await page.screenshot({ path: join(shots, `${vp.id}.png`) })
      }
    } catch (error) {
      errors.push(`harness:${String(error).slice(0, 300)}`)
    } finally {
      landedAt = page.url()
      await context.close()
    }
    if (errors.length) failures++
    report.push({ viewport: vp.id, landedAt, errors, geometry })
    console.log(
      `${errors.length ? "FAIL" : "ok  "} ${vp.id} inspected=${geometry?.inspected ?? 0} ${errors.join(" | ")}`
    )
  }
} finally {
  await browser.close()
}

mkdirSync(dirname(reportPath), { recursive: true })
writeFileSync(
  reportPath,
  JSON.stringify({ target, measured, failures, harnessProven, report }, null, 2)
)
console.log(
  JSON.stringify({
    viewports: viewports.length,
    measured,
    failures,
    harnessProven,
  })
)
if (measured !== viewports.length || failures > 0 || !harnessProven)
  process.exit(1)
