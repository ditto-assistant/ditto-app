#!/usr/bin/env bun
/**
 * DITTO-2166: when saving the Terms fails, the welcome modal's footer shows
 * the error and a Try again button in the status line between the consent box
 * and the buttons. That line reserves one row; the error took three to five
 * (the full message wrapped, a gap, a 40px button), so the footer grew by
 * 64-130px the moment the error appeared, squeezed the body to its padding on
 * a small phone and moved the buttons there.
 *
 * This probe opens a brand-new simulator account (`?scenario=empty`), ticks
 * the box, makes the next Terms save fail (`__dittoSimulator.
 * failNextTermsAccept`), presses the primary button and measures the footer
 * before and after the error lands: how far the buttons and the box moved, how
 * much the footer grew, that Try again is on screen and painted, and that the
 * body above keeps some room. The footer may grow by one line (a short
 * message that wraps). A second failure (Try again failing too) adds the
 * connection advice, so there only the buttons and Try again are held still.
 * A cell whose body is already under 80px before the error has no room to
 * give, which is that screen's limit, not the error's: it is noted, not
 * failed. It sweeps phone widths from 320 to 430 px and a laptop, two locales
 * and a larger browser text size, and fails closed: a missing control, a
 * missing error or a cell that did not run is a failure.
 *
 *   SIMULATOR_URL=http://127.0.0.1:3001 bun scripts/tests/welcome-consent-error-probe.ts
 *
 * PROBE_EXPECT=fail inverts the exit code for the negative control on a build
 * without the fix: it must find the footer jumping. Exit 1 on any failure; the
 * table on stdout and the screenshots are the evidence.
 */
import { mkdir } from "node:fs/promises"
import { type Browser, chromium, type Locator, type Page } from "playwright"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001").replace(
  /\/$/,
  ""
)
const OUT = process.env.PROBE_ARTIFACTS ?? "artifacts/welcome-consent-error"
const EXPECT_FAIL = process.env.PROBE_EXPECT === "fail"
await mkdir(OUT, { recursive: true })

const VIEWPORTS = [
  { name: "320x568", width: 320, height: 568, mobile: true },
  { name: "360x640", width: 360, height: 640, mobile: true },
  { name: "390x844", width: 390, height: 844, mobile: true },
  { name: "430x932", width: 430, height: 932, mobile: true },
  { name: "1280x800", width: 1280, height: 800, mobile: false },
] as const
const LOCALES = {
  en: "Meet Ditto",
  de: "Ditto kennenlernen",
} as const
type Locale = keyof typeof LOCALES
type Variant = { locale: Locale; textScale: number }
const VARIANTS: Variant[] = [
  { locale: "en", textScale: 1 },
  { locale: "de", textScale: 1 },
  { locale: "en", textScale: 1.25 },
]

type Snapshot = {
  failures: string[]
  buttons: Record<string, number>
  checkbox: number
  footer: number
  body: number
}

const results: {
  cell: string
  ok: boolean
  growth: number
  buttonShift: number
  boxShift: number
  bodyBefore: number
  body: number
  repeatGrowth: number
  failures: string[]
  notes: string[]
}[] = []

type Simulator = {
  failNextTermsAccept?: (count?: number) => void
  termsAcceptFailuresLeft?: () => number
}

/** Arm one failing Terms save, press `trigger`, wait for the error to land. */
async function failTermsSave(page: Page, trigger: Locator) {
  const armed = await page.evaluate(() => {
    const sim = (window as unknown as { __dittoSimulator?: Simulator })
      .__dittoSimulator
    if (!sim?.failNextTermsAccept || !sim.termsAcceptFailuresLeft) return false
    sim.failNextTermsAccept(1)
    return true
  })
  if (!armed) throw new Error("missing-structure:failNextTermsAccept")
  await trigger.click()
  // The failure was spent (the save ran), the save is over and the error is
  // up: the same message twice must not read as "nothing happened".
  await page.waitForFunction(
    () => {
      const sim = (window as unknown as { __dittoSimulator: Simulator })
        .__dittoSimulator
      const status = document.querySelector("#welcome-consent-status")
      return (
        sim.termsAcceptFailuresLeft?.() === 0 &&
        !status?.querySelector('[role="status"]') &&
        !!status?.querySelector('[data-testid="welcome-consent-error"]')
      )
    },
    undefined,
    { timeout: 20_000 }
  )
  await page.waitForTimeout(400)
}

/** The largest distance any primary button moved between two snapshots. */
function shift(from: Snapshot, to: Snapshot) {
  let moved = 0
  for (const [id, top] of Object.entries(from.buttons)) {
    const distance = Math.abs((to.buttons[id] ?? Number.NaN) - top)
    moved = Math.max(moved, Number.isNaN(distance) ? 999 : distance)
  }
  return moved
}

/** Where the footer's controls are, with Try again checked when present. */
function snapshot(page: Page, withRetry: boolean): Promise<Snapshot> {
  return page.evaluate((withRetry) => {
    const failures: string[] = []
    const dialog = document.querySelector<HTMLElement>(
      '[data-testid="welcome-modal"]'
    )
    const footer = dialog?.querySelector<HTMLElement>(
      '[data-testid="welcome-modal-footer"]'
    )
    const body = dialog?.querySelector<HTMLElement>(".overflow-y-auto")
    const box = dialog?.querySelector<HTMLElement>("#welcome-consent")
    if (!dialog || !footer || !body || !box)
      return {
        failures: ["missing-structure:modal"],
        buttons: {},
        checkbox: 0,
        footer: 0,
        body: 0,
      }
    const buttons: Record<string, number> = {}
    for (const id of [
      "welcome-continue",
      "welcome-connect-apps",
      "welcome-start-chatting",
    ]) {
      const element = footer.querySelector(`[data-testid="${id}"]`)
      if (element) buttons[id] = element.getBoundingClientRect().top
    }
    if (Object.keys(buttons).length === 0)
      failures.push("missing-structure:buttons")
    if (withRetry) {
      const error = footer.querySelector<HTMLElement>(
        '[data-testid="welcome-consent-error"]'
      )
      const retry = error
        ? Array.from(error.querySelectorAll("button")).find((b) =>
            b.textContent?.trim()
          )
        : undefined
      if (!error || !retry) failures.push("missing-structure:retry")
      else {
        const rect = retry.getBoundingClientRect()
        const vh = window.innerHeight
        if (rect.width === 0 || rect.height === 0)
          failures.push("not-rendered:retry")
        else if (rect.top < 0 || rect.bottom > vh + 0.5)
          failures.push(`offscreen:retry (${Math.round(rect.top)})`)
        else {
          const hit = document.elementFromPoint(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2
          )
          if (!hit || !(hit === retry || retry.contains(hit)))
            failures.push("covered:retry")
        }
        // WCAG 2.5.8 asks 24px; the line is 20, so the button's own hit area
        // must reach past it.
        if (rect.height < 24)
          failures.push(`retry-target:${Math.round(rect.height)}px`)
      }
    }
    return {
      failures,
      buttons,
      checkbox: box.getBoundingClientRect().top,
      footer: footer.getBoundingClientRect().height,
      body: body.clientHeight,
    }
  }, withRetry)
}

async function runCell(
  browser: Browser,
  viewport: (typeof VIEWPORTS)[number],
  variant: Variant
) {
  const cell = `${viewport.name} ${variant.locale} text×${variant.textScale}`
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
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(800)
    await page.locator("#welcome-consent").check()
    const before = await snapshot(page, false)
    const primary = Object.keys(before.buttons).at(-1)
    if (!primary) throw new Error("missing-structure:buttons")
    const file = cell.replace(/[^a-z0-9.]+/gi, "-")
    const failures = [...before.failures]
    const notes: string[] = []
    // One extra line at this text size: a short message that wraps.
    const oneLine = 20 * variant.textScale + 0.5

    await failTermsSave(page, page.getByTestId(primary))
    const after = await snapshot(page, true)
    await page.screenshot({ path: `${OUT}/${file}.png` })
    failures.push(...after.failures)
    const growth = after.footer - before.footer
    const buttonShift = shift(before, after)
    const boxShift = Math.abs(after.checkbox - before.checkbox)
    if (growth > oneLine) failures.push(`footer-grew:${Math.round(growth)}px`)
    // The footer grows into the body; only a body already at its floor
    // (padding, nothing readable) pushes the dialog and its buttons instead.
    // That is the screen's limit before any error, so it is noted, not failed.
    if (before.body < 80) notes.push(`tight-before:${before.body}`)
    else {
      if (buttonShift > 0.5)
        failures.push(`buttons-moved:${Math.round(buttonShift)}px`)
      if (after.body < 80) failures.push(`body-too-short:${after.body}`)
    }

    // A retry that fails too says what to check, so the footer may grow
    // then; the buttons still must not move and Try again must stay.
    let repeatGrowth = 0
    try {
      await failTermsSave(
        page,
        page.getByTestId("welcome-consent-error").getByRole("button")
      )
      const repeat = await snapshot(page, true)
      await page.screenshot({ path: `${OUT}/${file}-repeat.png` })
      failures.push(...repeat.failures.map((f) => `repeat:${f}`))
      repeatGrowth = repeat.footer - before.footer
      const repeatShift = shift(before, repeat)
      if (after.body < 80) notes.push(`repeat-tight-before:${after.body}`)
      else if (repeatShift > 0.5)
        failures.push(`repeat:buttons-moved:${Math.round(repeatShift)}px`)
    } catch (error) {
      failures.push(`repeat:error:${(error as Error).message.split("\n")[0]}`)
    }
    results.push({
      cell,
      ok: failures.length === 0,
      growth: Math.round(growth),
      buttonShift: Math.round(buttonShift),
      boxShift: Math.round(boxShift),
      bodyBefore: before.body,
      body: after.body,
      repeatGrowth: Math.round(repeatGrowth),
      failures,
      notes,
    })
  } catch (error) {
    results.push({
      cell,
      ok: false,
      growth: 0,
      buttonShift: 0,
      boxShift: 0,
      bodyBefore: 0,
      body: 0,
      repeatGrowth: 0,
      notes: [],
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
    `${r.ok ? "PASS" : "FAIL"}  ${r.cell.padEnd(22)} footer+${r.growth}px buttons±${r.buttonShift}px box±${r.boxShift}px body=${r.bodyBefore}→${r.body}px repeat+${r.repeatGrowth}px ${r.failures.join("; ")}${r.notes.length ? ` [${r.notes.join(", ")}]` : ""}`
  )
const failed = results.filter((r) => !r.ok)
const errored = results.filter((r) =>
  r.failures
    .map((f) => f.replace(/^repeat:/, ""))
    .some(
      (f) =>
        f.startsWith("error:") ||
        f.startsWith("missing-structure") ||
        f.startsWith("not-rendered")
    )
)
console.log(
  `cells=${results.length}/${expected} passed=${results.length - failed.length} failed=${failed.length} errored=${errored.length}`
)
if (results.length !== expected) process.exit(1)
if (EXPECT_FAIL) {
  // Only a measured jump counts: an error or a missing control is not it.
  const jumped = failed.filter((r) =>
    r.failures.some(
      (f) =>
        f.startsWith("footer-grew") ||
        f.startsWith("buttons-moved") ||
        f.startsWith("body-too-short")
    )
  )
  console.log(
    `negative control: footer jumped in ${jumped.length}/${results.length} cells`
  )
  process.exit(errored.length === 0 && jumped.length > 0 ? 0 : 1)
}
process.exit(failed.length ? 1 : 0)
