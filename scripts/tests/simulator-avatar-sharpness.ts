#!/usr/bin/env bun
/**
 * Agent avatars stay crisp on high-density screens (DITTO-1901).
 *
 * Paper faces, Ditto's mark and client logos are vector art, so they are only
 * soft when the browser is made to resample them. This probe drives the
 * simulator in a real engine at devicePixelRatio 2 and 3 and checks the
 * three ways that happened:
 *
 * - raster: an avatar drawn from a bitmap must carry at least DPR x its CSS
 *   size in real pixels (none of today's agent avatars use one; a new <img>
 *   avatar has to pass the same bar);
 * - half pixels: a mark centred in its circle must land on whole device
 *   pixels, or every edge is antialiased into a soft outline;
 * - compositing: while an agent works, its face rocks. The animation must move
 *   an SVG group (repainted as vectors) with a 2D transform; an animated
 *   transform on an HTML box, or any 3D transform, is composited as a bitmap
 *   and resampled every frame.
 *
 * It covers the sidebar rows, Ditto's primary row and the chat header. A probe
 * that measures nothing fails: too few avatars or working faces is a coverage
 * failure. AVATAR_SHOTS=<dir> saves idle and working crops at each DPR.
 *
 * SIMULATOR_URL=http://127.0.0.1:3001 bun scripts/tests/simulator-avatar-sharpness.ts
 */
import { mkdir } from "node:fs/promises"
import { chromium, type Page } from "playwright"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001").replace(
  /\/$/,
  ""
)
const SHOTS = process.env.AVATAR_SHOTS
const WORKING = ["main", "sim-chat-agent", "sim-chat-agent-ops"]

type Finding = { where: string; problem: string }

/** Raster and half-pixel checks for every visible agent avatar. */
async function staticChecks(page: Page, scope: string) {
  return page.evaluate((scope) => {
    const dpr = window.devicePixelRatio
    const problems: { where: string; problem: string }[] = []
    const avatars = [
      ...document.querySelectorAll<HTMLElement>(`${scope} .agent-avatar`),
    ].filter((el) => el.getBoundingClientRect().width > 0)
    const whole = (value: number) =>
      Math.abs(value * dpr - Math.round(value * dpr)) < 0.01
    avatars.forEach((el, index) => {
      const where = `${scope} #${index} (${el.dataset.kind})`
      const box = el.getBoundingClientRect()
      for (const img of el.querySelectorAll("img")) {
        const rect = img.getBoundingClientRect()
        if (!img.complete || img.naturalWidth < rect.width * dpr - 0.5)
          problems.push({
            where,
            problem: `bitmap ${img.naturalWidth}px for ${rect.width}px at ${dpr}x`,
          })
      }
      const mark = el.querySelector<SVGSVGElement>(
        ":scope > svg, :scope > span > svg, .paper-avatar__body > svg"
      )
      if (!mark) {
        if (!el.querySelector("img, svg"))
          problems.push({ where, problem: "no drawable mark" })
        return
      }
      if (!mark.getAttribute("viewBox") && !mark.closest("[data-sway]"))
        problems.push({ where, problem: "svg without a viewBox" })
      const rect = mark.getBoundingClientRect()
      const left = rect.left - box.left
      const top = rect.top - box.top
      for (const [name, value] of [
        ["left inset", left],
        ["top inset", top],
        ["width", rect.width],
      ] as const)
        if (!whole(value))
          problems.push({
            where,
            problem: `${name} ${value}px is ${value * dpr} device px`,
          })
    })
    return { count: avatars.length, problems }
  }, scope)
}

/** Every working avatar animates SVG groups with 2D transforms only. */
async function motionChecks(page: Page) {
  return page.evaluate(() => {
    const problems: { where: string; problem: string }[] = []
    const avatars = [
      ...document.querySelectorAll<HTMLElement>(".agent-avatar[data-working]"),
    ].filter((el) => el.getBoundingClientRect().width > 0)
    let sways = 0
    avatars.forEach((el, index) => {
      const where = `working #${index} (${el.dataset.kind})`
      for (const animation of el.getAnimations({ subtree: true })) {
        const target = (animation.effect as KeyframeEffect | null)?.target
        const name = (animation as CSSAnimation).animationName
        if (!target || !name?.startsWith("paper-work")) continue
        if (!(target instanceof SVGElement) || target instanceof SVGSVGElement)
          problems.push({
            where,
            problem: `${name} animates <${target.tagName.toLowerCase()} class="${target.getAttribute("class") ?? ""}">, a composited box`,
          })
        if (name === "paper-work-body") sways++
        const transform = getComputedStyle(target).transform
        if (/3d/.test(transform))
          problems.push({ where, problem: `${name} uses ${transform}` })
      }
      for (const node of el.querySelectorAll<HTMLElement>("*"))
        if (
          !(node instanceof SVGElement) &&
          getComputedStyle(node).transform !== "none"
        )
          problems.push({
            where,
            problem: `HTML box <${node.tagName.toLowerCase()}> is transformed`,
          })
      const own = getComputedStyle(el)
      if (own.transform !== "none" || own.perspective !== "none")
        problems.push({
          where,
          problem: "the avatar box itself is 3D/transformed",
        })
    })
    return { count: avatars.length, sways, problems }
  })
}

const failures: Finding[] = []
const fail = (where: string, problem: string) =>
  failures.push({ where, problem })
const browser = await chromium.launch({ headless: true })
try {
  if (SHOTS) await mkdir(SHOTS, { recursive: true })
  for (const dpr of [2, 3]) {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: dpr,
      colorScheme: "dark",
    })
    const page = await context.newPage()
    await page.goto(`${BASE}/?simWs=1`)
    await page.locator(".bot-primary").waitFor({ timeout: 30_000 })
    await page.locator(".bot-row").first().waitFor({ timeout: 30_000 })
    await page.waitForTimeout(600)
    const dprSeen = await page.evaluate(() => window.devicePixelRatio)
    if (dprSeen !== dpr) fail(`dpr ${dpr}`, `page reports ${dprSeen}`)

    const idle = await staticChecks(page, "body")
    console.log(`dpr ${dpr}: ${idle.count} idle avatars measured`)
    if (idle.count < 5) fail(`dpr ${dpr}`, `coverage: ${idle.count} avatars`)
    idle.problems.forEach((p) => fail(`dpr ${dpr} idle ${p.where}`, p.problem))
    if (SHOTS)
      await page
        .locator(".bot-row .agent-avatar")
        .first()
        .screenshot({ path: `${SHOTS}/idle-dpr${dpr}.png` })

    await page.evaluate(
      (agents) =>
        window.__dittoSimulator!.runScenarioAction("agentsWorking", { agents }),
      WORKING
    )
    await page.waitForFunction(
      (count) =>
        document.querySelectorAll(".agent-avatar[data-working]").length >=
        count,
      WORKING.length,
      { timeout: 10_000 }
    )
    await page.waitForTimeout(500)
    const motion = await motionChecks(page)
    console.log(
      `dpr ${dpr}: ${motion.count} working avatars, ${motion.sways} rocking groups`
    )
    if (motion.count < WORKING.length || motion.sways < WORKING.length)
      fail(
        `dpr ${dpr}`,
        `coverage: ${motion.count} working, ${motion.sways} rocking groups`
      )
    motion.problems.forEach((p) => fail(`dpr ${dpr} ${p.where}`, p.problem))
    const working = await staticChecks(page, "body")
    working.problems.forEach((p) =>
      fail(`dpr ${dpr} working ${p.where}`, p.problem)
    )
    if (SHOTS) {
      await page
        .locator(".bot-row .agent-avatar[data-working]")
        .first()
        .screenshot({ path: `${SHOTS}/working-dpr${dpr}.png` })
      await page
        .locator(".bot-primary .agent-avatar")
        .first()
        .screenshot({ path: `${SHOTS}/main-working-dpr${dpr}.png` })
    }

    // The chat header carries the open agent's face too.
    await page.locator(".bot-row").first().click()
    const header = page.locator(".studio-chat-logo .agent-avatar")
    await header.first().waitFor({ timeout: 15_000 })
    const head = await staticChecks(page, ".studio-chat-logo")
    console.log(`dpr ${dpr}: ${head.count} header avatar(s) measured`)
    if (head.count < 1) fail(`dpr ${dpr}`, "coverage: no header avatar")
    head.problems.forEach((p) =>
      fail(`dpr ${dpr} header ${p.where}`, p.problem)
    )
    await context.close()
  }
} catch (error) {
  fail("probe", error instanceof Error ? error.message : String(error))
} finally {
  await browser.close()
}

if (failures.length) {
  console.error(`\nFAIL (${failures.length})`)
  for (const f of failures) console.error(`  ${f.where}: ${f.problem}`)
  process.exit(1)
}
console.log("\nPASS")
