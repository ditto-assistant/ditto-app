#!/usr/bin/env bun
/**
 * Tapping a text field on a touch screen draws no focus box (DITTO-2861).
 *
 * SIMULATOR_URL=http://127.0.0.1:4173/ bun scripts/tests/simulator-touch-focus.ts
 * TOUCH_FOCUS_SCREENSHOTS=.tmp/touch-focus saves one PNG per case.
 *
 * Text fields match :focus-visible even when tapped, so the studio outline and
 * the --app-focus-ring shadow drew a dark box around the bare input inside the
 * Connectors search field. For every case below, on a phone with touch input
 * in the light and dark themes, the probe taps the field and requires that
 * focusing it changed neither the field's outline nor its box-shadow, and that
 * its container (when it has one) gained no outline or shadow either. On a
 * desktop with a mouse and keyboard, Tab focus on the Connectors search must
 * still draw a visible outline, on the search field itself rather than on the
 * bare input, so the icon is inside it.
 *
 * Coverage guards: the phone context must really match
 * (hover: none) and (pointer: coarse), every case must find its field, and
 * zero measured cases is a failure.
 */
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { type Browser, chromium, type Page } from "playwright"
import { version } from "../../package.json"

const base = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173/").replace(
  /\/?$/,
  "/"
)
const shots = process.env.TOUCH_FOCUS_SCREENSHOTS

type Theme = "light" | "dark"
type FieldCase = {
  id: string
  open: (page: Page) => Promise<void>
  field: string
  container?: string
}

const openConnectors = async (page: Page) => {
  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("apps"))
  await page.locator(".settings-apps-content").waitFor({ timeout: 20_000 })
}

const cases: FieldCase[] = [
  {
    id: "connectors-search",
    open: openConnectors,
    field: ".settings-apps-content .directory-search-input",
    container: ".settings-apps-content .directory-search",
  },
  {
    id: "chat-composer",
    open: async () => {},
    field: "#main-content textarea",
  },
  {
    // A plain settings field: its focus ring is box-shadow: var(--app-focus-ring).
    id: "account-first-name",
    open: async (page) => {
      await page.evaluate(() =>
        window.__dittoSimulator!.openSettingsTab("general")
      )
    },
    field: "input[name='firstName']",
  },
]

const failures: string[] = []
let measured = 0

async function load(page: Page, theme: Theme) {
  await page.addInitScript(
    ({ dismissed }) => {
      localStorage.setItem("ditto-simulator-email", "touch-focus@omniaura.ai")
      localStorage.setItem(
        "whats-new-dismissed-versions",
        JSON.stringify([dismissed])
      )
    },
    { dismissed: version }
  )
  const url = new URL(base)
  url.searchParams.set("shell", "v2")
  url.searchParams.set("snapshotTheme", theme)
  await page.goto(url.href, { waitUntil: "commit", timeout: 20_000 })
  await page.waitForFunction(
    () =>
      !!window.__dittoSimulator && !!document.querySelector("#main-content"),
    undefined,
    { timeout: 30_000 }
  )
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if ((await page.locator('[data-slot="dialog-overlay"]').count()) === 0)
      break
    await page.keyboard.press("Escape")
    await page.waitForTimeout(250)
  }
  const dark = await page.evaluate(() =>
    document.documentElement.classList.contains("dark")
  )
  if (dark !== (theme === "dark"))
    throw new Error(
      `expected the ${theme} theme, the page rendered dark=${dark}`
    )
}

/** Outline and box-shadow of the field and its container, as painted. */
async function paint(page: Page, field: string, container?: string) {
  return page.evaluate(
    ({ field, container }) => {
      const read = (selector?: string) => {
        if (!selector) return null
        const el = document.querySelector<HTMLElement>(selector)
        if (!el) return null
        const s = getComputedStyle(el)
        const outline =
          s.outlineStyle === "none" || parseFloat(s.outlineWidth) === 0
            ? "none"
            : `${s.outlineWidth} ${s.outlineStyle} ${s.outlineColor}`
        // A fully transparent layer paints nothing: the touch rule resolves
        // --app-focus-ring to one, which serializes differently from "none".
        const boxShadow =
          s.boxShadow
            .split(/,(?![^(]*\))/)
            .map((layer) => layer.trim())
            .filter(
              (layer) =>
                layer !== "none" &&
                // rgba(…, 0), oklab(… / 0), oklch(… / 0) or transparent.
                !/(rgba\((?:[^,)]*,){3}|\/)\s*0\)/.test(layer) &&
                !/transparent/.test(layer)
            )
            .join(", ") || "none"
        return { outline, boxShadow }
      }
      return {
        field: read(field),
        container: read(container),
        focused: document.activeElement === document.querySelector(field),
      }
    },
    { field, container }
  )
}

async function blur(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur())
}

async function touchCase(browser: Browser, theme: Theme, test: FieldCase) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    colorScheme: theme,
  })
  const page = await context.newPage()
  const label = `touch/${theme}/${test.id}`
  try {
    await load(page, theme)
    const coarse = await page.evaluate(
      () => matchMedia("(hover: none) and (pointer: coarse)").matches
    )
    if (!coarse) {
      failures.push(`${label}: phone context is not a touch screen`)
      return
    }
    await test.open(page)
    const field = page.locator(test.field).first()
    await field.waitFor({ state: "visible", timeout: 20_000 })
    await blur(page)
    const rest = await paint(page, test.field, test.container)
    await field.tap()
    const focus = await paint(page, test.field, test.container)
    if (shots) {
      mkdirSync(shots, { recursive: true })
      await page.screenshot({
        path: join(shots, `${label.replaceAll("/", "-")}.png`),
      })
    }
    if (!focus.focused) {
      failures.push(`${label}: tapping the field did not focus it`)
      return
    }
    measured += 1
    if (focus.field?.outline !== "none")
      failures.push(
        `${label}: focused field has outline ${focus.field?.outline}`
      )
    if (focus.field?.boxShadow !== rest.field?.boxShadow)
      failures.push(
        `${label}: focus changed the field's box-shadow from ${rest.field?.boxShadow} to ${focus.field?.boxShadow}`
      )
    if (test.container) {
      if (!focus.container) {
        failures.push(`${label}: container ${test.container} not found`)
      } else {
        if (focus.container.outline !== rest.container?.outline)
          failures.push(
            `${label}: focus gave the container outline ${focus.container.outline}`
          )
        if (focus.container.boxShadow !== rest.container?.boxShadow)
          failures.push(
            `${label}: focus changed the container's box-shadow to ${focus.container.boxShadow}`
          )
      }
    }
    console.log(`${label}: field ${JSON.stringify(focus.field)}`)
  } catch (error) {
    failures.push(`${label}: ${(error as Error).message.split("\n")[0]}`)
  } finally {
    await context.close()
  }
}

async function keyboardCase(browser: Browser, theme: Theme) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    colorScheme: theme,
  })
  const page = await context.newPage()
  const label = `keyboard/${theme}/connectors-search`
  const test = cases[0]
  try {
    await load(page, theme)
    await test.open(page)
    await page
      .locator(test.field)
      .waitFor({ state: "visible", timeout: 20_000 })
    // Tab from the element just before the field, so focus arrives by keyboard.
    await page.evaluate((selector) => {
      const input = document.querySelector<HTMLElement>(selector)!
      const all = [
        ...document.querySelectorAll<HTMLElement>(
          "a[href], button, input, select, textarea, [tabindex]"
        ),
      ].filter((el) => el.tabIndex >= 0 && !el.hasAttribute("disabled"))
      all[all.indexOf(input) - 1]?.focus()
    }, test.field)
    await page.keyboard.press("Tab")
    const focus = await paint(page, test.field, test.container)
    if (shots) {
      mkdirSync(shots, { recursive: true })
      await page.screenshot({
        path: join(shots, `${label.replaceAll("/", "-")}.png`),
      })
    }
    if (!focus.focused) {
      failures.push(`${label}: Tab did not reach the search field`)
      return
    }
    measured += 1
    if (!focus.container) {
      failures.push(`${label}: container ${test.container} not found`)
      return
    }
    const visible =
      focus.container.outline !== "none" || focus.container.boxShadow !== "none"
    if (!visible)
      failures.push(`${label}: keyboard focus shows no indicator on the field`)
    if (focus.field?.outline !== "none")
      failures.push(
        `${label}: the bare input has its own outline ${focus.field?.outline}, a second box inside the field`
      )
    console.log(`${label}: container ${JSON.stringify(focus.container)}`)
  } catch (error) {
    failures.push(`${label}: ${(error as Error).message.split("\n")[0]}`)
  } finally {
    await context.close()
  }
}

const browser = await chromium.launch()
try {
  for (const theme of ["light", "dark"] as const) {
    for (const test of cases) await touchCase(browser, theme, test)
    await keyboardCase(browser, theme)
  }
} finally {
  await browser.close()
}

const expected = cases.length * 2 + 2
console.log(`measured=${measured}/${expected} failures=${failures.length}`)
if (measured !== expected)
  failures.push(`only ${measured} of ${expected} cases measured`)
if (failures.length) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log("PASS touch focus")
