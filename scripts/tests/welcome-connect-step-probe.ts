#!/usr/bin/env bun
/**
 * DITTO-2140: a brand-new account's first screen ("Meet Ditto", the welcome
 * modal) must never leave a button that does nothing.
 *
 * Every press is judged by what a person would SEE within a few seconds:
 * the modal closes, or something inside the modal tells them why it cannot
 * (an alert that is actually on screen and not covered), or the consent box
 * scrolls into view. A press with none of those is a NO-OP and fails.
 *
 * Simulator (default; safe on a Boat VM, no credentials):
 *   SIMULATOR_URL=http://127.0.0.1:3001 bun scripts/tests/welcome-connect-step-probe.ts
 *
 * Hosted preview with minted test accounts (adds the network cases: the
 * consent requests aborted, hung forever, and the browser offline). Run it on
 * a workstation, never on a VM: it takes a preview password.
 *   PREVIEW_URL=https://pr-N-app.heyditto.ai QA_SCOPE=prN QA_PASSWORD=... \
 *   QA_HANDLES=new-a,new-b,... bun scripts/tests/welcome-connect-step-probe.ts
 *
 * Every case that ticks the consent box uses up one fresh account (accepting
 * the terms is permanent): QA_HANDLES needs 10 handles for both viewports.
 * Exit code 1 when any case is a no-op; the table on stdout is the evidence.
 */
import { mkdir } from "node:fs/promises"
import { type Browser, chromium, type Page } from "playwright"

const PREVIEW = process.env.PREVIEW_URL?.trim().replace(/\/$/, "")
const BASE =
  PREVIEW ??
  (process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001").replace(/\/$/, "")
const OUT = process.env.PROBE_ARTIFACTS ?? "artifacts/welcome-connect-probe"
const FEEDBACK_MS = Number(process.env.PROBE_FEEDBACK_MS ?? 4_000)
// A hung request may only be reported after the app's own deadline.
const NETWORK_FEEDBACK_MS = Number(
  process.env.PROBE_NETWORK_FEEDBACK_MS ?? 30_000
)
await mkdir(OUT, { recursive: true })

const VIEWPORTS = {
  desktop: { viewport: { width: 1280, height: 800 }, isMobile: false },
  mobile: { viewport: { width: 390, height: 844 }, isMobile: true },
} as const
type ViewportName = keyof typeof VIEWPORTS
type Network = "ok" | "abort" | "hang" | "offline"
type Case = {
  button: "connect" | "start"
  consent: boolean
  network: Network
}

const ALL_CASES: Case[] = [
  { button: "connect", consent: false, network: "ok" },
  { button: "start", consent: false, network: "ok" },
  { button: "connect", consent: true, network: "ok" },
  { button: "start", consent: true, network: "ok" },
  // The simulator answers API calls inside the page, so only going offline
  // (which pauses the save mutation) reaches it; a preview also gets the
  // aborted and hung requests.
  { button: "connect", consent: true, network: "offline" },
  ...(PREVIEW
    ? ([
        { button: "connect", consent: true, network: "abort" },
        { button: "connect", consent: true, network: "hang" },
      ] satisfies Case[])
    : []),
]
// PROBE_CASES=unticked:ok,ticked:hang narrows a run (handy when fresh
// preview accounts are scarce); by default every case runs.
const only = (process.env.PROBE_CASES ?? "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean)
const KNOWN_CASES = new Set(
  ALL_CASES.map((c) => `${c.consent ? "ticked" : "unticked"}:${c.network}`)
)
const unknown = only.filter((value) => !KNOWN_CASES.has(value))
if (unknown.length)
  throw new Error(
    `PROBE_CASES has unknown case(s) ${unknown.join(", ")}; known: ${[...KNOWN_CASES].join(", ")}`
  )
const CASES = only.length
  ? ALL_CASES.filter((c) =>
      only.includes(`${c.consent ? "ticked" : "unticked"}:${c.network}`)
    )
  : ALL_CASES

// The two writes the welcome modal makes when a person agrees.
const CONSENT_REQUESTS =
  /\/api\/v2\/terms-of-service\/accept|\/api\/v5\/user-acknowledgements/

type Result = {
  viewport: ViewportName
  button: string
  consent: string
  network: Network
  outcome: string
  ok: boolean
  hosts: string[]
}
const results: Result[] = []
const handles = (process.env.QA_HANDLES ?? "")
  .split(",")
  .map((h) => h.trim())
  .filter(Boolean)
let handleIndex = 0

/** Only agreeing to the terms uses an account up; an unticked press does not. */
async function signIn(page: Page, consumes: boolean) {
  const handle = handles[handleIndex]
  if (consumes) handleIndex++
  if (!handle) throw new Error("QA_HANDLES ran out of fresh accounts")
  const scope = process.env.QA_SCOPE
  const password = process.env.QA_PASSWORD
  if (!scope || !password)
    throw new Error("QA_SCOPE and QA_PASSWORD are required")
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" })
  await page.fill(
    'input[type="email"]',
    `${scope}-${handle}@preview-test.heyditto.ai`
  )
  await page.fill('input[type="password"]', password)
  await page.click('button:has-text("Sign In")')
  return handle
}

const modal = (page: Page) => page.getByTestId("welcome-modal")
// Chat-first onboarding (chat_onboarding) shows one Continue in place of
// Connect apps + Start chatting; it then stands in for both.
const buttonFor = (page: Page, which: Case["button"]) =>
  modal(page)
    .getByTestId(
      which === "connect" ? "welcome-connect-apps" : "welcome-start-chatting"
    )
    .or(modal(page).getByTestId("welcome-continue"))
    .first()

/** Something inside the modal that a person can actually see and read. */
async function visibleFeedback(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const dialog = document.querySelector('[data-testid="welcome-modal"]')
    if (!dialog) return null
    const consent = dialog.querySelector<HTMLInputElement>("#welcome-consent")
    const onScreen = (element: Element) => {
      const rect = element.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return false
      const x = Math.min(
        window.innerWidth - 1,
        Math.max(0, rect.left + rect.width / 2)
      )
      const y = Math.min(
        window.innerHeight - 1,
        Math.max(0, rect.top + rect.height / 2)
      )
      const hit = document.elementFromPoint(x, y)
      return !!hit && (element === hit || element.contains(hit))
    }
    for (const alert of Array.from(dialog.querySelectorAll('[role="alert"]'))) {
      const text = (alert as HTMLElement).innerText.trim()
      if (text && onScreen(alert)) return `alert: ${text.slice(0, 120)}`
    }
    // Toasts land in the notification peek; count one only if it is really on
    // top (a modal backdrop can cover it).
    for (const peek of Array.from(
      document.querySelectorAll(".top-drawer-peek, [data-notification-peek]")
    )) {
      const text = (peek as HTMLElement).innerText.trim()
      if (text && onScreen(peek)) return `toast: ${text.slice(0, 120)}`
    }
    if (
      consent &&
      document.activeElement === consent &&
      onScreen(consent.closest("label") ?? consent)
    )
      return "consent box scrolled into view and focused"
    return null
  })
}

async function consentOnScreen(page: Page) {
  return page.evaluate(() => {
    const label = document.querySelector('label[for="welcome-consent"]')
    if (!label) return false
    // The modal body scrolls, so a box inside the window rect can still be
    // clipped away: ask what is actually painted at its centre.
    const rect = label.getBoundingClientRect()
    if (rect.bottom <= 0 || rect.top >= window.innerHeight) return false
    const hit = document.elementFromPoint(
      rect.left + rect.width / 2,
      Math.min(window.innerHeight - 1, Math.max(0, rect.top + rect.height / 2))
    )
    return !!hit && label.contains(hit)
  })
}

async function stableBox(page: Page, target: ReturnType<typeof buttonFor>) {
  let previous = await target.boundingBox()
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(150)
    const next = await target.boundingBox()
    if (
      previous &&
      next &&
      Math.abs(previous.x - next.x) < 0.5 &&
      Math.abs(previous.y - next.y) < 0.5 &&
      Math.abs(previous.width - next.width) < 0.5
    )
      return next
    previous = next
  }
  throw new Error("the button never stopped moving")
}

async function runCase(browser: Browser, name: ViewportName, testCase: Case) {
  const options = VIEWPORTS[name]
  const context = await browser.newContext({
    viewport: options.viewport,
    isMobile: options.isMobile,
    hasTouch: options.isMobile,
    // The hosted app installs a service worker, and requests a worker makes
    // are invisible to page.route and context.setOffline: without this the
    // "aborted" and "hung" cases silently reach the real backend.
    serviceWorkers: "block",
  })
  const page = await context.newPage()
  const hosts = new Set<string>()
  page.on("request", (request) => {
    try {
      hosts.add(new URL(request.url()).host)
    } catch {
      // data: and blob: URLs have no host.
    }
  })
  const label = `${name}-${testCase.button}-${testCase.consent ? "agreed" : "unticked"}-${testCase.network}`
  let pressed = false
  const record = (outcome: string, ok: boolean) => {
    results.push({
      viewport: name,
      button:
        testCase.button === "connect"
          ? "Connect apps"
          : "Start chatting / Continue",
      consent: testCase.consent ? "ticked" : "unticked",
      network: testCase.network,
      outcome,
      ok,
      hosts: [...hosts].sort(),
    })
  }
  try {
    let account = "simulator ?scenario=empty"
    if (PREVIEW) account = await signIn(page, testCase.consent)
    else
      await page.goto(`${BASE}/?scenario=empty`, {
        waitUntil: "domcontentloaded",
      })
    await modal(page).waitFor({ state: "visible", timeout: 45_000 })
    const target = buttonFor(page, testCase.button)
    await target.waitFor({ state: "visible", timeout: 15_000 })
    const consentVisibleAtStart = await consentOnScreen(page)
    if (testCase.consent) {
      const box = page.locator("#welcome-consent")
      await box.scrollIntoViewIfNeeded()
      await page.waitForFunction(
        () =>
          !document.querySelector<HTMLInputElement>("#welcome-consent")
            ?.disabled,
        undefined,
        { timeout: 30_000 }
      )
      await box.check()
      // A person reads the box before pressing on; give the render that
      // follows the tick a moment, as they would, so the press is not judged
      // against a button that was about to enable.
      await target.evaluate(
        (element) =>
          new Promise<void>((resolve) => {
            const started = Date.now()
            const poll = () =>
              !(element as HTMLButtonElement).disabled ||
              Date.now() - started > 15_000
                ? resolve()
                : setTimeout(poll, 100)
            poll()
          })
      )
    }
    if (testCase.network === "abort")
      await page.route(CONSENT_REQUESTS, (route) =>
        route.abort("connectionrefused")
      )
    if (testCase.network === "hang")
      await page.route(CONSENT_REQUESTS, () => {})
    if (testCase.network === "offline") await context.setOffline(true)
    await page.screenshot({ path: `${OUT}/${label}-before.png` })

    // Press it the way a person does: a real pointer press at the button,
    // whether or not the element is disabled.
    // The dialog animates in and its footer changes height as the hint line
    // comes and goes, so wait for the button to stop moving, then check that
    // the point being pressed really is the button. A press that lands on
    // something else would make a no-op reading worthless.
    // A transient layer (the dialog's entrance, a header sheet) can sit over
    // the button for a moment; wait for it to clear as a person would, and
    // say what it was if it never does.
    let x = 0
    let y = 0
    let blocker = ""
    for (let attempt = 0; attempt < 20; attempt++) {
      const box = await stableBox(page, target)
      x = box.x + box.width / 2
      y = box.y + box.height / 2
      blocker = await target.evaluate(
        (element, point) => {
          const hit = document.elementFromPoint(point.x, point.y)
          if (hit && (hit === element || element.contains(hit))) return ""
          if (!hit) return "nothing"
          return hit.outerHTML.replace(/\s+/g, " ").slice(0, 160)
        },
        { x, y }
      )
      // A disabled button takes no pointer events, so the press lands on the
      // footer behind it. That IS what a person's press does; let it happen.
      if (
        !blocker ||
        (await target.evaluate((e) => (e as HTMLButtonElement).disabled))
      )
        break
      await page.waitForTimeout(250)
    }
    if (
      blocker &&
      !(await target.evaluate((e) => (e as HTMLButtonElement).disabled))
    )
      throw new Error(`the press point is covered by ${blocker}`)
    // Record where the press actually landed, so a no-op can be told apart
    // from a press the page never received.
    await page.evaluate(() => {
      const w = window as unknown as { __probeHits: string[] }
      w.__probeHits = []
      document.addEventListener(
        "click",
        (event) => {
          const target = event.target as Element | null
          w.__probeHits.push(
            target?.closest("[data-testid]")?.getAttribute("data-testid") ??
              target?.tagName ??
              "?"
          )
        },
        { capture: true }
      )
    })
    pressed = true
    if (options.isMobile) await page.touchscreen.tap(x, y)
    else await page.mouse.click(x, y)

    const deadline =
      Date.now() + (testCase.consent ? NETWORK_FEEDBACK_MS : FEEDBACK_MS)
    let outcome: string | null = null
    while (Date.now() < deadline) {
      if (
        !(await modal(page)
          .isVisible()
          .catch(() => false))
      ) {
        outcome = `modal closed → ${new URL(page.url()).pathname}`
        break
      }
      outcome = await visibleFeedback(page)
      if (outcome) break
      await page.waitForTimeout(250)
    }
    // Let scrolling and transitions settle so the screenshot shows the result.
    await page.waitForTimeout(600)
    await page.screenshot({ path: `${OUT}/${label}-after.png` })
    const hits = await page
      .evaluate(() =>
        (
          (window as unknown as { __probeHits?: string[] }).__probeHits ?? []
        ).join(",")
      )
      .catch(() => "")
    // Only diagnostic: does feedback arrive if we keep waiting?
    let late = ""
    if (!outcome) {
      const started = Date.now()
      while (Date.now() - started < 10_000) {
        const seen = await visibleFeedback(page)
        if (seen) {
          late = `${Math.round((Date.now() - started) / 1000) + Math.round((testCase.consent ? NETWORK_FEEDBACK_MS : FEEDBACK_MS) / 1000)}s`
          break
        }
        await page.waitForTimeout(250)
      }
    }
    const disabled = await target
      .evaluate((element) =>
        (element as HTMLButtonElement).disabled ? "disabled" : "enabled"
      )
      .catch(() => "gone")
    // A failure must also leave a way forward: the button can be pressed again.
    const retryable =
      testCase.network === "ok" ||
      outcome?.startsWith("modal closed") ||
      disabled === "enabled"
    record(
      outcome
        ? `${outcome}${retryable ? "" : " (but nothing can be pressed again)"}`
        : `NO-OP: nothing visible in ${Math.round((testCase.consent ? NETWORK_FEEDBACK_MS : FEEDBACK_MS) / 1000)}s (button ${disabled}; consent box ${consentVisibleAtStart ? "on" : "off"} screen; click reached ${hits || "nothing"}${late ? `; feedback appeared late: ${late}` : ""}) [${account}]`,
      !!outcome && !!retryable
    )
  } catch (error) {
    record(
      `ERROR${pressed ? "" : " before the press"}: ${(error as Error).message.split("\n")[0]}`,
      false
    )
  } finally {
    await context.close()
  }
}

const browser = await chromium.launch({ headless: true })
for (const name of Object.keys(VIEWPORTS) as ViewportName[]) {
  for (const testCase of CASES) await runCase(browser, name, testCase)
}
await browser.close()

console.log(`target: ${PREVIEW ? "preview " + BASE : "simulator " + BASE}`)
console.log("| viewport | button | consent | network | result | outcome |")
console.log("| --- | --- | --- | --- | --- | --- |")
for (const r of results)
  console.log(
    `| ${r.viewport} | ${r.button} | ${r.consent} | ${r.network} | ${r.ok ? "PASS" : "FAIL"} | ${r.outcome} |`
  )
if (PREVIEW) {
  const allHosts = [...new Set(results.flatMap((r) => r.hosts))].sort()
  console.log(`request hosts: ${allHosts.join(", ")}`)
}
if (results.length === 0) {
  console.log("cases=0: nothing was probed")
  process.exit(1)
}
const failed = results.filter((r) => !r.ok).length
console.log(
  `cases=${results.length} passed=${results.length - failed} failed=${failed}`
)
process.exit(failed ? 1 : 0)
