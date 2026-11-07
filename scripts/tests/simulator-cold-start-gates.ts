#!/usr/bin/env bun
/**
 * Cold-start gates: what is usable before the chat list arrives (DITTO-2237).
 *
 * SIMULATOR_URL=http://127.0.0.1:4173 bun scripts/tests/simulator-cold-start-gates.ts
 *   COLD_VIEWPORTS=desktop,mobile
 *   COLD_RUNS=3                     runs per viewport (fresh browser context each)
 *   COLD_CPU=4                      CDP CPU throttle (1 = off)
 *   COLD_NETWORK=slow4g|off         CDP network profile for asset loading
 *   SIM_LATENCY=563                 ms per mocked API round trip (slow-4G RTT)
 *   SIM_SLOW=/chat-sidebar:8000     extra hold on matching API paths
 *   COLD_SCENARIO=large-account     simulator scenario (default: Maya's account)
 *   COLD_PATH=/                     start path (default "/chat"; "/" is Home,
 *                                  which has no mobile left-pane button)
 *   COLD_TRY_AT_MS=0                when > 0, the interaction check runs this
 *                                   long after the shell paints instead of
 *                                   as soon as the composer and pane allow it
 *   COLD_OUT=path.json              write every run's raw record here
 *
 * Every run starts from a NEW browser context: no HTTP cache, no storage, no
 * service worker (the simulator never registers one). An init script samples
 * after every paint (rAF → MessageChannel) and records the first time, on the
 * navigation clock, that each of these was true:
 *   - shell: the v2 app shell is painted
 *   - composerUsable: the chat composer textarea is visible, enabled, not
 *     inert and not under a busy/skeleton region
 *   - paneToggle: the control that opens the left pane is visible and enabled
 *   - paneContent: the left pane's own navigation (New chat) is rendered
 *     (desktop: the panel header in place; mobile: the open app menu)
 *   - chatsLoaded: the chat list request has answered AND a chat row is drawn
 *
 * Then, while the chat list is still held (SIM_SLOW), it types a draft into
 * the composer and opens the left pane, and records whether each worked. After
 * the list lands it checks the draft is still in the composer, untouched.
 *
 * A run FAILS when the composer or the pane was not usable before the chat
 * list answered. Exit code 1 when any run fails.
 */
import { type BrowserContext, chromium, type Page } from "playwright"
import { writeFileSync } from "node:fs"

const BASE = process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173"
const VIEWPORTS = (process.env.COLD_VIEWPORTS ?? "desktop,mobile")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean)
const RUNS = Number(process.env.COLD_RUNS ?? "3")
const CPU = Number(process.env.COLD_CPU ?? "4")
const NETWORK = process.env.COLD_NETWORK ?? "slow4g"
const LATENCY = process.env.SIM_LATENCY ?? "563"
const SLOW = process.env.SIM_SLOW ?? "/chat-sidebar:8000"
const SCENARIO = process.env.COLD_SCENARIO ?? ""
// Where the cold load starts. Defaults to "/chat": the left-pane check needs
// the pane's own controls, and Home hides the mobile sidebar button by design
// (#3887, the header's Home menu replaces it), so a Home run cannot open the
// pane on mobile whatever loads. COLD_PATH=/ measures Home; read only its
// composer column on mobile.
const START_PATH = process.env.COLD_PATH ?? "/chat"
const TRY_AT_MS = Number(process.env.COLD_TRY_AT_MS ?? "0")
const OUT = process.env.COLD_OUT
const SIZES: Record<string, { width: number; height: number }> = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
}
// The chat composer, or Home's own input when the app opens on Home (the
// default surface since DITTO-2332).
const COMPOSER =
  "textarea[data-testid='chat-composer-textarea'], textarea#home-chat-input"
const DRAFT = "typed before the chat list arrived"

// Chrome DevTools "Slow 4G": 562.5 ms RTT, 1.44 Mbps down, 675 kbps up.
const SLOW_4G = {
  offline: false,
  latency: 562.5,
  downloadThroughput: (1.44 * 1024 * 1024) / 8,
  uploadThroughput: (675 * 1024) / 8,
}

type Marks = Partial<
  Record<
    | "shell"
    | "composerUsable"
    | "paneToggle"
    | "paneContent"
    | "chatRow"
    | "chatsAnswered",
    number
  >
>

declare global {
  interface Window {
    __coldMarks?: Marks
    __coldMarkNow?: () => void
  }
}

/** Runs in the page before any app code. */
function installSampler() {
  const marks: Marks = {}
  window.__coldMarks = marks
  const visible = (el: Element | null): el is HTMLElement => {
    if (!(el instanceof HTMLElement)) return false
    if (el.closest("[inert], [aria-busy='true']")) return false
    const r = el.getBoundingClientRect()
    if (r.width < 2 || r.height < 2) return false
    const style = getComputedStyle(el)
    return style.visibility !== "hidden" && style.display !== "none"
  }
  const mark = (name: keyof Marks, ok: boolean) => {
    if (ok && marks[name] === undefined) marks[name] = performance.now()
  }
  const paneToggle = () =>
    document.querySelector(
      ".shell-sidebar-toggle, [aria-label='Open app menu']"
    )
  const sample = () => {
    mark("shell", !!document.querySelector("[data-app-shell='v2']"))
    const composer = document.querySelector(
      "textarea[data-testid='chat-composer-textarea'], textarea#home-chat-input"
    ) as HTMLTextAreaElement | null
    mark(
      "composerUsable",
      visible(composer) && !composer.disabled && !composer.readOnly
    )
    const toggle = paneToggle() as HTMLButtonElement | null
    mark("paneToggle", visible(toggle) && !toggle.disabled)
    // The pane's own chrome: the desktop panel header's search button, or any
    // button in the open mobile app menu (outside a busy/skeleton region).
    const newChat = document.querySelector(
      "#desktop-context-pane .studio-panel-search, #mobile-sidebar button"
    )
    mark("paneContent", visible(newChat ?? null))
    mark(
      "chatRow",
      visible(
        document.querySelector("[data-chat-row-id], [data-chat-thread-id]")
      )
    )
    // The list itself, not its /counts, /unread or /items/* companions.
    const answered = (window.__dittoSimRequests ?? []).find(
      (r) => /\/chat-sidebar(\?|$)/.test(r.path) && r.end !== undefined
    )
    if (answered && marks.chatsAnswered === undefined)
      marks.chatsAnswered = answered.end
  }
  window.__coldMarkNow = sample
  const channel = new MessageChannel()
  channel.port1.onmessage = sample
  const loop = () => {
    channel.port2.postMessage(0)
    requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
}

async function throttle(context: BrowserContext, page: Page) {
  const cdp = await context.newCDPSession(page)
  if (CPU > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU })
  if (NETWORK === "slow4g") {
    await cdp.send("Network.enable")
    await cdp.send("Network.emulateNetworkConditions", SLOW_4G)
  }
}

interface RunResult {
  viewport: string
  run: number
  firstPaint?: number
  marks: Marks
  composerTyped: boolean
  composerTypedAt?: number
  paneOpened: boolean
  paneOpenedAt?: number
  triedBeforeChats: boolean
  draftAfterChats: string | null
  chatRequests: { path: string; start: number; end?: number }[]
  /** Script/style downloads on the navigation clock (largest first). */
  resources: { name: string; start: number; end: number; bytes: number }[]
  pass: boolean
  reasons: string[]
}

async function oneRun(
  browser: Awaited<ReturnType<typeof chromium.launch>>,
  viewport: string,
  run: number
): Promise<RunResult> {
  const context = await browser.newContext({ viewport: SIZES[viewport] })
  await context.addInitScript(installSampler)
  const page = await context.newPage()
  await throttle(context, page)
  const query = new URLSearchParams({ simLatency: LATENCY, simSlow: SLOW })
  if (SCENARIO) query.set("scenario", SCENARIO)
  await page.goto(`${BASE}${START_PATH}?${query}`, { waitUntil: "commit" })

  // Wait for the earliest moment the probe should act: both controls usable,
  // or the chat list answered (whichever first), or TRY_AT_MS after shell.
  await page.waitForFunction(() => !!window.__coldMarks?.shell, undefined, {
    timeout: 180_000,
    polling: 50,
  })
  if (TRY_AT_MS > 0) {
    await page.waitForTimeout(TRY_AT_MS)
  } else {
    await page.waitForFunction(
      () => {
        const m = window.__coldMarks ?? {}
        return (
          (m.composerUsable !== undefined && m.paneToggle !== undefined) ||
          m.chatsAnswered !== undefined
        )
      },
      undefined,
      { timeout: 180_000, polling: 50 }
    )
  }
  const chatsAnsweredBeforeTry = await page.evaluate(
    () => window.__coldMarks?.chatsAnswered !== undefined
  )

  // Type into the composer if it is there and enabled right now.
  let composerTyped = false
  let composerTypedAt: number | undefined
  const textarea = page.locator(COMPOSER)
  if (
    (await textarea.count()) > 0 &&
    (await textarea.first().isVisible()) &&
    (await textarea.first().isEnabled())
  ) {
    try {
      await textarea.first().click({ timeout: 2_000 })
      await textarea.first().pressSequentially(DRAFT, { delay: 5 })
      composerTyped = (await textarea.first().inputValue()).includes(DRAFT)
      composerTypedAt = await page.evaluate(() => performance.now())
    } catch {
      composerTyped = false
    }
  }

  // Open the left pane.
  let paneOpened = false
  let paneOpenedAt: number | undefined
  if (viewport === "desktop") {
    // The desktop pane starts expanded; usable means its own controls render.
    paneOpened = await page.evaluate(() => {
      window.__coldMarkNow?.()
      return window.__coldMarks?.paneContent !== undefined
    })
    if (!paneOpened) {
      const toggle = page.locator(".shell-sidebar-toggle")
      if (
        (await toggle.count()) > 0 &&
        (await toggle.getAttribute("aria-expanded")) !== "true"
      ) {
        await toggle.click({ timeout: 2_000 }).catch(() => {})
        await page.waitForTimeout(300)
      }
      paneOpened = await page.evaluate(() => {
        window.__coldMarkNow?.()
        return window.__coldMarks?.paneContent !== undefined
      })
    }
  } else {
    const opener = page.locator("[aria-label='Open app menu']")
    if ((await opener.count()) > 0 && (await opener.first().isVisible())) {
      await opener
        .first()
        .click({ timeout: 2_000 })
        .catch(() => {})
      await page
        .waitForFunction(
          () => {
            window.__coldMarkNow?.()
            return window.__coldMarks?.paneContent !== undefined
          },
          undefined,
          { timeout: 2_000, polling: 50 }
        )
        .catch(() => {})
    }
    paneOpened = await page.evaluate(
      () => window.__coldMarks?.paneContent !== undefined
    )
  }
  if (paneOpened)
    paneOpenedAt = await page.evaluate(() => window.__coldMarks?.paneContent)
  const triedBeforeChats =
    !chatsAnsweredBeforeTry &&
    (await page.evaluate(() => window.__coldMarks?.chatsAnswered === undefined))

  // Close the mobile pane again so the composer is reachable, then wait for
  // the chat list and check the draft survived it.
  if (viewport === "mobile" && paneOpened) {
    await page.keyboard.press("Escape").catch(() => {})
    await page.waitForTimeout(300)
  }
  await page.waitForFunction(
    () => window.__coldMarks?.chatsAnswered !== undefined,
    undefined,
    { timeout: 180_000, polling: 100 }
  )
  await page.waitForTimeout(1_500)
  const draftAfterChats =
    (await textarea.count()) > 0 ? await textarea.first().inputValue() : null

  const firstPaint = await page.evaluate(
    () =>
      performance
        .getEntriesByType("paint")
        .find((e) => e.name === "first-contentful-paint")?.startTime
  )
  const marks = (await page.evaluate(() => window.__coldMarks)) ?? {}
  const chatRequests = await page.evaluate(() =>
    (window.__dittoSimRequests ?? [])
      .filter((r) => /\/chat-sidebar(\?|$)/.test(r.path))
      .map((r) => ({ path: r.path, start: r.start, end: r.end }))
  )
  const resources = await page.evaluate(() =>
    (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
      .filter((e) => /\.(js|css)(\?|$)/.test(e.name))
      .map((e) => ({
        name: e.name.replace(/^.*\/assets\//, ""),
        start: Math.round(e.startTime),
        end: Math.round(e.responseEnd),
        bytes: e.encodedBodySize,
      }))
  )
  await context.close()

  const reasons: string[] = []
  const answered = marks.chatsAnswered ?? Infinity
  if (!(marks.composerUsable! < answered))
    reasons.push("composer not usable before the chat list answered")
  const paneAt = viewport === "desktop" ? marks.paneContent : marks.paneToggle
  if (!(paneAt! < answered))
    reasons.push("left pane not usable before the chat list answered")
  if (!triedBeforeChats)
    reasons.push("interaction check ran after the chat list answered")
  else {
    if (!composerTyped) reasons.push("typing into the composer failed")
    if (!paneOpened) reasons.push("opening the left pane failed")
  }
  if (composerTyped && !(draftAfterChats ?? "").includes(DRAFT))
    reasons.push(
      `draft lost when chats arrived (now ${JSON.stringify(draftAfterChats)})`
    )
  return {
    viewport,
    run,
    firstPaint,
    marks,
    composerTyped,
    composerTypedAt,
    paneOpened,
    paneOpenedAt,
    triedBeforeChats,
    draftAfterChats,
    chatRequests,
    resources,
    pass: reasons.length === 0,
    reasons,
  }
}

const fmt = (v: number | undefined) =>
  v === undefined ? "—" : `${Math.round(v)}`
const median = (xs: (number | undefined)[]) => {
  const v = xs.filter((x): x is number => x !== undefined).sort((a, b) => a - b)
  if (v.length === 0) return undefined
  const mid = Math.floor(v.length / 2)
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2
}

const browser = await chromium.launch()
const results: RunResult[] = []
try {
  for (const viewport of VIEWPORTS) {
    for (let run = 1; run <= RUNS; run++) {
      const result = await oneRun(browser, viewport, run)
      results.push(result)
      const m = result.marks
      console.log(
        `${viewport} #${run} ${result.pass ? "PASS" : "FAIL"} fcp=${fmt(result.firstPaint)} shell=${fmt(m.shell)} composer=${fmt(m.composerUsable)} paneToggle=${fmt(m.paneToggle)} paneContent=${fmt(m.paneContent)} chatsAnswered=${fmt(m.chatsAnswered)} chatRow=${fmt(m.chatRow)} typed=${result.composerTyped} paneOpened=${result.paneOpened} draftKept=${(result.draftAfterChats ?? "").includes(DRAFT)}${result.reasons.length ? ` :: ${result.reasons.join("; ")}` : ""}`
      )
    }
  }
} finally {
  await browser.close()
}

console.log(
  `\nconfig: path=${START_PATH} scenario=${SCENARIO || "default"} cpu=${CPU}x network=${NETWORK} simLatency=${LATENCY} simSlow=${SLOW} runs=${RUNS}`
)
console.log(
  "| viewport | FCP | shell | composer usable | pane usable | chats answered | chat row | typed before chats | pane opened before chats | draft kept |"
)
console.log("|---|---|---|---|---|---|---|---|---|---|")
for (const viewport of VIEWPORTS) {
  const rs = results.filter((r) => r.viewport === viewport)
  const pane = (r: RunResult) =>
    viewport === "desktop" ? r.marks.paneContent : r.paneOpenedAt
  console.log(
    `| ${viewport} | ${fmt(median(rs.map((r) => r.firstPaint)))} | ${fmt(median(rs.map((r) => r.marks.shell)))} | ${fmt(median(rs.map((r) => r.marks.composerUsable)))} | ${fmt(median(rs.map(pane)))} | ${fmt(median(rs.map((r) => r.marks.chatsAnswered)))} | ${fmt(median(rs.map((r) => r.marks.chatRow)))} | ${rs.filter((r) => r.composerTyped && r.triedBeforeChats).length}/${rs.length} | ${rs.filter((r) => r.paneOpened && r.triedBeforeChats).length}/${rs.length} | ${rs.filter((r) => (r.draftAfterChats ?? "").includes(DRAFT)).length}/${rs.length} |`
  )
}
if (OUT) writeFileSync(OUT, JSON.stringify(results, null, 2))
const failed = results.filter((r) => !r.pass).length
console.log(`\nruns=${results.length} failed=${failed}`)
process.exit(failed > 0 ? 1 : 0)
