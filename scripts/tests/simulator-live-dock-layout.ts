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
import { chromium, devices, type Page } from "playwright"
import { version } from "../../package.json"
import { caseIdFor, liveDockCases } from "./liveDockProbeCases"

const baseURL = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3026"
const artifactDir = process.env.LIVE_DOCK_ARTIFACT_DIR

const cases = liveDockCases

const LONG_CAPTION =
  "Opening Memory settings and then asking your research agent to summarise the three newest papers on retrieval"

const orbVariants = [
  { state: "connecting", level: 0, caption: null, agent: "Codex" },
  { state: "listening", level: 0.3, caption: "open memory settings" },
  {
    state: "speaking",
    level: 0.9,
    caption: LONG_CAPTION,
    agent: "Research agent with a long name",
  },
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
let peeksSeen = 0
let orbChromaMin = Number.POSITIVE_INFINITY
let composerRowsMeasured = 0
let surfacesMeasured = 0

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

/** Mean chroma (0..255 RGB spread) of the orb's sphere, from real pixels. */
async function orbChroma(page: Page): Promise<number | null> {
  const core = page.locator(".live-orb-core").first()
  const box = await core.boundingBox()
  if (!box) return null
  const png = await page.screenshot({ clip: box })
  return page.evaluate(async (b64) => {
    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob()
    const bitmap = await createImageBitmap(blob)
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const ctx = canvas.getContext("2d")
    if (!ctx) return null
    ctx.drawImage(bitmap, 0, 0)
    const { data, width, height } = ctx.getImageData(
      0,
      0,
      bitmap.width,
      bitmap.height
    )
    // Sample the inscribed disc only.
    let total = 0
    let count = 0
    const r = Math.min(width, height) / 2
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if ((x - width / 2) ** 2 + (y - height / 2) ** 2 > (r * 0.85) ** 2)
          continue
        const i = (y * width + x) * 4
        total +=
          Math.max(data[i], data[i + 1], data[i + 2]) -
          Math.min(data[i], data[i + 1], data[i + 2])
        count++
      }
    }
    return count ? total / count : null
  }, png.toString("base64"))
}

async function computed(page: Page, selector: string, prop: string) {
  return page.evaluate(
    ([sel, name]) => {
      const el = document.querySelector(sel)
      return el ? getComputedStyle(el).getPropertyValue(name) : null
    },
    [selector, prop] as const
  )
}

async function runCase(testCase: (typeof cases)[number]) {
  const caseId = caseIdFor(testCase)
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({
      viewport: { width: testCase.width, height: testCase.height },
      colorScheme: testCase.theme,
      reducedMotion: testCase.reducedMotion ? "reduce" : "no-preference",
    })
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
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
    await page.locator(COMPOSER_LIVE).waitFor()
    // Let the dock's rAF-coalesced measurement settle.
    await page.waitForTimeout(400)

    const send = '[aria-label="Send message"]'
    const composer = ".composer-shell-root"
    const vw = testCase.width
    const vh = testCase.height

    // --- entry points --------------------------------------------------
    await chatEntryChecks(page, caseId, vw, vh)
    await viewportChecks(page, caseId, "entry")
    if (artifactDir) {
      await page.screenshot({ path: `${artifactDir}/${caseId}-entry.png` })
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
        const peeks = await boxes(page, { peek: ".v2-top-drawer-peek" })
        if (peeks.peek?.visible) {
          peeksSeen++
          for (const key of ["orb", "capsule", "caption"] as const) {
            if (intersects(b[key]!, peeks.peek))
              fail(caseId, phase, "toast-covers-orb", key)
          }
        }
        if ("agent" in variant && variant.agent) {
          const agentText = await page
            .getByTestId("live-orb-agent")
            .textContent()
            .catch(() => null)
          if (agentText !== `with ${variant.agent}`)
            fail(caseId, phase, "agent-label", String(agentText))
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
      // A coloured sphere, not a grey smudge, in every theme and state but
      // the lost call (which greys out on purpose).
      if (variant.state !== "resume_unavailable") {
        const chroma = await orbChroma(page)
        if (chroma === null || chroma < 40)
          fail(caseId, phase, "grey-orb", `mean chroma ${chroma?.toFixed(1)}`)
        else orbChromaMin = Math.min(orbChromaMin, chroma)
      }
      const motion = testCase.reducedMotion
      const coreAnimation = await computed(
        page,
        ".live-orb-core",
        "animation-name"
      )
      if (variant.state === "listening") {
        const expected = motion ? "none" : "live-orb-breathe"
        if (coreAnimation !== expected)
          fail(caseId, phase, "breath", `${coreAnimation} != ${expected}`)
      }
      if (variant.state === "speaking" && !motion) {
        // The sphere must visibly follow the assistant's output level.
        const scaleAt = async (level: number) => {
          await page.evaluate(
            (preview) => window.__dittoLiveDockPreview?.(preview),
            { ...variant, level }
          )
          await page.waitForTimeout(150)
          return page
            .locator(".live-orb-core")
            .first()
            .evaluate((el) => el.getBoundingClientRect().width)
        }
        const quiet = await scaleAt(0)
        const loud = await scaleAt(1)
        await scaleAt(variant.level)
        if (loud - quiet < 3)
          fail(caseId, phase, "level-unresponsive", `${quiet} -> ${loud}`)
      }
      if (variant.state === "tool_calling") {
        const shimmer = await computed(
          page,
          ".live-orb-shimmer",
          "animation-name"
        )
        const expected = motion ? "none" : "live-orb-shimmer"
        if (shimmer !== expected)
          fail(caseId, phase, "shimmer", `${shimmer} != ${expected}`)
        const opacity = await computed(page, ".live-orb-shimmer", "opacity")
        if (opacity !== "1")
          fail(caseId, phase, "shimmer-hidden", String(opacity))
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

/** Visible interactive leaves of the composer, for pairwise overlap checks. */
async function composerControls(page: Page) {
  return page.evaluate(() => {
    const root = document.querySelector(".composer-shell-root")
    if (!root) return null
    return Array.from(
      root.querySelectorAll<HTMLElement>(
        "button, textarea, input, [role='button']"
      )
    )
      .filter((el) => {
        const r = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        return (
          r.width > 0 &&
          r.height > 0 &&
          style.visibility !== "hidden" &&
          style.display !== "none" &&
          !el.closest("[aria-hidden='true']")
        )
      })
      .map((el) => {
        const r = el.getBoundingClientRect()
        return {
          name:
            el.getAttribute("aria-label") ||
            el.getAttribute("placeholder") ||
            el.tagName.toLowerCase(),
          box: {
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom,
            width: r.width,
            height: r.height,
            visible: true,
          },
        }
      })
  })
}

const COMPOSER_LIVE =
  '[data-testid="live-mode-launcher"][data-placement="composer"]'
const HEADER_LIVE =
  '[data-testid="live-mode-launcher"][data-placement="header"]'
const HEADER_TEMPORARY = '[data-testid="header-temporary-chat"]'

/** "ok" when a real pointer at the element's centre would land on it. */
async function hitTest(page: Page, selector: string): Promise<string> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return "missing"
    const r = el.getBoundingClientRect()
    if (r.width === 0) return "not-rendered"
    const hit = document.elementFromPoint(
      r.left + r.width / 2,
      r.top + r.height / 2
    )
    if (!hit) return "nothing"
    return el.contains(hit)
      ? "ok"
      : `covered-by ${hit.tagName}.${String(hit.className).slice(0, 60)}`
  }, selector)
}

/**
 * 44px wherever touch is likely. The desktop header (>= 1024px) is a 36px
 * mouse row whose icon buttons are all 36px; matching them is the bar there.
 */
function headerTargetMin(vw: number): number {
  return vw >= 1024 ? 36 : 44
}

/** Visible buttons in the header that holds the page title. */
async function headerControls(page: Page) {
  return page.evaluate(() => {
    const header = document
      .querySelector("[data-header-page-title]")
      ?.closest("header")
    if (!header) return null
    return Array.from(header.querySelectorAll<HTMLElement>("button"))
      .filter((el) => {
        const r = el.getBoundingClientRect()
        return (
          r.width > 0 && r.height > 0 && !el.closest("[aria-hidden='true']")
        )
      })
      .map((el) => {
        const r = el.getBoundingClientRect()
        return {
          name: el.getAttribute("aria-label") || el.textContent?.trim() || "",
          box: {
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom,
            width: r.width,
            height: r.height,
            visible: true,
          },
        }
      })
  })
}

/**
 * The entry points on a chat surface: Live mode in the composer just left of
 * Send, Temporary chat in the header, nothing floating above the composer.
 */
async function chatEntryChecks(
  page: Page,
  caseId: string,
  vw: number,
  vh: number
) {
  const phase = "entry"
  const b = await boxes(page, {
    live: COMPOSER_LIVE,
    send: '[aria-label="Send message"]',
    temporary: HEADER_TEMPORARY,
  })
  for (const key of ["live", "send", "temporary"] as const) {
    if (!b[key]) fail(caseId, phase, "missing-structure", key)
    else if (!b[key].visible) fail(caseId, phase, "not-rendered", key)
  }
  if (!b.live || !b.send || !b.temporary) return
  measured++
  for (const key of ["live", "send", "temporary"] as const) {
    within(caseId, phase, key, b[key]!, vw, vh)
    const min = key === "temporary" ? headerTargetMin(vw) : 44
    if (b[key]!.width < min || b[key]!.height < min)
      fail(caseId, phase, "small-target", `${key} ${JSON.stringify(b[key])}`)
  }
  if (intersects(b.live, b.send)) fail(caseId, phase, "live-covers-send")
  if (b.live.right > b.send.left + 0.5)
    fail(caseId, phase, "live-not-left-of-send", JSON.stringify(b))
  const midLive = (b.live.top + b.live.bottom) / 2
  const midSend = (b.send.top + b.send.bottom) / 2
  if (Math.abs(midLive - midSend) > 4)
    fail(caseId, phase, "live-off-send-row", `${midLive} vs ${midSend}`)
  for (const sel of [COMPOSER_LIVE, HEADER_TEMPORARY]) {
    const hit = await hitTest(page, sel)
    if (hit !== "ok") fail(caseId, phase, "not-reachable", `${sel} ${hit}`)
  }
  const label = await page.locator(COMPOSER_LIVE).getAttribute("aria-label")
  if (label !== "Start live mode") fail(caseId, phase, "label", String(label))
  const temporaryLabel = await page
    .locator(HEADER_TEMPORARY)
    .getAttribute("aria-label")
  if (temporaryLabel !== "Temporary chat")
    fail(caseId, phase, "label", String(temporaryLabel))
  // One way in per screen, and no floating pill over the composer.
  if (await page.locator(HEADER_LIVE).count())
    fail(caseId, phase, "duplicate-entry", "header live button on a chat")
  if (await page.locator('[data-testid="composer-temporary-chat"]').count())
    fail(caseId, phase, "temporary-still-in-composer")
  const dockView = await page.getByTestId("live-dock").getAttribute("data-view")
  if (dockView !== "none")
    fail(caseId, phase, "floating-entry", String(dockView))
  const header = await headerControls(page)
  if (!header) fail(caseId, phase, "missing-structure", "header")
  else
    for (let i = 0; i < header.length; i++)
      for (let j = i + 1; j < header.length; j++)
        if (intersects(header[i].box, header[j].box))
          fail(
            caseId,
            phase,
            "header-overlap",
            `${header[i].name} x ${header[j].name}`
          )
}

const narrowWidths = [375, 390, 414, 430]
const userAgents = {
  desktop: undefined,
  iphone: devices["iPhone 13"].userAgent,
} as const

async function runNarrowSweep() {
  const browser = await chromium.launch()
  try {
    for (const [uaName, userAgent] of Object.entries(userAgents)) {
      for (const width of narrowWidths) {
        const caseId = `composer-${width}-${uaName}`
        const context = await browser.newContext({
          viewport: { width, height: 844 },
          userAgent,
          colorScheme: "dark",
        })
        const page = await context.newPage()
        page.setDefaultTimeout(15_000)
        await page.addInitScript((dismissedVersion) => {
          localStorage.setItem(
            "whats-new-dismissed-versions",
            JSON.stringify([dismissedVersion])
          )
        }, version)
        const response = await page.goto(baseURL, {
          waitUntil: "domcontentloaded",
        })
        if (!response?.ok()) throw new Error(`${caseId}: navigation failed`)
        await page.locator(".composer-shell-root textarea").first().waitFor()
        await page.locator(COMPOSER_LIVE).waitFor()
        if (process.env.LIVE_DOCK_SELFTEST === "entry-order") {
          // Probe self-test: put Live after Send; this must go red.
          await page.addStyleTag({
            content:
              ".v2-composer-submit-actions .live-mode-button { order: 9; }",
          })
        }
        if (process.env.LIVE_DOCK_SELFTEST === "composer-overlap") {
          // Probe self-test: drag Send onto the field; this must go red.
          await page.addStyleTag({
            content:
              '.composer-shell-root [aria-label="Send message"] { transform: translateX(-80px); }',
          })
        }
        await page.waitForTimeout(400)
        const controls = await composerControls(page)
        if (!controls || controls.length < 3) {
          fail(
            caseId,
            "composer",
            "missing-structure",
            JSON.stringify(controls)
          )
          await context.close()
          continue
        }
        composerRowsMeasured++
        for (let i = 0; i < controls.length; i++) {
          for (let j = i + 1; j < controls.length; j++) {
            if (intersects(controls[i].box, controls[j].box))
              fail(
                caseId,
                "composer",
                "composer-overlap",
                `${controls[i].name} x ${controls[j].name}`
              )
          }
        }
        if (!controls.some((c) => c.name === "Start live mode"))
          fail(caseId, "composer", "missing-structure", "composer live button")
        await chatEntryChecks(page, caseId, width, 844)
        await viewportChecks(page, caseId, "composer")
        if (artifactDir && width === 390) {
          await page.screenshot({ path: `${artifactDir}/${caseId}.png` })
        }
        await context.close()
      }
    }
  } finally {
    await browser.close()
  }
}

const surfaces = [
  { path: "/files", expect: "Library" },
  { path: "/memories", expect: "Memories" },
  { path: "/settings/general", expect: "Settings" },
  { path: "/browser", expect: null },
] as const

async function runSurfaces() {
  const browser = await chromium.launch()
  try {
    for (const width of [390, 1440]) {
      const context = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 900 },
        colorScheme: "light",
      })
      const page = await context.newPage()
      page.setDefaultTimeout(15_000)
      for (const surface of surfaces) {
        const caseId = `surface-${width}${surface.path}`
        progress(caseId)
        const response = await page.goto(`${baseURL}${surface.path}`, {
          waitUntil: "domcontentloaded",
        })
        if (!response?.ok()) throw new Error(`${caseId}: navigation failed`)
        await page.getByTestId("live-dock").waitFor({ state: "attached" })
        await page.waitForTimeout(600)
        const title = await page
          .locator("[data-header-page-title]")
          .first()
          .textContent()
          .catch(() => null)
        surfaceTitles[caseId] = title?.trim() ?? null
        if (surface.expect && !title?.includes(surface.expect))
          fail(caseId, "surface", "wrong-surface", String(title))
        // Exactly one way in: the composer's button where a reachable
        // composer is showing, otherwise the header's (including when the
        // floating browser window covers the composer).
        const composerReachable =
          (await page.locator(COMPOSER_LIVE).count()) > 0 &&
          (await hitTest(page, COMPOSER_LIVE)) === "ok"
        const headerCount = await page.locator(HEADER_LIVE).count()
        surfaceEntries[caseId] = composerReachable ? "composer" : "header"
        if (composerReachable === headerCount > 0)
          fail(
            caseId,
            "surface",
            "entry-count",
            `composer=${composerReachable} header=${headerCount}`
          )
        const selector = composerReachable ? COMPOSER_LIVE : HEADER_LIVE
        const min = composerReachable ? 44 : headerTargetMin(width)
        const entry = await boxes(page, { entry: selector })
        if (
          entry.entry &&
          (entry.entry.width < min || entry.entry.height < min)
        )
          fail(caseId, "surface", "small-target", JSON.stringify(entry.entry))
        const hit = await hitTest(page, selector)
        if (hit !== "ok") fail(caseId, "surface", "not-reachable", hit)
        else surfacesMeasured++
        await viewportChecks(page, caseId, "surface")
        if (
          artifactDir &&
          width === 390 &&
          surface.path === "/settings/general"
        )
          await page.screenshot({
            path: `${artifactDir}/${caseId.replaceAll("/", "_")}.png`,
          })
      }
      await context.close()
    }
  } finally {
    await browser.close()
  }
}

/**
 * In-app navigation from a chat (no page load), the path where a composer
 * could stay mounted behind another surface: the header must still offer
 * live mode on Settings, Files and Memories.
 */
const inAppSurfaces = [
  { name: "settings", go: "openSettingsTab", expect: "Settings" },
  { name: "files", go: "openFilesSurface", expect: "Library" },
  { name: "memories", go: "openMemoriesSurface", expect: "Memories" },
] as const

async function runInAppNavigation() {
  const browser = await chromium.launch()
  try {
    for (const width of [390, 1440]) {
      const context = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 900 },
      })
      const page = await context.newPage()
      page.setDefaultTimeout(15_000)
      await page.goto(baseURL, { waitUntil: "domcontentloaded" })
      // The simulator installs its controls after boot, not at DOM ready.
      await page.waitForFunction(() => !!window.__dittoSimulator)
      await page.locator(COMPOSER_LIVE).waitFor()
      for (const surface of inAppSurfaces) {
        const caseId = `in-app-${width}-${surface.name}`
        await page.evaluate(() => window.__dittoSimulator!.openMainThread())
        await page.locator(COMPOSER_LIVE).waitFor()
        await page.evaluate((go) => {
          const sim = window.__dittoSimulator!
          if (go === "openSettingsTab") sim.openSettingsTab("general")
          else sim[go]()
        }, surface.go)
        await page.waitForTimeout(800)
        const title = await page
          .locator("[data-header-page-title]")
          .first()
          .textContent()
          .catch(() => null)
        if (!title?.includes(surface.expect))
          fail(caseId, "in-app", "wrong-surface", String(title))
        const composerMounted = await page.locator(COMPOSER_LIVE).count()
        inAppComposerMounted[caseId] = composerMounted > 0
        const hit = await hitTest(page, HEADER_LIVE)
        if (hit !== "ok") fail(caseId, "in-app", "no-header-entry", hit)
        else inAppMeasured++
        const entry = await boxes(page, { entry: HEADER_LIVE })
        const min = headerTargetMin(width)
        if (
          entry.entry &&
          (entry.entry.width < min || entry.entry.height < min)
        )
          fail(caseId, "in-app", "small-target", JSON.stringify(entry.entry))
      }
      await context.close()
    }
  } finally {
    await browser.close()
  }
}

let inAppMeasured = 0
const inAppComposerMounted: Record<string, boolean> = {}

const surfaceTitles: Record<string, string | null> = {}
const surfaceEntries: Record<string, string> = {}

function progress(step: string) {
  if (process.env.LIVE_DOCK_PROGRESS) console.error(`[live-dock] ${step}`)
}

if (artifactDir) await mkdir(artifactDir, { recursive: true })

// Each section runs in its own process with a hard deadline: a Chromium
// renderer that stalls (seen on the memory map after several browsers in one
// run) then fails that section loudly instead of wedging the whole probe.
const sections = ["orb", "narrow-sweep", "surfaces", "in-app"] as const
type Section = (typeof sections)[number]
const only = process.env.LIVE_DOCK_ONLY as Section | undefined

interface SectionResult {
  section: Section
  measured: number
  orbVariantsMeasured: number
  peeksSeen: number
  orbChromaMin: number | null
  composerRowsMeasured: number
  surfacesMeasured: number
  surfaceEntries: Record<string, string>
  inAppMeasured: number
  inAppComposerMounted: Record<string, boolean>
  surfaceTitles: Record<string, string | null>
  failures: Failure[]
}

async function runSection(section: Section): Promise<SectionResult> {
  try {
    if (section === "orb") {
      for (const testCase of cases) {
        try {
          await runCase(testCase)
        } catch (error) {
          fail(caseIdFor(testCase), "run", "error", String(error))
        }
      }
      const expected = cases.length * (1 + orbVariants.length)
      if (measured !== expected)
        fail("orb", "coverage", "coverage", `measured ${measured}/${expected}`)
      if (peeksSeen === 0)
        fail(
          "orb",
          "coverage",
          "coverage",
          "no toast peek was present to check against"
        )
    } else if (section === "narrow-sweep") {
      await runNarrowSweep()
      const expected = narrowWidths.length * Object.keys(userAgents).length
      if (composerRowsMeasured !== expected)
        fail(
          "narrow-sweep",
          "coverage",
          "coverage",
          `composer rows ${composerRowsMeasured}/${expected}`
        )
    } else if (section === "in-app") {
      await runInAppNavigation()
      const expected = inAppSurfaces.length * 2
      if (inAppMeasured !== expected)
        fail(
          "in-app",
          "coverage",
          "coverage",
          `in-app ${inAppMeasured}/${expected}`
        )
    } else {
      await runSurfaces()
      if (surfacesMeasured !== surfaces.length * 2)
        fail(
          "surfaces",
          "coverage",
          "coverage",
          `surfaces ${surfacesMeasured}/${surfaces.length * 2}`
        )
    }
  } catch (error) {
    fail(section, "run", "error", String(error))
  }
  return {
    section,
    measured,
    orbVariantsMeasured,
    peeksSeen,
    orbChromaMin: Number.isFinite(orbChromaMin)
      ? Math.round(orbChromaMin)
      : null,
    composerRowsMeasured,
    surfacesMeasured,
    surfaceEntries,
    inAppMeasured,
    inAppComposerMounted,
    surfaceTitles,
    failures,
  }
}

if (only) {
  console.log(JSON.stringify(await runSection(only)))
  process.exit(0)
}

const results: SectionResult[] = []
for (const section of sections) {
  const child = Bun.spawn(["bun", import.meta.path], {
    env: { ...process.env, LIVE_DOCK_ONLY: section },
    stdout: "pipe",
    stderr: "inherit",
  })
  const deadline = setTimeout(() => child.kill(), 240_000)
  const out = await new Response(child.stdout).text()
  await child.exited
  clearTimeout(deadline)
  try {
    results.push(JSON.parse(out) as SectionResult)
  } catch {
    failures.push({
      case: section,
      phase: "run",
      reason: "section-did-not-finish",
      detail: `exit ${child.exitCode}`,
    })
  }
}

const sum = (key: keyof SectionResult) =>
  results.reduce((total, r) => total + (r[key] as number), 0)
const result = {
  ok:
    failures.length === 0 &&
    results.length === sections.length &&
    results.every((r) => r.failures.length === 0),
  cases: cases.length,
  measured: sum("measured"),
  orbVariantsMeasured: sum("orbVariantsMeasured"),
  peeksSeen: sum("peeksSeen"),
  orbChromaMin: results.find((r) => r.section === "orb")?.orbChromaMin ?? null,
  composerRowsMeasured: sum("composerRowsMeasured"),
  surfacesMeasured: sum("surfacesMeasured"),
  surfaceEntries: Object.assign({}, ...results.map((r) => r.surfaceEntries)),
  inAppMeasured: sum("inAppMeasured"),
  inAppComposerMounted: Object.assign(
    {},
    ...results.map((r) => r.inAppComposerMounted)
  ),
  surfaceTitles: Object.assign({}, ...results.map((r) => r.surfaceTitles)),
  failures: [...failures, ...results.flatMap((r) => r.failures)],
}
console.log(JSON.stringify(result, null, 2))
process.exit(result.ok ? 0 : 1)
