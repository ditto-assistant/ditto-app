#!/usr/bin/env bun
/**
 * Conversational onboarding never sends anyone to Settings (DITTO-2778).
 *
 * Walks a brand-new account (`?scenario=empty`, `conversational_onboarding`
 * and the setup chat's `inbox_first_setup` on) through every onboarding
 * stage on a desktop and a phone viewport: consent, the inbox question, chat,
 * connect (messaging decided), agents. At each stage
 * it opens every menu the stage reveals (the phone's app menu and chat menu,
 * the account menu, the launcher, the create sheet), presses the Settings
 * shortcut, and fails if anything on screen links to `/settings` or
 * `/connections/apps`, offers a Settings entry, or navigated there, or if
 * asking for Settings took the person out of the setup chat.
 *
 * Then it skips setup and runs the same audit expecting the opposite: the
 * Settings entries are back. That is the check's own negative control: an
 * audit that cannot find them there could not have found them earlier.
 *
 * Run against `bun run simulator --host 127.0.0.1 --port 3001` (or set
 * SIMULATOR_URL); `bun run test:simulator-onboarding-no-settings:ci` builds
 * and serves the simulator itself.
 */
import { mkdir } from "node:fs/promises"
import { chromium, type Page } from "playwright"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001").replace(
  /\/$/,
  ""
)
const OUT =
  process.env.NO_SETTINGS_ARTIFACTS ?? "artifacts/onboarding-no-settings"
await mkdir(OUT, { recursive: true })

const failures: string[] = []
let inspected = 0

type Audit = {
  links: string[]
  entries: string[]
  navigations: string[]
  settingsOpen: boolean
}

/** Record every same-document navigation the app makes. */
const recordNavigations = () => {
  const w = window as unknown as { __onbNavs?: string[] }
  w.__onbNavs = []
  for (const name of ["pushState", "replaceState"] as const) {
    const original = history[name].bind(history)
    history[name] = (
      data: unknown,
      unused: string,
      url?: string | URL | null
    ) => {
      if (url != null) w.__onbNavs!.push(String(url))
      return original(data, unused, url)
    }
  }
}

const audit = (page: Page): Promise<Audit> =>
  page.evaluate(() => {
    const isSettingsPath = (value: string) => {
      const url = new URL(value, location.href)
      return (
        url.origin === location.origin &&
        (url.pathname.startsWith("/settings") ||
          url.pathname.startsWith("/connections/apps"))
      )
    }
    const visible = (el: Element) => {
      const box = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      return box.width > 0 && box.height > 0 && style.visibility !== "hidden"
    }
    const links = [...document.querySelectorAll("a[href]")]
      .map((a) => a.getAttribute("href") ?? "")
      .filter(isSettingsPath)
    // A link to another site in a new tab (a provider's key page) leaves the
    // setup chat where it is; one that would replace this tab still counts.
    const offSite = (el: Element) =>
      el instanceof HTMLAnchorElement &&
      el.target === "_blank" &&
      !!el.href &&
      new URL(el.href, location.href).origin !== location.origin
    const entries = [
      ...document.querySelectorAll("button, a, [role='menuitem']"),
    ]
      .filter(visible)
      .filter((el) => !offSite(el))
      .map((el) =>
        (el.getAttribute("aria-label") || el.textContent || "").trim()
      )
      .filter(
        (label) =>
          // Any label naming Settings ("Open Settings", "Settings › Apps").
          /\bsettings\b/i.test(label) ||
          label === "Account" ||
          label === "More apps" ||
          label.startsWith("Connect apps") ||
          label.startsWith("ConnectionManage") ||
          label === "Use Ditto in ChatGPT or Claude"
      )
    const w = window as unknown as { __onbNavs?: string[] }
    // Drain: each audit reports only the navigations since the last one.
    const navigations = (w.__onbNavs ?? []).filter(isSettingsPath)
    w.__onbNavs = []
    const title =
      document.querySelector("[data-header-page-title]")?.textContent ?? ""
    return {
      links,
      entries,
      navigations,
      settingsOpen:
        isSettingsPath(location.href) || title.trim().startsWith("Settings"),
    }
  })

async function check(page: Page, where: string, expectSettings = false) {
  inspected += 1
  const result = await audit(page)
  const found =
    result.links.length +
    result.entries.length +
    result.navigations.length +
    (result.settingsOpen ? 1 : 0)
  if (expectSettings ? found === 0 : found > 0) {
    failures.push(`${where}: ${JSON.stringify(result)}`)
  }
  console.log(
    `${expectSettings ? "control" : "audit"} ${where}: found=${found}`
  )
}

/** A trigger that is on screen must open; a failed click fails the walk. */
async function open(page: Page, selector: string, where: string) {
  try {
    await page.locator(selector).first().click({ timeout: 5_000 })
    await page.waitForTimeout(400)
    return true
  } catch (error) {
    failures.push(`${where}: could not open (${String(error).split("\n")[0]})`)
    return false
  }
}

async function closeMenus(page: Page) {
  await page.keyboard.press("Escape").catch(() => undefined)
  await page.waitForTimeout(200)
  await page.keyboard.press("Escape").catch(() => undefined)
  await page.waitForTimeout(200)
  // The phone's app menu slides out before it unmounts; until then its
  // account button still counts as visible, then detaches under the click.
  await page
    .locator("#mobile-sidebar")
    .waitFor({ state: "hidden", timeout: 3_000 })
    .catch(() => undefined)
}

/**
 * Open each menu the stage shows and audit it, then the shortcut. In
 * `control` mode (after setup) only the places that must offer Settings again
 * are asserted: the desktop pane, the account menu and the phone's app menu.
 */
async function walk(
  page: Page,
  where: string,
  mode: "onboarding" | "control" = "onboarding",
  desktop = true
) {
  const control = mode === "control"
  if (!control) await check(page, `${where} (page)`)
  else if (desktop) await check(page, `${where} (page)`, true)
  const menus: [string, string][] = [
    ["phone app menu", '.shell-header button[aria-label="Open app menu"]'],
    ["chat menu", ".mobile-agent-menu-trigger"],
    ["account menu", 'button[aria-label^="Account menu for"]'],
    ["launcher", 'button[aria-label="Apps, code and tools"]'],
    ["create", 'button[aria-label="Create"], .create-control'],
  ]
  for (const [name, selector] of menus) {
    const trigger = page.locator(selector).first()
    if (!(await trigger.isVisible().catch(() => false))) continue
    if (!(await open(page, selector, `${where} › ${name}`))) {
      await closeMenus(page)
      continue
    }
    // Inside the phone's app menu, the account menu is one level deeper.
    if (name === "phone app menu") {
      const account = '#mobile-sidebar button[aria-label^="Account menu for"]'
      if (
        (await page
          .locator(account)
          .first()
          .isVisible()
          .catch(() => false)) &&
        !(await open(page, account, `${where} › ${name} › account menu`))
      ) {
        await closeMenus(page)
        continue
      }
    }
    await page.screenshot({
      path: `${OUT}/${`${where}-${name}`.replace(/[^a-z0-9]+/gi, "-")}.png`,
    })
    if (!control) await check(page, `${where} › ${name}`)
    else if (name === "account menu" || name === "phone app menu")
      await check(page, `${where} › ${name}`, true)
    await closeMenus(page)
  }
  if (!control) {
    await page.keyboard.press("Meta+Comma").catch(() => undefined)
    await page.keyboard.press("Control+Comma").catch(() => undefined)
    await page.waitForTimeout(400)
    await check(page, `${where} › settings shortcut`)
    // Refused, it must leave the setup chat exactly where it was: a refusal
    // that cleared the chat's opening message dropped onto Home's dashboard.
    inspected += 1
    const stillInChat = await page
      .locator("[data-conversational-welcome]")
      .first()
      .isVisible()
      .catch(() => false)
    if (!stillInChat)
      failures.push(`${where}: the Settings shortcut left the setup chat`)
    await closeMenus(page)
  }
}

const browser = await chromium.launch({ headless: true })
for (const [name, viewport] of [
  ["desktop", { width: 1280, height: 800 }],
  ["mobile", { width: 390, height: 844 }],
] as const) {
  const context = await browser.newContext({
    viewport,
    isMobile: name === "mobile",
    hasTouch: name === "mobile",
  })
  const page = await context.newPage()
  await page.addInitScript(recordNavigations)
  await page.goto(`${BASE}/?scenario=empty`)
  await page.waitForFunction(() => !!(window as any).__dittoSimulator, null, {
    timeout: 60_000,
  })
  await page.evaluate(() =>
    (window as any).__dittoSimulator.setFlags({
      conversational_onboarding: true,
      chat_onboarding: true,
      // The setup chat (its inbox question and keys card) ships behind this.
      inbox_first_setup: true,
    })
  )
  await page.reload()
  await page
    .getByTestId("consent-card")
    .waitFor({ state: "visible", timeout: 45_000 })

  const desktop = name === "desktop"
  await walk(page, `${name} consent`, "onboarding", desktop)
  await page.getByTestId("consent-agree").click()
  await page.getByTestId("consent-agreed").waitFor({ timeout: 20_000 })

  // Inbox-first setup (DITTO-2777): Ditto asks about the inbox, with Gmail as
  // a card inside the setup chat, and nothing to start: Ditto carries on in
  // Main.
  const inboxCard =
    '[data-testid="setup-inbox"] [data-testid="chat-app-connections"]'
  await page
    .locator(inboxCard)
    .waitFor({ state: "visible", timeout: 20_000 })
  await page.waitForTimeout(900)
  inspected += 1
  const tiles = await page
    .locator(inboxCard)
    .getByRole("button", { name: /^Connect / })
    .count()
  const earlyStarters = await page
    .locator(".thread-zero-welcome-starters")
    .isVisible()
    .catch(() => false)
  console.log(
    `audit ${name} inbox step: tiles=${tiles} starters=${earlyStarters}`
  )
  if (tiles !== 1)
    failures.push(`${name}: the inbox step offered ${tiles} apps, not Gmail`)
  if (earlyStarters)
    failures.push(`${name}: starters showed during inbox-first setup`)
  await page.screenshot({ path: `${OUT}/${name}-inbox-step.png` })
  await walk(page, `${name} chat`, "onboarding", desktop)

  // Answered "No, I'm good", the card folds into the person's reply. The
  // answer is set on the record, as the later stages are: the simulator has
  // no Main for Ditto's follow-up to land in.
  await page.evaluate(() =>
    (window as any).__dittoSimulator.setOnboardingSteps({ inbox: "skipped" })
  )
  await page.getByTestId("setup-inbox-answer").waitFor({ timeout: 10_000 })
  inspected += 1
  const reply = (
    await page.getByTestId("setup-inbox-answer").textContent()
  )?.trim()
  const cardGone = (await page.locator(inboxCard).count()) === 0
  console.log(
    `audit ${name} inbox answered: reply=${reply} cardGone=${cardGone}`
  )
  if (reply !== "No, I'm good")
    failures.push(`${name}: the reply read "${reply}"`)
  if (!cardGone) failures.push(`${name}: the Gmail card stayed after the no`)
  await page.screenshot({ path: `${OUT}/${name}-inbox-answered.png` })

  // Asked for the provider keys (the model picker's "Add a provider key"),
  // setup opens them as a card in the chat, never Settings › Models.
  await page.evaluate(() =>
    (window as any).__dittoSimulator.openSettingsTab("models")
  )
  await page
    .getByTestId("setup-provider-keys")
    .waitFor({ state: "visible", timeout: 20_000 })
  // The keys form loads on demand: audit it, not its loading line.
  await page
    .locator("[data-testid='setup-provider-keys'] .api-keys-settings")
    .waitFor({ state: "visible", timeout: 20_000 })
  await page.waitForTimeout(600)
  await check(page, `${name} provider keys`)
  // A second check, apart from check()'s own count: the keys are inside the
  // setup chat, not somewhere else on screen.
  inspected += 1
  const keysInChat = await page
    .locator(
      "[data-conversational-welcome] [data-testid='setup-provider-keys']"
    )
    .isVisible()
    .catch(() => false)
  if (!keysInChat)
    failures.push(`${name}: the provider keys were not in the setup chat`)
  await page.screenshot({ path: `${OUT}/${name}-provider-keys.png` })
  await page.getByTestId("setup-provider-keys-done").click()
  await page
    .getByTestId("setup-provider-keys")
    .waitFor({ state: "detached", timeout: 10_000 })
  await walk(page, `${name} chat answered`, "onboarding", desktop)

  await page.evaluate(() =>
    (window as any).__dittoSimulator.setOnboardingSteps({
      messaging: "skipped",
    })
  )
  await page.waitForTimeout(900)
  await walk(page, `${name} connect`, "onboarding", desktop)
  await page.screenshot({ path: `${OUT}/${name}-connect.png` })

  await page.evaluate(() =>
    (window as any).__dittoSimulator.setOnboardingSteps({ agents: "completed" })
  )
  await page.waitForTimeout(900)
  await walk(page, `${name} agents`, "onboarding", desktop)

  // Asking for Settings mid-setup only says when it opens: no action that
  // ends setup and opens Settings (DITTO-2778).
  await page.keyboard.press("Control+Comma").catch(() => undefined)
  await page.keyboard.press("Meta+Comma").catch(() => undefined)
  await page.waitForTimeout(400)
  inspected += 1
  const notice = await page
    .getByText("Settings opens once setup is done.")
    .first()
    .isVisible()
    .catch(() => false)
  const action = await page
    .locator('.notification-action:has-text("Skip setup")')
    .first()
    .isVisible()
    .catch(() => false)
  console.log(`audit ${name} settings notice: shown=${notice} action=${action}`)
  if (!notice) failures.push(`${name}: no notice said when Settings opens`)
  if (action) failures.push(`${name}: the Settings notice offers Skip setup`)
  await page.screenshot({ path: `${OUT}/${name}-settings-notice.png` })
  await closeMenus(page)

  // Control: once setup is skipped, the same audit finds Settings again.
  inspected += 1
  await open(page, '[data-testid="onboarding-skip"]', `${name} skip setup`)
  await page.waitForTimeout(900)
  await walk(page, `${name} after skip`, "control", desktop)
  await context.close()
}
await browser.close()

console.log(`inspected=${inspected} failures=${failures.length}`)
if (failures.length) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
