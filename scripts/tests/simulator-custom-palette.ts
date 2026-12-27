#!/usr/bin/env bun
/**
 * Custom appearance palette in the real Settings UI (ditto-app#3000, #3001).
 * Run with the app simulator on port 3001 (or SIMULATOR_URL).
 *
 * 1. The left sidebar paints with the custom palette, not the brand palette.
 * 2. Editing one colour picker changes only that token; every colour already
 *    picked keeps its value, including under rapid input. Colours nobody picked
 *    show the defaults of the palette's side, light or dark (DITTO-33).
 * 3. Empty or invalid stored values fall back to the defaults instead of
 *    blanking the UI.
 */
import { mkdir } from "node:fs/promises"
import { chromium, type Page } from "playwright"
import { PALETTE_DEFAULTS } from "../../src/lib/appearance"
import { openReadySimulator } from "./simulator-mobile-ready"

const baseURL = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001"
const output =
  process.env.CUSTOM_PALETTE_QA_OUTPUT ?? "/tmp/ditto-custom-palette"
await mkdir(output, { recursive: true })

const deadline = setTimeout(() => {
  console.error("[custom-palette] 150s deadline exceeded")
  process.exit(1)
}, 150_000)
deadline.unref()

const PALETTE = {
  "--background": "#102030",
  "--foreground": "#f0e0d0",
  "--card": "#203040",
  "--primary": "#e06030",
  "--primary-foreground": "#101010",
  "--secondary": "#304050",
  "--muted": "#405060",
  "--accent": "#506070",
  "--border": "#607080",
}

function rgb(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16)
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`
}

let failures = 0
function check(ok: boolean, message: string, detail?: unknown): void {
  const line = `${ok ? "PASS" : "FAIL"} ${message}${detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`
  console.log(line)
  if (!ok) failures += 1
}

async function boot(
  page: Page,
  appearance: Record<string, unknown>
): Promise<void> {
  await page.addInitScript((value) => {
    localStorage.setItem("ditto-appearance", value)
    localStorage.removeItem("ditto-appearance-meta")
  }, JSON.stringify(appearance))
  await openReadySimulator(page, baseURL)
  await page.addStyleTag({
    content: "[data-solid-pulse] { display: none !important; }",
  })
}

/** Computed colours of the left sidebar and the main canvas. */
async function chrome(page: Page) {
  return page.evaluate(() => {
    const sidebar = document.querySelector<HTMLElement>(
      ".studio-sidebar:not(.is-mobile), .studio-sidebar"
    )
    const main = document.querySelector<HTMLElement>(
      ".studio-shell .main-content"
    )
    const read = (el: Element | null) =>
      el
        ? {
            background: getComputedStyle(el).backgroundColor,
            color: getComputedStyle(el).color,
          }
        : null
    const row = sidebar?.querySelector(
      "a, button:not(.studio-icon-button)"
    ) as HTMLElement | null
    return {
      sidebar: read(sidebar),
      sidebarRowColor: row ? getComputedStyle(row).color : null,
      main: read(main),
      body: read(document.body),
    }
  })
}

async function openPalette(page: Page): Promise<void> {
  await page.evaluate(() =>
    window.__dittoSimulator!.openSettingsTab("preferences")
  )
  const group = page.getByRole("group", { name: "Custom palette" })
  await page.waitForFunction(
    () => !!document.querySelector(".personalization-advanced"),
    undefined,
    { timeout: 15_000 }
  )
  await page.evaluate(() => {
    for (const details of document.querySelectorAll<HTMLDetailsElement>(
      "details.personalization-advanced"
    ))
      details.open = true
  })
  await group.waitFor({ state: "visible" })
  await group.scrollIntoViewIfNeeded()
}

async function pickerValues(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() =>
    Object.fromEntries(
      Array.from(
        document.querySelectorAll<HTMLInputElement>(
          '.personalization-palette input[type="color"]'
        )
      ).map((input) => [input.getAttribute("aria-label")!, input.value])
    )
  )
}

const browser = await chromium.launch({ headless: true })
try {
  // --- 1. Sidebar follows the custom palette (#3000) ---------------------
  {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    })
    await boot(page, { theme: "custom", customPalette: PALETTE })
    const seen = await chrome(page)
    console.log("[custom-palette] chrome", JSON.stringify(seen))
    check(
      seen.sidebar?.background === rgb(PALETTE["--secondary"]),
      "sidebar background uses the custom Secondary colour",
      { got: seen.sidebar?.background, want: rgb(PALETTE["--secondary"]) }
    )
    check(
      seen.sidebar?.color === rgb(PALETTE["--foreground"]),
      "sidebar text uses the custom Text colour",
      { got: seen.sidebar?.color, want: rgb(PALETTE["--foreground"]) }
    )
    check(
      seen.main?.background === rgb(PALETTE["--background"]),
      "main canvas uses the custom Background colour",
      { got: seen.main?.background }
    )
    await page.screenshot({ path: `${output}/1-sidebar-custom.png` })
    await page.close()
  }

  // --- 2. One picker changes one token (#3001) ---------------------------
  {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    })
    await boot(page, { theme: "custom", customPalette: null })
    await openPalette(page)
    const before = await pickerValues(page)
    console.log("[custom-palette] pickers before", JSON.stringify(before))
    const labels = Object.keys(before)
    check(labels.length === 9, "nine colour pickers render", labels)

    // Edit each picker in turn through real input events, with the native
    // picker's drag cadence (many events, one per task).
    check(
      JSON.stringify(Object.values(before)) ===
        JSON.stringify(Object.values(PALETTE_DEFAULTS.light)),
      "unpicked colours start as the light defaults",
      before
    )
    // The first edit is a dark Background, so the unpicked colours follow it to
    // the dark side; after that nothing may move but the colour being edited.
    const expected = Object.fromEntries(
      labels.map((label, i) => [label, Object.values(PALETTE_DEFAULTS.dark)[i]])
    )
    const edits: [string, string][] = [
      ["Background", "#203a4c"],
      ["Text", "#fafafa"],
      ["Card", "#2b4558"],
      ["Border", "#5a7486"],
    ]
    for (const [label, value] of edits) {
      await page
        .locator(`.personalization-palette input[aria-label="${label}"]`)
        .fill(value)
      expected[label] = value
      const after = await pickerValues(page)
      check(
        JSON.stringify(after) === JSON.stringify(expected),
        `editing ${label} changes only ${label}`,
        { after, expected }
      )
    }

    // Rapid drag: 40 input events on Background in successive tasks, and a
    // burst in one task on two different pickers.
    await page.evaluate(async () => {
      const input = document.querySelector<HTMLInputElement>(
        '.personalization-palette input[aria-label="Background"]'
      )!
      for (let i = 0; i < 40; i += 1) {
        const v = (0x10 + i).toString(16).padStart(2, "0")
        input.value = `#${v}2030`
        input.dispatchEvent(new Event("input", { bubbles: true }))
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
    })
    await page.evaluate(() => {
      const pick = (label: string) =>
        document.querySelector<HTMLInputElement>(
          `.personalization-palette input[aria-label="${label}"]`
        )!
      const muted = pick("Muted")
      muted.value = "#445566"
      muted.dispatchEvent(new Event("input", { bubbles: true }))
      const accent = pick("Accent")
      accent.value = "#667788"
      accent.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await page.waitForTimeout(100)
    expected.Background = "#372030"
    expected.Muted = "#445566"
    expected.Accent = "#667788"
    const burst = await pickerValues(page)
    check(
      JSON.stringify(burst) === JSON.stringify(expected),
      "rapid edits keep every other picker's value",
      { burst, expected }
    )
    const stored = await page.evaluate(
      () =>
        JSON.parse(localStorage.getItem("ditto-appearance") ?? "{}")
          .customPalette as Record<string, string>
    )
    check(
      stored?.["--muted"] === "#445566" &&
        stored?.["--accent"] === "#667788" &&
        stored?.["--border"] === "#5a7486",
      "stored palette keeps every edited token",
      stored
    )
    const seen = await chrome(page)
    check(
      seen.main?.background === rgb("#372030"),
      "canvas follows the edited Background, not white",
      seen.main
    )
    await page.screenshot({ path: `${output}/2-pickers-after-edits.png` })
    await page.close()
  }

  // --- 3. Empty / invalid stored values fall back (#3001) ----------------
  {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    })
    await boot(page, {
      theme: "custom",
      customPalette: {
        "--background": "not-a-color",
        "--foreground": "",
        "--card": "#12",
        "--secondary": "url(javascript:alert(1))",
        "--border": "#607080",
      },
    })
    const seen = await chrome(page)
    console.log("[custom-palette] invalid chrome", JSON.stringify(seen))
    const transparent = (value?: string) =>
      !value || value === "rgba(0, 0, 0, 0)" || value === "transparent"
    check(
      !transparent(seen.main?.background),
      "invalid Background falls back to a painted canvas",
      seen.main
    )
    check(
      !transparent(seen.sidebar?.background),
      "invalid Secondary falls back to a painted sidebar",
      seen.sidebar
    )
    check(
      !!seen.main && seen.main.background !== seen.main.color,
      "text stays distinguishable from the canvas",
      seen.main
    )
    const inline = await page.evaluate(() => ({
      background:
        document.documentElement.style.getPropertyValue("--background"),
      card: document.documentElement.style.getPropertyValue("--card"),
      secondary: document.documentElement.style.getPropertyValue("--secondary"),
      border: document.documentElement.style.getPropertyValue("--border"),
    }))
    check(
      inline.background === "" &&
        inline.card === "" &&
        inline.secondary === "" &&
        inline.border === "#607080",
      "only valid colours are written to the root",
      inline
    )
    await openPalette(page)
    const pickers = await pickerValues(page)
    check(
      pickers.Background === "#f7f7f8" && pickers.Border === "#607080",
      "pickers show the default for an invalid value",
      pickers
    )
    await page.screenshot({ path: `${output}/3-invalid-fallback.png` })
    await page.close()
  }
} finally {
  await browser.close()
}

console.log(
  `[custom-palette] ${failures === 0 ? "ALL PASS" : `${failures} FAIL`}`
)
process.exit(failures === 0 ? 0 : 1)
