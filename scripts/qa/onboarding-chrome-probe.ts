// Progressive chrome QA for conversational onboarding (DITTO-2775), run against
// a served simulator build (`bun run build:simulator`, then
// scripts/tests/start-simulator-preview.ts). Prints PASS/FAIL lines;
// screenshots and a JSON report go to OUT. Env: BASE (simulator origin), OUT.
//
// Consent leaves the person in a new chat (DITTO-2776). A new chat has no
// thread yet, so the chat's own controls (search this chat, its context, the
// phone's chat menu) arrive with the first message, one step after the rest of
// the stage's chrome (DITTO-2775, option a). Until Ditto's setup conversation
// lands (DITTO-2777) the first message also finishes setup. Two walks, on
// desktop and on a phone:
// - Stages, no message sent: consent (only the chat) → chat (the bell) →
//   connect (navigation) → agents (tools) → complete via Skip setup (Space).
// - First message: consent → agree → the first message finishes setup: all
//   of the chrome, the chat's own controls included.
// Then two controls: the flag off, and an established account.
import { type Browser, chromium, type Page } from "playwright"
import { mkdirSync, writeFileSync } from "node:fs"

const BASE = process.env.BASE ?? "http://127.0.0.1:5174"
const OUT = process.env.OUT ?? "/tmp/onb-chrome"
mkdirSync(OUT, { recursive: true })

type Simulator = {
  setFlags(flags: Record<string, boolean>): void
  setOnboardingSteps(steps: Record<string, string>): void
}
type Check = { name: string; pass: boolean; detail?: unknown }
const checks: Check[] = []
const check = (name: string, pass: boolean, detail?: unknown) => {
  checks.push({ name, pass, detail })
  console.log(`${pass ? "PASS" : "FAIL"} ${name}${detail === undefined ? "" : " " + JSON.stringify(detail)}`)
}

const viewports = {
  desktop: { width: 1280, height: 800, isMobile: false, hasTouch: false },
  mobile: { width: 390, height: 844, isMobile: true, hasTouch: true },
}
type Viewport = (typeof viewports)[keyof typeof viewports]
const ON = { conversational_onboarding: true, chat_onboarding: true }

async function open(page: Page, scenario: string, flags: Record<string, boolean>) {
  await page.goto(`${BASE}/?scenario=${scenario}`)
  await page.waitForFunction(() => "__dittoSimulator" in window, null, { timeout: 60_000 })
  await page.evaluate((f) => (window as unknown as { __dittoSimulator: Simulator }).__dittoSimulator.setFlags(f), flags)
  await page.reload()
  await page.waitForFunction(() => "__dittoSimulator" in window, null, { timeout: 60_000 })
}

const setSteps = (page: Page, steps: Record<string, string>) =>
  page.evaluate(
    (s) => (window as unknown as { __dittoSimulator: Simulator }).__dittoSimulator.setOnboardingSteps(s),
    steps
  )

// The phone's chat menu: open it, read its actions, close it.
async function menuItems(page: Page): Promise<string[]> {
  const trigger = page.locator(".mobile-agent-menu-trigger")
  if (!(await trigger.isVisible().catch(() => false))) return []
  await trigger.click()
  await page.waitForTimeout(250)
  const items = await page.evaluate(() =>
    [...document.querySelectorAll('[role="menuitem"]')].map((el) => (el.textContent ?? "").trim())
  )
  await page.keyboard.press("Escape")
  await page.waitForTimeout(250)
  return items
}

const shot = (page: Page, name: string) => page.screenshot({ path: `${OUT}/${name}.png` })

// What chrome is on screen: visible and with a box.
const chromeState = (page: Page) =>
  page.evaluate(() => {
    const visible = (sel: string) =>
      [...document.querySelectorAll<HTMLElement>(sel)].some((el) => {
        const r = el.getBoundingClientRect()
        const s = getComputedStyle(el)
        return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"
      })
    const aside = document.querySelector<HTMLElement>("aside.desktop-sidebar")
    return {
      sidebarPane: !!aside && aside.getBoundingClientRect().width > 40,
      sidebarControls: visible(".shell-sidebar-controls"),
      mobileMenu: visible('.shell-header button[aria-label="Open app menu"]'),
      home: visible(".header-home-button"),
      search: visible(".header-search-trigger"),
      agentMenu: visible(".mobile-agent-menu-trigger"),
      temporary: visible(".header-temporary-toggle"),
      liveMode: visible(".header-live-mode"),
      workspace: visible(".shell-header .workspace-context"),
      bell: visible(".shell-header .island-anchor"),
      chatTools: visible(".studio-chat-search-toggle") || visible(".studio-context-toggle"),
      title: document.querySelector("[data-header-page-title]")?.textContent?.trim(),
      revealing: document.querySelector(".shell-header")?.getAttribute("data-onboarding-revealing"),
      revealingSidebar: document.querySelector(".product-shell")?.classList.contains("is-onboarding-revealing-sidebar"),
    }
  })

async function newContext(browser: Browser, vp: Viewport) {
  return browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    isMobile: vp.isMobile,
    hasTouch: vp.hasTouch,
    deviceScaleFactor: 2,
  })
}

// A brand-new account at the consent card, flag on.
// The flags as the simulator stored them (sessionStorage), for a failure report.
const storedFlags = (page: Page) =>
  page.evaluate(() =>
    Object.entries(sessionStorage)
      .filter(([key]) => /flag/i.test(key))
      .map(([key, value]) => `${key}=${value.slice(0, 160)}`)
      .join(" ; ")
  )

// Every load that lands on the old Meet Ditto modal instead of the card is
// reported (HARNESS-RETRY lines) with the stored flags, then loaded once more.
async function atConsent(page: Page, label: string) {
  for (let attempt = 1; ; attempt++) {
    await open(page, "empty", ON)
    const card = await page
      .waitForSelector('[data-testid="consent-card"]', { timeout: 30_000 })
      .then(() => true)
      .catch(() => false)
    if (card) break
    await shot(page, `${label}-no-consent-card-${attempt}`)
    const modal = await page.getByText("Meet Ditto").first().isVisible().catch(() => false)
    console.log(`HARNESS-RETRY ${label} attempt=${attempt} meetDittoModal=${modal} flags=[${await storedFlags(page)}]`)
    if (attempt >= 2) throw new Error(`no consent card for ${label} after ${attempt} loads`)
  }
  await page.waitForTimeout(800)
}

async function agree(page: Page) {
  await page.locator('[data-testid="consent-agree"]').click()
  await page.waitForSelector('[data-testid="consent-agreed"]', { timeout: 20_000 })
}

async function stageWalk(browser: Browser, vpName: string, vp: Viewport) {
  const desktop = !vp.isMobile
  const ctx = await newContext(browser, vp)
  const page = await ctx.newPage()
  await atConsent(page, `${vpName}-stages`)

  // Consent: only the chat.
  let st = await chromeState(page)
  await shot(page, `${vpName}-1-consent`)
  check(`${vpName}: consent: no sidebar`, !st.sidebarPane && !st.sidebarControls && !st.mobileMenu, st)
  check(
    `${vpName}: consent: no top-bar controls`,
    !st.home && !st.search && !st.agentMenu && !st.temporary && !st.liveMode && !st.workspace && !st.bell && !st.chatTools,
    st
  )
  // A keyboard shortcut cannot open search either.
  await page.keyboard.press(desktop ? "Meta+k" : "Control+k").catch(() => undefined)
  await page.waitForTimeout(300)
  const searchOpened = await page.evaluate(() => !!document.querySelector(".quick-search.is-header input"))
  check(`${vpName}: consent: search shortcut stays shut`, !searchOpened)
  if (!desktop) {
    // An edge swipe cannot pull the menu out.
    await page.touchscreen.tap(4, 400).catch(() => undefined)
    const menu = await page.evaluate(() => !!document.querySelector("#mobile-sidebar"))
    check(`${vpName}: consent: no app menu`, !menu)
  }

  // Chat: the bell. Still the new chat, so none of the chat's own controls yet.
  await agree(page)
  await page.waitForTimeout(80)
  st = await chromeState(page)
  check(`${vpName}: chat: reveal is marked for the fade`, (st.revealing ?? "").includes("notifications"), st.revealing)
  await page.waitForTimeout(900)
  st = await chromeState(page)
  await shot(page, `${vpName}-2-chat`)
  check(`${vpName}: chat: the bell appears`, st.bell, st)
  check(
    `${vpName}: chat: navigation, tools and Space still held`,
    !st.sidebarPane && !st.mobileMenu && !st.home && !st.search && !st.temporary && !st.liveMode && !st.workspace,
    st
  )
  check(`${vpName}: chat: reveal mark clears`, !st.revealing, st.revealing)

  // Connect (inbox + messaging decided): navigation.
  await setSteps(page, { inbox: "completed", messaging: "skipped", "ai-apps": "skipped" })
  await page.waitForTimeout(100)
  const mid = await chromeState(page)
  if (desktop) check(`${vpName}: connect: the pane glides in`, !!mid.revealingSidebar, mid.revealingSidebar)
  await page.waitForTimeout(900)
  st = await chromeState(page)
  await shot(page, `${vpName}-3-connect`)
  check(
    `${vpName}: connect: navigation opens`,
    desktop ? st.sidebarPane && st.sidebarControls && st.home : st.mobileMenu && st.home,
    st
  )
  check(`${vpName}: connect: tools and Space still held`, !st.temporary && !st.liveMode && !st.workspace, st)

  // Agents: tools.
  await setSteps(page, { encryption: "skipped", agents: "completed" })
  await page.waitForTimeout(1000)
  st = await chromeState(page)
  await shot(page, `${vpName}-4-agents`)
  check(`${vpName}: agents: tools appear`, st.temporary && st.liveMode, st)
  check(`${vpName}: agents: Personal Space still held`, !st.workspace, st)

  // Complete: Skip setup ends it.
  await page.locator('[data-testid="onboarding-skip"]').click()
  await page.waitForTimeout(1000)
  st = await chromeState(page)
  await shot(page, `${vpName}-5-complete`)
  check(
    `${vpName}: complete: everything, Personal Space included`,
    st.workspace && st.bell && st.temporary && st.liveMode && (desktop ? st.sidebarPane : st.mobileMenu),
    st
  )
  await ctx.close()
}

async function firstMessageWalk(browser: Browser, vpName: string, vp: Viewport) {
  const desktop = !vp.isMobile
  const ctx = await newContext(browser, vp)
  const page = await ctx.newPage()
  await atConsent(page, `${vpName}-first-message`)
  await agree(page)
  await page.waitForTimeout(900)
  let st = await chromeState(page)
  check(`${vpName}: new chat: none of the chat's own controls before the first message`, !st.chatTools && !st.agentMenu, st)
  const composer = page.locator('textarea[placeholder*="Message Ditto" i]').first()
  await composer.waitFor({ state: "visible", timeout: 15_000 })
  await composer.click()
  await composer.pressSequentially("Hi Ditto", { delay: 10 })
  await page.keyboard.press("Enter")
  await page
    .waitForFunction(
      (desk) =>
        !!document.querySelector(desk ? ".studio-chat-search-toggle, .studio-context-toggle" : ".mobile-agent-menu-trigger"),
      desktop,
      { timeout: 30_000 }
    )
    .catch(() => undefined)
  await page.waitForTimeout(1200)
  st = await chromeState(page)
  await shot(page, `${vpName}-6-first-message`)
  if (desktop)
    check(
      `${vpName}: first message: setup ends with all of the chrome, the chat's own controls included`,
      st.chatTools && st.bell && st.sidebarPane && st.home && st.temporary && st.liveMode && st.workspace,
      st
    )
  else {
    const items = await menuItems(page)
    check(
      `${vpName}: first message: setup ends with all of the chrome, the chat menu included`,
      st.mobileMenu &&
        st.agentMenu &&
        items.some((i) => i.startsWith("Search this chat")) &&
        items.some((i) => i.startsWith("Switch memory")) &&
        items.some((i) => i.startsWith("Temporary chat")),
      { ...st, items }
    )
  }
  await ctx.close()
}

async function run() {
  const browser = await chromium.launch()
  for (const [vpName, vp] of Object.entries(viewports)) {
    await stageWalk(browser, vpName, vp)
    await firstMessageWalk(browser, vpName, vp)
    // Controls: the flag off, and an established account with the flag on.
    for (const [label, scenario, flags] of [
      ["flag-off", "empty", { conversational_onboarding: false }],
      ["established", "default", ON],
    ] as const) {
      const c = await newContext(browser, vp)
      const p = await c.newPage()
      await open(p, scenario, flags)
      await p.waitForTimeout(6000)
      const s = await chromeState(p)
      await shot(p, `${vpName}-7-${label}`)
      check(`${vpName}: ${label}: today's full chrome`, (vp.isMobile ? s.mobileMenu : s.sidebarPane || s.sidebarControls) && s.bell, s)
      await c.close()
    }
  }
  await browser.close()
  writeFileSync(`${OUT}/report.json`, JSON.stringify(checks, null, 2))
  const failed = checks.filter((c) => !c.pass)
  console.log(`checks=${checks.length} failed=${failed.length}`)
  process.exit(failed.length ? 1 : 0)
}

run().catch((error) => {
  console.error(error)
  process.exit(2)
})
