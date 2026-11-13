#!/usr/bin/env bun
/**
 * Main's connect greeting ("Hey, I'm Ditto" + "Connect an app") must stay
 * reachable at every viewport height (DITTO-2571), and its Slack tile must
 * draw the bundled Slack mark (DITTO-2572).
 *
 * The greeting renders in two places:
 *
 * - `main-thread`: Main's own empty thread, directly in the chat scroller.
 * - `home-draft`: Home → "Open a full chat" opens a Main draft, which renders
 *   inside HomeSurface's `section.home-surface`. There `.thread-zero` was a
 *   shrinking flex item, so once the greeting was taller than the surface it
 *   was clipped by `.thread-zero-compact { overflow: hidden }` and the surface
 *   had nothing left to scroll: the last tiles, "More apps" and the starter
 *   chips sat out of reach above the composer.
 *
 * On `?scenario=empty` (no connected apps, so Main greets to connect) with
 * `chat_onboarding` and `chat_connectors` on, each surface is measured at
 * every viewport: the greeting's own scroller is wheeled end to end with the
 * pointer over it, and every tile, "More apps" and every starter chip must at
 * some point be fully visible — inside the viewport, above the composer, not
 * clipped by any ancestor with non-visible overflow, and the topmost element
 * at its centre. The app-free first task must be the primary starter, with
 * the setup disclosure and both setup links below it and not drawn like it
 * (DITTO-2223). It fails closed: a missing greeting, scroller, composer,
 * tile or chip, the wrong surface, or a wheel that did not move an
 * overflowing scroller is a failure, never a skipped row.
 *
 * Run against `bun run simulator --host 127.0.0.1 --port 3001` (or set
 * SIMULATOR_URL). Screenshots land in artifacts/welcome-connect/.
 */
import { mkdir } from "node:fs/promises"
import { chromium, type Page } from "playwright"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001").replace(
  /\/$/,
  ""
)
const OUT = process.env.WELCOME_ARTIFACTS ?? "artifacts/welcome-connect"
await mkdir(OUT, { recursive: true })

const VIEWPORTS = [
  { width: 800, height: 1020 },
  { width: 800, height: 800 },
  { width: 800, height: 640 },
  { width: 800, height: 520 },
  { width: 600, height: 700 },
  { width: 1280, height: 720 },
  { width: 1280, height: 600 },
  { width: 1440, height: 900 },
]
const PHONE_VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 390, height: 600 },
]

type Surface = "main-thread" | "home-draft"
type Viewport = { width: number; height: number }

const browser = await chromium.launch({ headless: true })
const failures: string[] = []
const pageIssues: string[] = []
let measured = 0
let expected = 0

type Sim = {
  setFlags: (flags: Record<string, boolean>) => Promise<void>
  openMainThread: () => void
}

async function freshPage(viewport: Viewport): Promise<Page> {
  const context = await browser.newContext({ viewport })
  const page = await context.newPage()
  page.on("pageerror", (error) =>
    pageIssues.push(`pageerror: ${error.message}`)
  )
  page.on("console", (message) => {
    if (message.text().includes("[REGRESSION] #main-content remounted"))
      pageIssues.push(message.text())
  })
  await page.goto(`${BASE}/?scenario=empty`, { waitUntil: "domcontentloaded" })
  await page.waitForSelector("#main-content", { timeout: 30_000 })
  // The connect greeting's own flags are switched on explicitly, so the probe
  // cannot pass on a build where the greeting simply never renders.
  const ok = await page.evaluate(async () => {
    const sim = (window as unknown as { __dittoSimulator?: Sim })
      .__dittoSimulator
    if (!sim) return false
    await sim.setFlags({ chat_onboarding: true, chat_connectors: true })
    return true
  })
  if (!ok) throw new Error("window.__dittoSimulator is missing")
  // The empty account has not accepted the Terms, so the welcome sheet opens.
  // Accept and start chatting; nothing may cover the greeting.
  const welcome = page.getByTestId("welcome-modal")
  await welcome.waitFor({ timeout: 10_000 }).catch(() => undefined)
  if (await welcome.isVisible().catch(() => false)) {
    await page.locator("#welcome-consent").check()
    await page.getByTestId("welcome-start-chatting").click()
    await welcome.waitFor({ state: "hidden", timeout: 10_000 })
  }
  return page
}

async function openSurface(page: Page, surface: Surface) {
  if (surface === "main-thread") {
    await page.evaluate(() =>
      (
        window as unknown as { __dittoSimulator: Sim }
      ).__dittoSimulator.openMainThread()
    )
  } else {
    await page.getByRole("button", { name: "Open your home" }).first().click()
    await page
      .getByText("A place for everything taking shape.")
      .waitFor({ timeout: 15_000 })
    await page
      .getByRole("button", { name: /Open a full chat/ })
      .first()
      .click()
  }
  await page.waitForSelector("[data-chat-onboarding-apps]", {
    timeout: 20_000,
  })
  // The app-free task is available before optional connection setup. Open
  // the disclosure as a person would before measuring its hidden tiles.
  const disclosure = page.locator("details[data-chat-onboarding-apps]")
  if ((await disclosure.getAttribute("open")) !== null)
    throw new Error(`${surface}: optional app setup must start collapsed`)
  await page.getByRole("button", { name: "Plan tomorrow morning" }).waitFor()
  await disclosure.locator("summary").click()
  if ((await disclosure.getAttribute("open")) === null)
    throw new Error(`${surface}: optional app setup did not open`)
  // Tiles and chips settle after the connector catalog answers.
  await page.waitForTimeout(1_200)
  if (await page.locator('[role="dialog"]:visible').count())
    throw new Error(`${surface}: a dialog covers the greeting`)
}

/** Which surface rendered the greeting, read from the DOM. */
const renderedSurface = (page: Page) =>
  page.evaluate(() => {
    const zero = document.querySelector(".thread-zero")
    if (!zero) return "none"
    return zero.parentElement?.matches("section.home-surface")
      ? "home-draft"
      : zero.closest(".messages-scroll-view")
        ? "main-thread"
        : "other"
  })

/** Fraction of each target's box that is visible right now. */
function visibility(page: Page) {
  return page.evaluate(() => {
    const composer =
      document
        .querySelector('[data-testid="chat-composer-textarea"]')
        ?.closest("form") ??
      document.querySelector('[data-testid="chat-composer-textarea"]')
    const tiles = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-chat-onboarding-apps] [data-testid="chat-app-connections"] .grid > *'
      )
    )
    const chips = Array.from(
      document.querySelectorAll<HTMLElement>(
        // The starters, then the optional setup links (More apps, Use Ditto
        // in ChatGPT or Claude) that follow them in their own group.
        ".thread-zero .chat-starters button, .thread-zero .thread-zero-optional-links button"
      )
    )
    type Box = { top: number; bottom: number; left: number; right: number }
    const intersect = (a: Box, b: Box): Box => ({
      top: Math.max(a.top, b.top),
      bottom: Math.min(a.bottom, b.bottom),
      left: Math.max(a.left, b.left),
      right: Math.min(a.right, b.right),
    })
    const composerTop = composer
      ? composer.getBoundingClientRect().top
      : Number.NaN
    const measure = (el: HTMLElement) => {
      const rect = el.getBoundingClientRect()
      const area = rect.width * rect.height
      if (!area) return 0
      let clip: Box = {
        top: 0,
        bottom: Math.min(window.innerHeight, composerTop),
        left: 0,
        right: window.innerWidth,
      }
      for (let node = el.parentElement; node; node = node.parentElement) {
        const style = getComputedStyle(node)
        if (style.overflowX !== "visible" || style.overflowY !== "visible")
          clip = intersect(clip, node.getBoundingClientRect())
      }
      const seen = intersect(clip, rect)
      const w = Math.max(0, seen.right - seen.left)
      const h = Math.max(0, seen.bottom - seen.top)
      if (!w || !h) return 0
      // Something painted over the target (a sheet, the composer) does not
      // count as visible however the boxes intersect.
      const hit = document.elementFromPoint(
        (seen.left + seen.right) / 2,
        (seen.top + seen.bottom) / 2
      )
      if (!hit || !el.contains(hit)) return 0
      return (w * h) / area
    }
    const slack = tiles.find((tile) => /slack/i.test(tile.textContent ?? ""))
    return {
      hasComposer: !!composer,
      slackMark: !!slack?.querySelector('path[fill="#36C5F0"]'),
      targets: [
        ...tiles.map((el, i) => ({
          label: `tile:${el.querySelector(".text-sm.font-medium")?.textContent?.trim() || i}`,
          fraction: measure(el),
        })),
        ...chips.map((el, i) => ({
          label: `chip:${(el.textContent ?? "").trim() || i}`,
          fraction: measure(el),
        })),
      ],
      tiles: tiles.length,
      chips: chips.length,
    }
  })
}

/** The greeting's own scroller: its nearest ancestor that can scroll. */
const SCROLLER_JS = `(() => {
  for (let n = document.querySelector(".thread-zero")?.parentElement; n; n = n.parentElement) {
    const o = getComputedStyle(n).overflowY
    if (o === "auto" || o === "scroll") return n
  }
  return null
})()`

async function measureAt(page: Page, surface: Surface, viewport: Viewport) {
  const name = `${surface} ${viewport.width}x${viewport.height}`
  await page.setViewportSize(viewport)
  await page.waitForTimeout(500)
  const local: string[] = []
  const actual = await renderedSurface(page)
  if (actual !== surface)
    local.push(`wrong-surface: expected ${surface}, rendered ${actual}`)
  const best = new Map<string, number>()
  let snapshot = await visibility(page)
  if (!snapshot.hasComposer) local.push("no-composer: composer missing")
  if (snapshot.tiles < 5)
    local.push(`coverage: expected 5 connect tiles, saw ${snapshot.tiles}`)
  // The first task, More apps and Use Ditto in ChatGPT or Claude.
  if (snapshot.chips < 3)
    local.push(
      `coverage: expected 3 starter and setup chips, saw ${snapshot.chips}`
    )

  const feed = await page.evaluate((js) => {
    const scroller = (0, eval)(js) as HTMLElement | null
    if (!scroller) return null
    const composer = document
      .querySelector('[data-testid="chat-composer-textarea"]')
      ?.closest("form")
    const r = scroller.getBoundingClientRect()
    const bottom = Math.min(
      r.bottom,
      window.innerHeight,
      composer?.getBoundingClientRect().top ?? Infinity
    )
    return {
      x: r.left + r.width / 2,
      y: (Math.max(r.top, 0) + bottom) / 2,
      scrollable: scroller.scrollHeight - scroller.clientHeight,
      label: scroller.className.toString().slice(0, 60),
    }
  }, SCROLLER_JS)
  if (!feed) local.push("no-scroller: .thread-zero has no scrolling ancestor")
  const scrollTop = () =>
    page.evaluate(
      (js) => ((0, eval)(js) as HTMLElement | null)?.scrollTop ?? Number.NaN,
      SCROLLER_JS
    )
  const sample = async () => {
    snapshot = await visibility(page)
    for (const target of snapshot.targets)
      best.set(
        target.label,
        Math.max(best.get(target.label) ?? 0, target.fraction)
      )
  }
  // Wheel the way a person would: pointer over the visible middle of the
  // greeting's scroller, all the way up, then all the way down.
  await page.mouse.move(feed?.x ?? viewport.width / 2, feed?.y ?? 200)
  await sample()
  let minTop = await scrollTop()
  let maxTop = minTop
  for (const [steps, delta] of [
    [30, -120],
    [60, 120],
  ] as const) {
    for (let i = 0; i < steps; i++) {
      await page.mouse.wheel(0, delta)
      await page.waitForTimeout(40)
      await sample()
      const top = await scrollTop()
      minTop = Math.min(minTop, top)
      maxTop = Math.max(maxTop, top)
    }
  }
  // Prove the wheel reached the scroller: with overflow, the position must
  // have travelled (nearly) its whole range. Otherwise "unreachable" would
  // only describe where the pointer happened to be.
  if (feed && feed.scrollable > 2 && maxTop - minTop < feed.scrollable - 2)
    local.push(
      `no-scroll: wheel moved ${Math.round(maxTop - minTop)}px of ${feed.scrollable}px`
    )

  const targets = [...best.entries()].map(([label, value]) => ({
    label,
    best: Math.round(value * 1000) / 1000,
  }))
  for (const target of targets)
    if (target.best < 0.98)
      local.push(
        `unreachable: ${target.label} at best ${Math.round(target.best * 100)}% visible`
      )
  if (!snapshot.slackMark)
    local.push("slack-mark: Slack tile does not draw the bundled Slack logo")
  // Hierarchy (DITTO-2223): the app-free task is the one primary action and
  // optional setup sits below it, drawn as quiet text actions. Positions are
  // compared to each other, so the scroll offset does not matter.
  const order = await page.evaluate(() => {
    const task = document.querySelector<HTMLElement>(
      ".thread-zero .chat-starters [data-primary-starter]"
    )
    const links = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".thread-zero .thread-zero-optional-links button"
      )
    )
    const summary = document.querySelector<HTMLElement>(
      ".thread-zero [data-chat-onboarding-apps] > summary"
    )
    if (!task) return { problems: ["no primary task starter"] }
    const taskRect = task.getBoundingClientRect()
    const taskBg = getComputedStyle(task).backgroundColor
    const problems: string[] = []
    if (links.length !== 2)
      problems.push(`expected 2 setup links, saw ${links.length}`)
    for (const el of [summary, ...links]) {
      if (!el) {
        problems.push("optional setup disclosure missing")
        continue
      }
      const label = (el.textContent ?? "").trim()
      if (el.getBoundingClientRect().top < taskRect.bottom - 0.5)
        problems.push(`"${label}" is not below the first task`)
    }
    for (const link of links) {
      const bg = getComputedStyle(link).backgroundColor
      if (bg === taskBg)
        problems.push(
          `"${(link.textContent ?? "").trim()}" is drawn like the first task`
        )
    }
    return { problems }
  })
  for (const problem of order.problems) local.push(`hierarchy: ${problem}`)
  await page.screenshot({
    path: `${OUT}/${surface}-${viewport.width}x${viewport.height}.png`,
  })
  measured++
  console.log(
    `${local.length ? "FAIL" : "PASS"} ${name} scroller=${feed?.label ?? "-"} overflow=${feed?.scrollable ?? "-"} tiles=${snapshot.tiles} chips=${snapshot.chips} slackMark=${snapshot.slackMark}`
  )
  for (const target of targets)
    if (target.best < 0.98)
      console.log(`    BAD ${target.label} ${target.best}`)
  for (const failure of local) failures.push(`${name}: ${failure}`)
}

for (const surface of ["main-thread", "home-draft"] as const) {
  // Home's entry point lives in the desktop sidebar: open each surface at a
  // wide viewport, then sweep the sizes on the same page.
  const page = await freshPage({ width: 1280, height: 900 })
  await openSurface(page, surface)
  const sizes =
    surface === "main-thread" ? [...VIEWPORTS, ...PHONE_VIEWPORTS] : VIEWPORTS
  expected += sizes.length
  for (const viewport of sizes) await measureAt(page, surface, viewport)
  await page.context().close()
}

await browser.close()
console.log(
  `measured: ${measured}/${expected}  failures: ${failures.length}  page issues: ${pageIssues.length}`
)
// A page error or a #main-content remount fails the run even when every
// target was reachable: the geometry was measured on a page that misbehaved.
if (measured !== expected || failures.length || pageIssues.length) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  for (const issue of pageIssues) console.error(`FAIL page issue: ${issue}`)
  process.exit(1)
}
console.log("welcome connect layout: every tile and chip reachable")
