#!/usr/bin/env bun
/**
 * Geometry probe for the live-mode dock (waveform launcher + minimized orb).
 *
 * SIMULATOR_URL=http://127.0.0.1:3026 bun scripts/tests/simulator-live-dock-layout.ts
 * LIVE_DOCK_ARTIFACT_DIR=/absolute/dir saves one screenshot per case/phase.
 *
 * The orb is mounted through the simulator-devtools preview hook
 * (window.__dittoLiveDockPreview), because the simulator gates real voice
 * sessions. Every case must render the launcher and every orb variant, or
 * the probe fails with a structure/coverage reason rather than passing empty.
 */
import { mkdir } from "node:fs/promises"
import { chromium, type Page } from "playwright"
import { version } from "../../package.json"

const baseURL = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3026"
const artifactDir = process.env.LIVE_DOCK_ARTIFACT_DIR

const cases = [
  { width: 375, height: 812, theme: "light", reducedMotion: false },
  { width: 375, height: 812, theme: "dark", reducedMotion: false },
  { width: 1440, height: 900, theme: "light", reducedMotion: false },
  { width: 1440, height: 900, theme: "dark", reducedMotion: false },
  { width: 375, height: 812, theme: "dark", reducedMotion: true },
] as const

const LONG_CAPTION =
  "Opening Memory settings and then asking your research agent to summarise the three newest papers on retrieval"

const orbVariants = [
  { state: "connecting", level: 0, caption: null },
  { state: "listening", level: 0.3, caption: "open memory settings" },
  { state: "speaking", level: 0.9, caption: LONG_CAPTION },
  { state: "tool_calling", level: 0, caption: "Opening Memory settings…" },
  { state: "resume_unavailable", level: 0, caption: null, muted: true },
] as const

interface Box {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
  visible: boolean
}

interface Failure {
  case: string
  phase: string
  reason: string
  detail: string
}

const failures: Failure[] = []
let measured = 0
let orbVariantsMeasured = 0

function fail(caseId: string, phase: string, reason: string, detail = "") {
  failures.push({ case: caseId, phase, reason, detail })
}

function intersects(a: Box, b: Box): boolean {
  return (
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5
  )
}

async function boxes(
  page: Page,
  selectors: Record<string, string>
): Promise<Record<string, Box | null>> {
  return page.evaluate((map) => {
    const out: Record<string, Box | null> = {}
    for (const [key, selector] of Object.entries(map)) {
      const el = Array.from(document.querySelectorAll(selector)).find(
        (node) => (node as HTMLElement).getBoundingClientRect().width > 0
      ) as HTMLElement | undefined
      if (!el) {
        out[key] = null
        continue
      }
      const r = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      out[key] = {
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
        visible:
          r.width > 0 &&
          r.height > 0 &&
          style.display !== "none" &&
          style.visibility !== "hidden",
      }
    }
    return out
  }, selectors)
}

async function viewportChecks(page: Page, caseId: string, phase: string) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  if (overflow.scrollWidth > overflow.innerWidth + 1) {
    fail(caseId, phase, "page-overflow", JSON.stringify(overflow))
  }
}

function within(
  caseId: string,
  phase: string,
  name: string,
  box: Box,
  vw: number,
  vh: number
) {
  if (
    box.left < -0.5 ||
    box.top < -0.5 ||
    box.right > vw + 0.5 ||
    box.bottom > vh + 0.5
  ) {
    fail(caseId, phase, "offscreen", `${name} ${JSON.stringify(box)}`)
  }
}

async function runCase(testCase: (typeof cases)[number]) {
  const caseId = `${testCase.width}-${testCase.theme}${testCase.reducedMotion ? "-reduced-motion" : ""}`
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({
      viewport: { width: testCase.width, height: testCase.height },
      colorScheme: testCase.theme,
      reducedMotion: testCase.reducedMotion ? "reduce" : "no-preference",
    })
    const page = await context.newPage()
    await page.addInitScript(
      ({ theme, dismissedVersion }) => {
        localStorage.setItem("ditto-appearance", JSON.stringify({ theme }))
        localStorage.setItem(
          "whats-new-dismissed-versions",
          JSON.stringify([dismissedVersion])
        )
      },
      { theme: testCase.theme, dismissedVersion: version }
    )
    const response = await page.goto(baseURL, { waitUntil: "domcontentloaded" })
    if (!response?.ok())
      throw new Error(`navigation failed: ${response?.status()}`)
    await page.locator(".composer-shell-root textarea").first().waitFor()
    await page.getByTestId("live-mode-launcher").waitFor()
    // Let the dock's rAF-coalesced measurement settle.
    await page.waitForTimeout(400)

    const send = '[aria-label="Send message"]'
    const composer = ".composer-shell-root"
    const vw = testCase.width
    const vh = testCase.height

    // --- launcher -------------------------------------------------------
    {
      const phase = "launcher"
      const b = await boxes(page, {
        launcher: '[data-testid="live-mode-launcher"]',
        send,
        composer,
      })
      for (const key of ["launcher", "send", "composer"] as const) {
        if (!b[key]) fail(caseId, phase, "missing-structure", key)
        else if (!b[key].visible) fail(caseId, phase, "not-rendered", key)
      }
      if (b.launcher && b.send && b.composer) {
        measured++
        within(caseId, phase, "launcher", b.launcher, vw, vh)
        if (intersects(b.launcher, b.send))
          fail(caseId, phase, "covers-send", JSON.stringify(b))
        if (intersects(b.launcher, b.composer))
          fail(caseId, phase, "covers-composer", JSON.stringify(b))
        if (Math.abs(vw - b.launcher.right - 16) > 1)
          fail(caseId, phase, "not-right-anchored", `${vw - b.launcher.right}`)
        if (b.launcher.width < 44 || b.launcher.height < 44)
          fail(caseId, phase, "small-target", JSON.stringify(b.launcher))
      }
      const name = await page
        .getByTestId("live-mode-launcher")
        .getAttribute("aria-label")
      if (name !== "Start live mode") fail(caseId, phase, "label", String(name))
      await viewportChecks(page, caseId, phase)
      if (artifactDir) {
        await page.screenshot({ path: `${artifactDir}/${caseId}-launcher.png` })
      }
    }

    // --- orb variants ---------------------------------------------------
    for (const variant of orbVariants) {
      const phase = `orb-${variant.state}`
      const hooked = await page.evaluate((preview) => {
        if (typeof window.__dittoLiveDockPreview !== "function") return false
        window.__dittoLiveDockPreview(preview)
        return true
      }, variant)
      if (!hooked) {
        fail(caseId, phase, "missing-structure", "__dittoLiveDockPreview")
        break
      }
      await page
        .locator(`[data-testid="live-orb"][data-state="${variant.state}"]`)
        .waitFor()
      await page.waitForTimeout(300)
      const b = await boxes(page, {
        orb: '[data-testid="live-orb"]',
        capsule: ".live-dock-capsule",
        caption: '[data-testid="live-orb-caption"]',
        orbButton: ".live-orb",
        end: '[aria-label="End live mode"]',
        send,
        composer,
      })
      for (const key of [
        "orb",
        "capsule",
        "caption",
        "orbButton",
        "end",
        "send",
        "composer",
      ] as const) {
        if (!b[key]) fail(caseId, phase, "missing-structure", key)
        else if (!b[key].visible) fail(caseId, phase, "not-rendered", key)
      }
      if (await page.getByTestId("live-mode-launcher").count()) {
        fail(caseId, phase, "launcher-still-mounted")
      }
      if (b.orb && b.capsule && b.caption && b.send && b.composer && b.end) {
        measured++
        orbVariantsMeasured++
        for (const key of ["orb", "capsule", "caption"] as const) {
          within(caseId, phase, key, b[key]!, vw, vh)
          if (intersects(b[key]!, b.send))
            fail(
              caseId,
              phase,
              "covers-send",
              `${key} ${JSON.stringify(b[key])}`
            )
          if (intersects(b[key]!, b.composer))
            fail(
              caseId,
              phase,
              "covers-composer",
              `${key} ${JSON.stringify(b[key])}`
            )
        }
        if (b.caption.bottom - b.capsule.top > 1)
          fail(caseId, phase, "caption-collides-capsule", JSON.stringify(b))
        const controls = await page.evaluate(() =>
          Array.from(
            document.querySelectorAll<HTMLElement>(".live-dock-capsule button"),
            (el) => {
              const r = el.getBoundingClientRect()
              return {
                label: el.getAttribute("aria-label"),
                width: r.width,
                height: r.height,
              }
            }
          )
        )
        if (controls.length !== 3)
          fail(caseId, phase, "control-count", JSON.stringify(controls))
        for (const control of controls) {
          if (control.width < 44 || control.height < 44)
            fail(caseId, phase, "small-target", JSON.stringify(control))
          if (!control.label) fail(caseId, phase, "unlabelled-control")
        }
      }
      // Reduced motion: the tool ring must be static; otherwise it spins.
      if (variant.state === "tool_calling") {
        const animation = await page.evaluate(
          () =>
            getComputedStyle(
              document.querySelector(".live-orb-ring") as Element
            ).animationName
        )
        const expected = testCase.reducedMotion ? "none" : "live-orb-spin"
        if (animation !== expected)
          fail(caseId, phase, "motion", `${animation} != ${expected}`)
      }
      await viewportChecks(page, caseId, phase)
      if (
        artifactDir &&
        (variant.state === "speaking" || variant.state === "tool_calling")
      ) {
        await page.screenshot({ path: `${artifactDir}/${caseId}-${phase}.png` })
      }
    }
    await page.evaluate(() => window.__dittoLiveDockPreview?.(null))
    await context.close()
  } finally {
    await browser.close()
  }
}

if (artifactDir) await mkdir(artifactDir, { recursive: true })
for (const testCase of cases) {
  try {
    await runCase(testCase)
  } catch (error) {
    fail(`${testCase.width}-${testCase.theme}`, "run", "error", String(error))
  }
}

const expectedMeasured = cases.length * (1 + orbVariants.length)
if (measured !== expectedMeasured) {
  fail(
    "all",
    "coverage",
    "coverage",
    `measured ${measured}/${expectedMeasured}`
  )
}
const result = {
  ok: failures.length === 0,
  cases: cases.length,
  measured,
  orbVariantsMeasured,
  failures,
}
console.log(JSON.stringify(result, null, 2))
process.exit(result.ok ? 0 : 1)
