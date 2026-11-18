// Release QA probe for conversational onboarding (DITTO-2676 / DITTO-2776).
// Drives a preview with minted accounts and prints PASS/FAIL/INCONCLUSIVE lines.
// Env: BASE (preview origin), SCOPE (e.g. pr4280), PW_FILE (per-PR password file), OUT (screenshot dir).
// Optional handle overrides, for a rerun on accounts nothing else has touched:
// FRESH_DESKTOP, FRESH_MOBILE, FRESH_GATE, FRESH_GATE_MOBILE, FRESH_NOFLAG, ESTABLISHED,
// CHROME_DESKTOP, CHROME_MOBILE, ESTABLISHED_DESKTOP, ESTABLISHED_MOBILE, RECONSENT_DESKTOP, RECONSENT_MOBILE.
// ONLY (comma list of observe, gate, gate-mobile, desktop, mobile, chrome, chrome-mobile,
// established-chrome, established-chrome-mobile, reconsent, reconsent-mobile) runs a subset.
// The chrome parts check progressive chrome (DITTO-2775) on a fresh account: after consent the
// person is in a new chat, with only the bell revealed. A new chat has no thread, so its own controls
// (search this chat, its context, the phone's chat menu) arrive with the first message, which also
// finishes setup until DITTO-2777: then all of the chrome shows. The reconsent parts
// answer tos-status as an older accepted version (a preview cannot mint one) until the person agrees.
// Accounts (handle -> role): fresh, fresh-mobile, fresh-gate (flag on, never accepted Terms), fresh-noflag
// (flag off), established (flag on, Terms accepted, onboarding complete). fresh-gate never agrees: it proves
// nothing can be sent before consent from Home's dashboard, Home, or a deep link (desktop).
import { type Browser, type BrowserContextOptions, chromium, type Page } from "playwright"
import { mkdirSync, readFileSync } from "node:fs"

const BASE = process.env.BASE!
const SCOPE = process.env.SCOPE!
const PW = readFileSync(process.env.PW_FILE!, "utf8").trim()
const OUT = process.env.OUT ?? "shots"
mkdirSync(OUT, { recursive: true })
const email = (handle: string) => `${SCOPE}-${handle}@preview-test.heyditto.ai`

const results: string[] = []
const rec = (ok: boolean | null, name: string, detail = "") =>
  results.push(`${ok === null ? "INCONCLUSIVE" : ok ? "PASS" : "FAIL"} ${name}${detail ? ` | ${detail}` : ""}`)

const DESKTOP: BrowserContextOptions = { viewport: { width: 1440, height: 900 } }
const MOBILE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }

type Net = { profilePatches: string[]; profileGets: string[]; accepts: number[]; acks: number[]; api: number }

function watchNet(page: Page): Net {
  const net: Net = { profilePatches: [], profileGets: [], accepts: [], acks: [], api: 0 }
  page.on("request", (r) => {
    if (r.url().includes("/api/v5/onboarding/profile") && r.method() === "PATCH") net.profilePatches.push(r.postData() ?? "")
  })
  page.on("response", async (r) => {
    const u = r.url()
    if (u.includes("/api/")) net.api++
    if (u.includes("/terms-of-service/accept")) net.accepts.push(r.status())
    if (u.includes("/user-acknowledgements") && r.request().method() === "PUT") net.acks.push(r.status())
    if (u.includes("/api/v5/onboarding/profile") && r.request().method() === "GET" && r.ok())
      net.profileGets.push(await r.text().catch(() => ""))
  })
  return net
}

async function login(page: Page, handle: string) {
  await page.goto(`${BASE}/login?method=email`, { waitUntil: "domcontentloaded" })
  await page.waitForSelector('input[type="email"]', { timeout: 60_000 })
  await page.fill('input[type="email"]', email(handle))
  await page.fill('input[type="password"]', PW)
  await page.getByRole("button", { name: /sign in/i }).first().click()
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 })
  await page.waitForTimeout(6_000)
}

async function meetDittoModalVisible(page: Page) {
  return page.getByRole("dialog").filter({ hasText: /Meet Ditto/i }).first().isVisible().catch(() => false)
}

async function freshFlow(browser: Browser, handle: string, label: string, opts: BrowserContextOptions) {
  const ctx = await browser.newContext(opts)
  const page = await ctx.newPage()
  const net = watchNet(page)
  try {
    await login(page, handle)
    rec(net.api > 0, `${label}: real /api traffic`, `responses=${net.api} url=${page.url()}`)
    const card = page.getByTestId("consent-card")
    let shown = true
    try { await card.waitFor({ state: "visible", timeout: 25_000 }) } catch { shown = false }
    await page.screenshot({ path: `${OUT}/${label}-1-consent.png` })
    rec(shown, `${label}: consent card in the chat`, page.url())
    rec(!(await meetDittoModalVisible(page)), `${label}: no Meet Ditto modal`)
    rec(!(await page.getByText(/A new version of Ditto is ready/i).first().isVisible().catch(() => false)), `${label}: no update banner over consent`)
    if (!shown) return
    const box = card.locator('input[type="checkbox"]').first()
    const hasBox = (await box.count()) > 0
    rec(hasBox && !(await box.isChecked()), `${label}: optional newsletter box present and unticked`, `present=${hasBox}`)
    const cardBox = await card.boundingBox()
    const agreeBox = await page.getByTestId("consent-agree").boundingBox()
    if (cardBox && agreeBox) {
      const leftGap = agreeBox.x - cardBox.x
      rec(leftGap < 48 && agreeBox.width < cardBox.width * 0.6, `${label}: agree button right-sized and left-aligned`,
        `leftGap=${Math.round(leftGap)} width=${Math.round(agreeBox.width)}/${Math.round(cardBox.width)}`)
    } else rec(null, `${label}: button geometry`, "no boxes")
    for (const name of [/terms/i, /privacy/i]) {
      // Terms of Service opens in-app (a button); Privacy is a link.
      const control = card.locator("a, button").filter({ hasText: name }).first()
      const b = await control.boundingBox().catch(() => null)
      rec(!!b && b.height >= 20, `${label}: ${name.source} control tappable`, b ? `h=${Math.round(b.height)}` : "missing")
    }
    // Agree.
    await page.getByTestId("consent-agree").click()
    let agreed = true
    try { await page.getByTestId("consent-agreed").waitFor({ state: "visible", timeout: 30_000 }) } catch { agreed = false }
    await page.waitForTimeout(2_000)
    await page.screenshot({ path: `${OUT}/${label}-2-agreed.png` })
    rec(agreed, `${label}: agreeing collapses the card to an Agreed reply`)
    rec(net.accepts.some((s) => s >= 200 && s < 300), `${label}: Terms accept recorded`, `statuses=${net.accepts.join(",")}`)
    rec(net.acks.some((s) => s >= 200 && s < 300), `${label}: AI consent acknowledgement recorded`, `statuses=${net.acks.join(",")}`)
    const patched = net.profilePatches.join(" ")
    rec(/chat-consent/.test(patched) && /"terms"/.test(patched), `${label}: profile PATCH writes terms + chat-consent`, patched.slice(0, 200))
    // First message and reply.
    const composer = page.getByPlaceholder(/Message Ditto/i).first()
    try {
      await composer.waitFor({ state: "visible", timeout: 20_000 })
      await composer.click()
      await composer.pressSequentially("Hi Ditto! In one sentence, what can you help me with?", { delay: 15 })
      await page.keyboard.press("Enter")
      await page.locator('[data-turn-phase="final"]').first().waitFor({ state: "visible", timeout: 120_000 })
      await page.waitForTimeout(1_500)
      await page.screenshot({ path: `${OUT}/${label}-3-first-reply.png` })
      rec(true, `${label}: first message gets a finished reply`)
    } catch (e) {
      await page.screenshot({ path: `${OUT}/${label}-3-first-reply-fail.png` })
      rec(false, `${label}: first message gets a finished reply`, String(e).slice(0, 200))
    }
    // Reload: consent must not come back; server profile carries the steps.
    net.profileGets.length = 0
    await page.reload({ waitUntil: "domcontentloaded" })
    await page.waitForTimeout(8_000)
    await page.screenshot({ path: `${OUT}/${label}-4-reload.png` })
    rec(!(await page.getByTestId("consent-card").isVisible().catch(() => false)) && !(await meetDittoModalVisible(page)),
      `${label}: reload does not ask for consent again`)
    const prof = net.profileGets.at(-1) ?? ""
    rec(/chat-consent/.test(prof) && /"terms"\s*:\s*"completed"/.test(prof), `${label}: server profile after reload has terms + chat-consent`, prof.slice(0, 220))
  } catch (e) {
    rec(false, `${label}: probe error`, String(e).slice(0, 300))
    await page.screenshot({ path: `${OUT}/${label}-error.png` }).catch(() => {})
  } finally {
    await ctx.close()
  }
  // Second device: a brand-new context must not see consent again.
  const ctx2 = await browser.newContext(opts)
  const p2 = await ctx2.newPage()
  try {
    await login(p2, handle)
    await p2.waitForTimeout(4_000)
    await p2.screenshot({ path: `${OUT}/${label}-5-second-device.png` })
    rec(!(await p2.getByTestId("consent-card").isVisible().catch(() => false)) && !(await meetDittoModalVisible(p2)),
      `${label}: second device does not ask for consent again`)
  } catch (e) {
    rec(false, `${label}: second device error`, String(e).slice(0, 200))
  } finally {
    await ctx2.close()
  }
}

async function observe(browser: Browser, handle: string, label: string, expect: "no-consent" | "flag-off") {
  const ctx = await browser.newContext(DESKTOP)
  const page = await ctx.newPage()
  try {
    await login(page, handle)
    await page.waitForTimeout(4_000)
    await page.screenshot({ path: `${OUT}/${label}.png` })
    const card = await page.getByTestId("consent-card").isVisible().catch(() => false)
    const modal = await meetDittoModalVisible(page)
    const onb = new URL(page.url()).pathname.startsWith("/onboarding")
    if (expect === "no-consent")
      rec(!card && !modal && !onb, `${label}: established account is not pulled back into onboarding`, `card=${card} modal=${modal} url=${page.url()}`)
    else rec(!card && (modal || onb), `${label}: flag off keeps today's consent path`, `card=${card} modal=${modal} onboardingRoute=${onb}`)
  } catch (e) {
    rec(false, `${label}: probe error`, String(e).slice(0, 200))
  } finally {
    await ctx.close()
  }
}

// A request that would send something to Ditto (a chat turn, a Home question).
const isSend = (method: string, url: string) =>
  method !== "GET" &&
  /\/api\/v2\/prompt|chat\/completions|\/v1\/(messages|responses)|\/home\/(panels|ask|query)|\/turns\b|\/commands\b/i.test(url)

async function desktopGate(browser: Browser, handle: string, label: string, opts: BrowserContextOptions = DESKTOP) {
  const ctx = await browser.newContext(opts)
  const page = await ctx.newPage()
  const sends: string[] = []
  page.on("request", (r) => {
    if (isSend(r.method(), r.url())) sends.push(`${r.method()} ${new URL(r.url()).pathname}`)
  })
  // Chat turns go over the chat socket (the turn.submit command), not HTTP.
  page.on("websocket", (ws) => {
    ws.on("framesent", ({ payload }) => {
      const text = typeof payload === "string" ? payload : payload.toString()
      if (/turn\.(submit|queue)|"prompt"/.test(text)) sends.push(`ws ${text.slice(0, 80)}`)
    })
  })
  const cardShown = () => page.getByTestId("consent-card").isVisible().catch(() => false)
  const dashboardComposer = () =>
    page.getByRole("textbox", { name: /Ask Ditto about your Home/i }).first().isVisible().catch(() => false)
  try {
    await login(page, handle)
    // From `/`: the card, not Home's dashboard and its composer.
    await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" })
    await page.getByTestId("consent-card").waitFor({ state: "visible", timeout: 30_000 }).catch(() => undefined)
    await page.screenshot({ path: `${OUT}/${label}-1-root.png` })
    rec((await cardShown()) && !(await dashboardComposer()), `${label}: / shows the consent card, not the dashboard`,
      `card=${await cardShown()} dashboardComposer=${await dashboardComposer()} url=${page.url()}`)
    // Every way to a composer that is on screen: Home, Talk to Ditto, Open a full chat. Then try to send.
    for (const name of [/^Home$/i, /Talk to Ditto/i, /Open a full chat/i]) {
      const target = page.getByRole("button", { name }).first()
      if (await target.isVisible().catch(() => false)) {
        await target.click().catch(() => undefined)
        await page.waitForTimeout(1_500)
      }
    }
    for (const box of await page.getByRole("textbox").all()) {
      if (!(await box.isVisible().catch(() => false))) continue
      await box.fill("Hello before consent").catch(() => undefined)
      await page.keyboard.press("Enter").catch(() => undefined)
    }
    await page.waitForTimeout(3_000)
    await page.screenshot({ path: `${OUT}/${label}-2-after-tries.png` })
    rec((await cardShown()) && !(await dashboardComposer()), `${label}: after Home and the chat entry points, still the card`,
      `card=${await cardShown()} dashboardComposer=${await dashboardComposer()}`)
    // A deep link asks on /onboarding (or the card); nothing to send there either.
    await page.goto(`${BASE}/todos`, { waitUntil: "domcontentloaded" })
    await page.waitForTimeout(6_000)
    await page.screenshot({ path: `${OUT}/${label}-3-deep-link.png` })
    const path = new URL(page.url()).pathname
    // /onboarding, the chat card, or a standalone page's ConsentGate step; and
    // the page's own input (here, Add a to-do) is not there to use.
    const consentStep = await page.getByRole("checkbox", { name: /I agree to the Terms of Service/i }).first().isVisible().catch(() => false)
    const todoBox = await page.getByPlaceholder(/Add a to-do/i).first().isVisible().catch(() => false)
    rec((path.startsWith("/onboarding") || (await cardShown()) || consentStep) && !todoBox, `${label}: a deep link asks for consent first`,
      `url=${page.url()} consentStep=${consentStep} todoBox=${todoBox}`)
    rec(sends.length === 0, `${label}: nothing sent before consent`, sends.join(", ") || "no send requests")
  } catch (e) {
    rec(false, `${label}: probe error`, String(e).slice(0, 300))
    await page.screenshot({ path: `${OUT}/${label}-error.png` }).catch(() => {})
  } finally {
    await ctx.close()
  }
}

// Which shell chrome is on screen: visible and with a box (DITTO-2775).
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
    }
  })
type Chrome = Awaited<ReturnType<typeof chromeState>>
const heldBeyondChat = (st: Chrome) =>
  !st.sidebarPane && !st.mobileMenu && !st.home && !st.search && !st.temporary && !st.liveMode && !st.workspace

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

// A fresh account: no chrome while consent is asked, the bell after it, and the chat's own
// controls once the first message has turned the new chat into a thread.
async function freshChrome(browser: Browser, handle: string, label: string, opts: BrowserContextOptions) {
  const desktop = !opts.isMobile
  const ctx = await browser.newContext(opts)
  const page = await ctx.newPage()
  try {
    await login(page, handle)
    await page.getByTestId("consent-card").waitFor({ state: "visible", timeout: 30_000 })
    await page.waitForTimeout(800)
    let st = await chromeState(page)
    await page.screenshot({ path: `${OUT}/${label}-1-consent.png` })
    rec(!st.sidebarPane && !st.sidebarControls && !st.mobileMenu, `${label}: consent: no sidebar or app menu`, JSON.stringify(st))
    rec(!st.home && !st.search && !st.agentMenu && !st.temporary && !st.liveMode && !st.workspace && !st.bell && !st.chatTools,
      `${label}: consent: no top-bar controls`, JSON.stringify(st))
    await page.getByTestId("consent-agree").click()
    await page.getByTestId("consent-agreed").waitFor({ state: "visible", timeout: 30_000 })
    await page.waitForTimeout(1_500)
    st = await chromeState(page)
    await page.screenshot({ path: `${OUT}/${label}-2-after-consent.png` })
    rec(st.bell, `${label}: after consent: the bell appears`, JSON.stringify(st))
    rec(heldBeyondChat(st), `${label}: after consent: navigation, tools and Space still held`, JSON.stringify(st))
    rec(!st.chatTools && !st.agentMenu, `${label}: after consent: a new chat, none of its own controls yet`, JSON.stringify(st))
    const composer = page.getByPlaceholder(/Message Ditto/i).first()
    await composer.waitFor({ state: "visible", timeout: 20_000 })
    await composer.click()
    await composer.pressSequentially("Hi Ditto! In one sentence, what can you help me with?", { delay: 15 })
    await page.keyboard.press("Enter")
    await page.locator('[data-turn-phase="final"]').first().waitFor({ state: "visible", timeout: 120_000 })
    await page.waitForTimeout(1_500)
    st = await chromeState(page)
    await page.screenshot({ path: `${OUT}/${label}-3-after-first-message.png` })
    // The first message finishes setup (until DITTO-2777): all of the chrome, the chat's own included.
    if (desktop)
      rec(st.chatTools && st.bell && st.sidebarPane && st.home && st.temporary && st.liveMode && st.workspace,
        `${label}: after the first message: all of the chrome, the chat's own controls included`, JSON.stringify(st))
    else {
      const items = await menuItems(page)
      // On a phone the Space switcher of a thread is the chat menu item Switch memory, not a header chip.
      rec(st.mobileMenu && st.agentMenu && items.some((i) => i.startsWith("Search this chat")) &&
        items.some((i) => i.startsWith("Switch memory")) && items.some((i) => i.startsWith("Temporary chat")),
        `${label}: after the first message: all of the chrome, the chat menu included`, `items=${items.join("|")} ${JSON.stringify(st)}`)
    }
  } catch (e) {
    rec(false, `${label}: probe error`, String(e).slice(0, 300))
    await page.screenshot({ path: `${OUT}/${label}-error.png` }).catch(() => {})
  } finally {
    await ctx.close()
  }
}

// An established account keeps all of its chrome: on Home, and in a chat.
async function establishedChrome(browser: Browser, handle: string, label: string, opts: BrowserContextOptions) {
  const desktop = !opts.isMobile
  const ctx = await browser.newContext(opts)
  const page = await ctx.newPage()
  try {
    await login(page, handle)
    await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" })
    await page.waitForTimeout(6_000)
    let st = await chromeState(page)
    await page.screenshot({ path: `${OUT}/${label}-1-home.png` })
    rec(!(await page.getByTestId("consent-card").isVisible().catch(() => false)), `${label}: no consent card`)
    rec(desktop ? (st.sidebarPane || st.sidebarControls) && st.bell && st.workspace : st.mobileMenu && st.bell && st.workspace,
      `${label}: Home has all of its chrome`, JSON.stringify(st))
    let opened = false
    for (const name of [/Talk to Ditto/i, /Open a full chat/i]) {
      const target = page.getByRole("button", { name }).or(page.getByRole("link", { name })).first()
      if (await target.isVisible().catch(() => false)) {
        await target.click()
        opened = true
        break
      }
    }
    if (!opened) {
      rec(null, `${label}: a chat has all of its chrome`, "no Talk to Ditto / Open a full chat on Home")
      return
    }
    await page.waitForTimeout(4_000)
    st = await chromeState(page)
    await page.screenshot({ path: `${OUT}/${label}-2-new-chat.png` })
    // Talk to Ditto opens a new chat: everything but the chat's own controls, which need a thread.
    rec(st.bell && st.temporary && st.liveMode && st.workspace && (desktop ? st.sidebarPane && st.home : st.mobileMenu),
      `${label}: a new chat has all of the account's chrome`, JSON.stringify(st))
    const composer = page.getByPlaceholder(/Message Ditto/i).first()
    await composer.waitFor({ state: "visible", timeout: 20_000 })
    await composer.click()
    await composer.pressSequentially("Hi Ditto! In one sentence, what can you help me with?", { delay: 15 })
    await page.keyboard.press("Enter")
    await page.locator('[data-turn-phase="final"]').first().waitFor({ state: "visible", timeout: 120_000 })
    await page.waitForTimeout(1_500)
    st = await chromeState(page)
    await page.screenshot({ path: `${OUT}/${label}-3-chat.png` })
    if (desktop)
      rec(st.chatTools && st.temporary && st.liveMode && st.workspace && st.bell && st.sidebarPane,
        `${label}: after a message, the chat's own controls join`, JSON.stringify(st))
    else {
      const items = await menuItems(page)
      rec(st.mobileMenu && items.some((i) => i.startsWith("Search this chat")) && items.some((i) => i.startsWith("Switch memory")) &&
        items.some((i) => i.startsWith("Temporary chat")),
        `${label}: after a message, the chat menu has everything`, `items=${items.join("|")}`)
    }
  } catch (e) {
    rec(false, `${label}: probe error`, String(e).slice(0, 300))
    await page.screenshot({ path: `${OUT}/${label}-error.png` }).catch(() => {})
  } finally {
    await ctx.close()
  }
}

// An account owing a newer Terms version: the consent card alone, with all of its chrome.
// tos-status answers as an older accepted version until the person agrees.
async function reconsentFlow(browser: Browser, handle: string, label: string, opts: BrowserContextOptions) {
  const desktop = !opts.isMobile
  const ctx = await browser.newContext(opts)
  const page = await ctx.newPage()
  const net = watchNet(page)
  let outdated = true
  await page.route("**/tos-status", (route) =>
    outdated
      ? route.fulfill({ status: 200, contentType: "application/json",
          body: JSON.stringify({ has_accepted: false, ever_accepted: true, tos_version: "1.0", accepted_at: "2026-01-01T00:00:00Z" }) })
      : route.continue()
  )
  const visible = (sel: string) => page.locator(sel).first().isVisible().catch(() => false)
  try {
    await login(page, handle)
    await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" })
    const card = await page.getByTestId("consent-card").waitFor({ state: "visible", timeout: 30_000 }).then(() => true).catch(() => false)
    await page.waitForTimeout(1_000)
    await page.screenshot({ path: `${OUT}/${label}-1-card.png` })
    rec(card, `${label}: the consent card shows`)
    rec(await page.getByRole("heading", { name: "We've updated our Terms. A quick yes to keep going:" }).isVisible().catch(() => false),
      `${label}: the card says the Terms changed`)
    rec(!(await page.getByText("Hey, I'm Ditto").first().isVisible().catch(() => false)), `${label}: no first-run greeting`)
    rec(!(await visible('[data-testid="consent-card"] input[type="checkbox"]')), `${label}: no email choices`)
    rec(!(await meetDittoModalVisible(page)), `${label}: no Meet Ditto modal`)
    const st = await chromeState(page)
    rec(desktop ? (st.sidebarPane || st.sidebarControls) && st.bell : st.mobileMenu,
      `${label}: the card comes with all of the account's chrome`, JSON.stringify(st))
    outdated = false
    await page.getByTestId("consent-agree").click()
    const gone = await page.getByTestId("consent-card").waitFor({ state: "detached", timeout: 30_000 }).then(() => true).catch(() => false)
    await page.waitForTimeout(1_500)
    await page.screenshot({ path: `${OUT}/${label}-2-agreed.png` })
    rec(gone, `${label}: agreeing removes the card`)
    rec(net.accepts.some((s) => s >= 200 && s < 300), `${label}: Terms accept recorded`, `statuses=${net.accepts.join(",")}`)
    rec(!(await visible('[data-testid="onboarding-skip"]')) && !(await visible('[data-testid="consent-agreed"]')),
      `${label}: nothing of setup after agreeing`)
    rec(!(await visible('[data-testid="composer-awaiting-consent"]')) && (await visible("textarea")), `${label}: the composer is back`)
  } catch (e) {
    rec(false, `${label}: probe error`, String(e).slice(0, 300))
    await page.screenshot({ path: `${OUT}/${label}-error.png` }).catch(() => {})
  } finally {
    await ctx.close()
  }
}

const browser = await chromium.launch()
const handle = (name: string, fallback: string) => process.env[name] || fallback
// ONLY picks parts, comma-separated (see the header for the list).
// Default: observe, gate, desktop, mobile. The gates never agree, so they
// consume no account; each fresh run consumes its handle.
const only = new Set((process.env.ONLY ?? "observe,gate,desktop,mobile").split(",").map((part) => part.trim()))
if (only.has("observe")) {
  await observe(browser, handle("ESTABLISHED", "established"), "established", "no-consent")
  await observe(browser, handle("FRESH_NOFLAG", "fresh-noflag"), "fresh-noflag", "flag-off")
}
if (only.has("gate")) await desktopGate(browser, handle("FRESH_GATE", "fresh-gate"), "gate-desktop")
if (only.has("gate-mobile"))
  await desktopGate(browser, handle("FRESH_GATE_MOBILE", "fresh-gate-mobile"), "gate-mobile", MOBILE)
if (only.has("desktop")) await freshFlow(browser, handle("FRESH_DESKTOP", "fresh"), "fresh-desktop", DESKTOP)
if (only.has("mobile")) await freshFlow(browser, handle("FRESH_MOBILE", "fresh-mobile"), "fresh-mobile", MOBILE)
if (only.has("chrome")) await freshChrome(browser, handle("CHROME_DESKTOP", "chrome-desktop"), "chrome-desktop", DESKTOP)
if (only.has("chrome-mobile")) await freshChrome(browser, handle("CHROME_MOBILE", "chrome-mobile"), "chrome-mobile", MOBILE)
if (only.has("established-chrome"))
  await establishedChrome(browser, handle("ESTABLISHED_DESKTOP", "established"), "established-chrome-desktop", DESKTOP)
if (only.has("established-chrome-mobile"))
  await establishedChrome(browser, handle("ESTABLISHED_MOBILE", "established"), "established-chrome-mobile", MOBILE)
if (only.has("reconsent")) await reconsentFlow(browser, handle("RECONSENT_DESKTOP", "established"), "reconsent-desktop", DESKTOP)
if (only.has("reconsent-mobile")) await reconsentFlow(browser, handle("RECONSENT_MOBILE", "established"), "reconsent-mobile", MOBILE)
await browser.close()
console.log(results.join("\n"))
console.log(`checks=${results.length} fail=${results.filter((r) => r.startsWith("FAIL")).length} inconclusive=${results.filter((r) => r.startsWith("INCONCLUSIVE")).length}`)
