#!/usr/bin/env bun
/**
 * DITTO-2164: on the first-run "Meet Ditto" modal the Terms consent box sat at
 * the bottom of the scrolling body, below the fold at common sizes, and the
 * buttons wait for it. New users did not know to scroll.
 *
 * This probe opens a brand-new simulator account (`?scenario=empty`, which
 * still owes the Terms) and, WITHOUT scrolling anything, checks on first paint
 * that the consent box, its label and every primary button are fully inside
 * the viewport and actually painted (not clipped by the scrolling body or
 * covered). It sweeps four viewports, several locales, browser text sizes and
 * a doubled label (a translation twice as long as English), and fails closed:
 * a missing modal, a missing box, a locale that did not apply or a cell that
 * did not run are failures, never skips.
 *
 *   SIMULATOR_URL=http://127.0.0.1:3001 bun scripts/tests/welcome-consent-fold-probe.ts
 *
 * PROBE_EXPECT=fail inverts the exit code for the negative control on a build
 * without the fix: it must find the box off-screen. Exit 1 on any failure;
 * the table on stdout and the screenshots are the evidence.
 */
import { mkdir } from "node:fs/promises"
import { type Browser, chromium } from "playwright"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001").replace(
  /\/$/,
  ""
)
const OUT = process.env.PROBE_ARTIFACTS ?? "artifacts/welcome-consent-fold"
const EXPECT_FAIL = process.env.PROBE_EXPECT === "fail"
await mkdir(OUT, { recursive: true })

const VIEWPORTS = [
  { name: "360x640", width: 360, height: 640, mobile: true },
  { name: "390x844", width: 390, height: 844, mobile: true },
  { name: "768x1024", width: 768, height: 1024, mobile: true },
  { name: "1280x800", width: 1280, height: 800, mobile: false },
] as const
// The title in each locale: proof the locale actually applied.
const LOCALES = {
  en: "Meet Ditto",
  de: "Ditto kennenlernen",
  fr: "Découvrez Ditto",
} as const
type Locale = keyof typeof LOCALES
type Variant = { locale: Locale; textScale: number; longLabel: boolean }
const VARIANTS: Variant[] = [
  { locale: "en", textScale: 1, longLabel: false },
  { locale: "de", textScale: 1, longLabel: false },
  { locale: "fr", textScale: 1, longLabel: false },
  { locale: "de", textScale: 1, longLabel: true },
  { locale: "en", textScale: 1.25, longLabel: false },
  { locale: "de", textScale: 1.25, longLabel: true },
]

type Measure = {
  ok: boolean
  failures: string[]
  checked: number
  footerHeight: number
  bodyScrollTop: number
}

const results: {
  cell: string
  ok: boolean
  checked: number
  footer: number
  failures: string[]
}[] = []

async function runCell(
  browser: Browser,
  viewport: (typeof VIEWPORTS)[number],
  variant: Variant
) {
  const cell = `${viewport.name} ${variant.locale} text×${variant.textScale}${variant.longLabel ? " long-label" : ""}`
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    isMobile: viewport.mobile,
    hasTouch: viewport.mobile,
    deviceScaleFactor: 1,
  })
  await context.addInitScript((locale) => {
    try {
      localStorage.setItem("ditto:locale", locale)
    } catch {}
  }, variant.locale)
  const page = await context.newPage()
  try {
    await page.goto(`${BASE}/?scenario=empty`, {
      waitUntil: "domcontentloaded",
    })
    const modal = page.getByTestId("welcome-modal")
    await modal.waitFor({ state: "visible", timeout: 30_000 })
    await page
      .getByRole("heading", { name: LOCALES[variant.locale] })
      .waitFor({ timeout: 15_000 })
    if (variant.textScale !== 1)
      await page.addStyleTag({
        content: `html { font-size: ${variant.textScale * 100}% !important; }`,
      })
    if (variant.longLabel) {
      // A selector that stopped matching must fail the cell, not measure the
      // unmodified page and call it the long-label case.
      const doubled = await page.evaluate(() => {
        const span = document.querySelector(
          'label[for="welcome-consent"] > span'
        )
        if (!span) return false
        span.textContent = `${span.textContent} ${span.textContent}`
        return true
      })
      if (!doubled) throw new Error("missing-structure:long-label span")
    }
    // Let the open animation and fonts settle; nothing here scrolls.
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(800)
    const measure: Measure = await page.evaluate(() => {
      const failures: string[] = []
      let checked = 0
      const dialog = document.querySelector<HTMLElement>(
        '[data-testid="welcome-modal"]'
      )
      if (!dialog)
        return {
          ok: false,
          failures: ["no-modal"],
          checked,
          footerHeight: 0,
          bodyScrollTop: 0,
        }
      const vw = window.innerWidth
      const vh = window.innerHeight
      const body = dialog.querySelector<HTMLElement>(".overflow-y-auto")
      const required: [string, Element | null][] = [
        ["checkbox", dialog.querySelector("#welcome-consent")],
        ["consent-label", dialog.querySelector('label[for="welcome-consent"]')],
      ]
      const continueButton = dialog.querySelector(
        '[data-testid="welcome-continue"]'
      )
      if (continueButton) required.push(["continue", continueButton])
      else
        required.push(
          [
            "connect-apps",
            dialog.querySelector('[data-testid="welcome-connect-apps"]'),
          ],
          [
            "start-chatting",
            dialog.querySelector('[data-testid="welcome-start-chatting"]'),
          ]
        )
      for (const [name, element] of required) {
        if (!element) {
          failures.push(`missing-structure:${name}`)
          continue
        }
        const rect = element.getBoundingClientRect()
        const style = getComputedStyle(element)
        if (
          rect.width === 0 ||
          rect.height === 0 ||
          style.display === "none" ||
          style.visibility === "hidden"
        ) {
          failures.push(`not-rendered:${name}`)
          continue
        }
        checked++
        if (
          rect.top < 0 ||
          rect.left < 0 ||
          rect.bottom > vh + 0.5 ||
          rect.right > vw + 0.5
        )
          failures.push(
            `offscreen:${name} (${Math.round(rect.top)}..${Math.round(rect.bottom)} of ${vh})`
          )
        // Inside the viewport is not enough: the scrolling body clips. Ask
        // what is painted at the centre and at both vertical edges.
        const x = rect.left + rect.width / 2
        for (const y of [
          rect.top + 1,
          rect.top + rect.height / 2,
          rect.bottom - 1,
        ]) {
          if (y < 0 || y >= vh) continue
          const hit = document.elementFromPoint(x, y)
          const label = element.closest("label")
          if (
            !hit ||
            !(element === hit || element.contains(hit) || label?.contains(hit))
          ) {
            failures.push(`covered:${name}@${Math.round(y)}`)
            break
          }
        }
      }
      const footer =
        dialog.querySelector<HTMLElement>(
          '[data-testid="welcome-modal-footer"]'
        ) ?? dialog.querySelector<HTMLElement>("[class*='border-t']")
      let footerHeight = 0
      if (footer) {
        const fr = footer.getBoundingClientRect()
        footerHeight = Math.round(fr.height)
        if (footer.scrollWidth > footer.clientWidth + 1)
          failures.push(
            `overflow-x:footer ${footer.scrollWidth}>${footer.clientWidth}`
          )
        for (const child of Array.from(footer.querySelectorAll("*"))) {
          const r = child.getBoundingClientRect()
          if (r.width === 0) continue
          if (r.right > fr.right + 1 || r.left < fr.left - 1) {
            failures.push(
              `overflow:footer child ${child.tagName.toLowerCase()}`
            )
            break
          }
        }
        if (fr.bottom > vh + 0.5) failures.push("offscreen:footer")
      }
      const dr = dialog.getBoundingClientRect()
      if (dr.top < 0 || dr.bottom > vh + 0.5) failures.push("offscreen:dialog")
      // Some of the body must stay readable above the footer.
      if (body && body.clientHeight < 80)
        failures.push(`body-too-short:${body.clientHeight}`)
      return {
        ok: failures.length === 0,
        failures,
        checked,
        footerHeight,
        bodyScrollTop: body?.scrollTop ?? -1,
      }
    })
    // -1 is "no scrolling body found", a structural failure: reported as a
    // scroll position it slipped past the negative control's error check.
    if (measure.bodyScrollTop === -1)
      measure.failures.push("missing-structure:body")
    else if (measure.bodyScrollTop !== 0)
      measure.failures.push(`body-scrolled:${measure.bodyScrollTop}`)
    if (measure.checked < 3)
      measure.failures.push(`coverage:${measure.checked}`)
    const file = cell.replace(/[^a-z0-9.]+/gi, "-")
    await page.screenshot({ path: `${OUT}/${file}.png` })
    results.push({
      cell,
      ok: measure.failures.length === 0,
      checked: measure.checked,
      footer: measure.footerHeight,
      failures: measure.failures,
    })
  } catch (error) {
    results.push({
      cell,
      ok: false,
      checked: 0,
      footer: 0,
      failures: [`error:${(error as Error).message.split("\n")[0]}`],
    })
  } finally {
    await context.close()
  }
}

const browser = await chromium.launch({ headless: true })
try {
  for (const viewport of VIEWPORTS)
    for (const variant of VARIANTS) await runCell(browser, viewport, variant)
} finally {
  await browser.close()
}

const expected = VIEWPORTS.length * VARIANTS.length
for (const r of results)
  console.log(
    `${r.ok ? "PASS" : "FAIL"}  ${r.cell.padEnd(36)} checked=${r.checked} footer=${r.footer}px ${r.failures.join("; ")}`
  )
const failed = results.filter((r) => !r.ok)
const errored = results.filter((r) =>
  r.failures.some(
    (f) =>
      f.startsWith("error:") ||
      f.startsWith("missing-structure") ||
      f === "no-modal"
  )
)
console.log(
  `cells=${results.length}/${expected} passed=${results.length - failed.length} failed=${failed.length} errored=${errored.length}`
)
if (results.length !== expected) process.exit(1)
if (EXPECT_FAIL) {
  // The negative control only counts when the page itself was measured: an
  // error or a missing modal is not "the box is off-screen".
  const offscreen = failed.filter((r) =>
    r.failures.some(
      (f) =>
        f.startsWith("offscreen:checkbox") || f.startsWith("covered:checkbox")
    )
  )
  console.log(
    `negative control: checkbox off-screen in ${offscreen.length}/${results.length} cells`
  )
  process.exit(errored.length === 0 && offscreen.length > 0 ? 0 : 1)
}
process.exit(failed.length ? 1 : 0)
