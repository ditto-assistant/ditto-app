#!/usr/bin/env bun
/**
 * Every Settings page has one obvious way back to the chat the user came from
 * (ditto-app#2962, FB-10), and hopping between Settings pages never turns
 * that way out into a loop (DITTO-2472: Back bounced between Settings and
 * Customize during a demo and never reached the chat).
 *
 * For each page (Settings → Account, a Settings sub-page, and two pages that
 * used to be Customize: Models and Apps), plus hop sequences across them, at
 * desktop and phone widths it:
 *
 * - opens a chat, then the page (and any hops after it);
 * - on desktop, requires exactly one visible, unobscured "Back to Chats"
 *   button in the top bar;
 * - on phones, requires the arrow to the agents to be the only button there,
 *   as on every other page (DITTO-5142), and Ditto to be one tap from them;
 * - requires every other visible back control to say the same thing (no
 *   "Back to app" / "Back to agents" / "Back to account" detours);
 * - takes that way out and requires the same chat to be showing again;
 * - on desktop, reopens the page and requires Escape to do the same.
 *
 * Run against `bun run simulator --host 127.0.0.1 --port 3001` (or set
 * SIMULATOR_URL). Screenshots land in artifacts/settings-exit/.
 */
import { strict as assert } from "node:assert"
import { mkdir } from "node:fs/promises"
import { chromium, type Page } from "playwright"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001").replace(
  /\/$/,
  ""
)
const OUT = process.env.SETTINGS_EXIT_ARTIFACTS ?? "artifacts/settings-exit"
await mkdir(OUT, { recursive: true })

const VIEWPORTS = [
  { label: "desktop", width: 1440, height: 900 },
  { label: "desktop-1024", width: 1024, height: 768 },
  { label: "mobile", width: 390, height: 844 },
] as const

type PageStep = { tab: string; surface: "account" | "settings" }
type PageCase = PageStep & { label: string; hops?: readonly PageStep[] }

const PAGES: readonly PageCase[] = [
  { label: "settings-account", tab: "general", surface: "account" },
  { label: "settings-appearance", tab: "preferences", surface: "settings" },
  // Former Customize pages are Settings pages now (DITTO-2472).
  { label: "settings-models", tab: "models", surface: "settings" },
  { label: "settings-apps", tab: "apps", surface: "settings" },
  // The demo's path: Settings, into what was Customize, back out to Settings
  // pages, repeatedly. One Back must still reach the chat.
  {
    label: "hop-account-models-apps-appearance",
    tab: "general",
    surface: "account",
    hops: [
      { tab: "models", surface: "settings" },
      { tab: "apps", surface: "settings" },
      { tab: "preferences", surface: "settings" },
    ],
  },
  {
    label: "hop-models-account-agents-account",
    tab: "models",
    surface: "settings",
    hops: [
      { tab: "general", surface: "account" },
      { tab: "agents", surface: "settings" },
      { tab: "general", surface: "account" },
    ],
  },
]

const BACK_NAME = /^Back to Chats$/

const browser = await chromium.launch({ headless: true })
const failures: string[] = []
const passes: string[] = []

type Snapshot = { surfaces: string[]; url: string; chat: boolean }

async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(() => ({
    surfaces: [...document.querySelectorAll("[data-main-surface]")]
      .filter((node) => (node as HTMLElement).checkVisibility())
      .map((node) => node.getAttribute("data-main-surface") ?? ""),
    url: location.pathname + location.search,
    chat: !!document.querySelector(".messages-scroll-view")?.checkVisibility(),
  }))
}

const CONFIG_SURFACES = new Set(["settings", "account", "ai", "connections"])

async function waitForChat(page: Page, url: string, where: string) {
  try {
    await page.waitForFunction(
      ({ url, config }) => {
        const open = [...document.querySelectorAll("[data-main-surface]")]
          .filter((node) => (node as HTMLElement).checkVisibility())
          .some((node) =>
            config.includes(node.getAttribute("data-main-surface") ?? "")
          )
        return (
          !open &&
          location.pathname + location.search === url &&
          !!document.querySelector(".messages-scroll-view")?.checkVisibility()
        )
      },
      { url, config: [...CONFIG_SURFACES] },
      { timeout: 8_000 }
    )
  } catch {
    const now = await snapshot(page)
    throw new Error(
      `${where}: did not return to the chat (${url}); now ${JSON.stringify(now)}`
    )
  }
}

async function openPage(page: Page, target: PageStep, where: string) {
  await page.evaluate(
    (tab) => window.__dittoSimulator!.openSettingsTab(tab as never),
    target.tab
  )
  // SETTINGS_EXIT_ANY_SURFACE=1 accepts any configuration surface, so the
  // same script can run against a build from before DITTO-2472 (where these
  // pages were the separate "ai"/"connections" surfaces) as a negative control.
  // Wait for the requested page itself: on a hop the shared Settings
  // surface is already visible, so waiting for it would pass even if the tab
  // never switched. Account (general) is its own landing surface.
  const selector = process.env.SETTINGS_EXIT_ANY_SURFACE
    ? [...CONFIG_SURFACES].map((s) => `[data-main-surface="${s}"]`).join(", ")
    : target.tab === "general"
      ? '[data-main-surface="account"]'
      : `.settings-surface-scroll[data-settings-tab="${target.tab}"]`
  await page
    .locator(selector)
    .first()
    .waitFor({ state: "visible", timeout: 10_000 })
    .catch(async () => {
      throw new Error(
        `${where}: ${target.surface} tab ${target.tab} never opened; ${JSON.stringify(await snapshot(page))}`
      )
    })
  await page.waitForTimeout(300)
}

async function visibleBackLabels(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("button")]
      .filter((button) => button.checkVisibility())
      .map(
        (button) =>
          button.getAttribute("aria-label") ?? button.textContent?.trim() ?? ""
      )
      .filter((name) => /^Back to\b/.test(name))
  )
}

async function visibleBackButtons(page: Page, mobile: boolean) {
  const buttons = mobile
    ? page.locator(".studio-header-leading > button")
    : page.locator(".shell-header").getByRole("button", { name: BACK_NAME })
  const count = await buttons.count()
  const usable: number[] = []
  for (let index = 0; index < count; index++) {
    const ok = await buttons.nth(index).evaluate((node) => {
      const element = node as HTMLElement
      if (!element.checkVisibility()) return false
      const box = element.getBoundingClientRect()
      if (box.width < 24 || box.height < 24) return false
      if (box.right <= 0 || box.left >= innerWidth) return false
      if (box.bottom <= 0 || box.top >= innerHeight) return false
      const hit = document.elementFromPoint(
        box.left + box.width / 2,
        box.top + box.height / 2
      )
      return !!hit && (hit === element || element.contains(hit))
    })
    if (ok) usable.push(index)
  }
  return { buttons, usable }
}

for (const viewport of VIEWPORTS) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
  })
  const page = await context.newPage()
  const mobile = viewport.label === "mobile"
  const exitName = mobile ? "arrow to the agents" : '"Back to Chats" button'
  page.on("pageerror", (error) =>
    failures.push(`${viewport.label}: pageerror: ${error.message}`)
  )
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(() => !!window.__dittoSimulator, null, {
    timeout: 30_000,
  })

  for (const target of PAGES) {
    const where = `${viewport.label}/${target.label}`
    try {
      await page.evaluate(() => window.__dittoSimulator!.openMainThread())
      await page
        .locator(".messages-scroll-view")
        .waitFor({ state: "visible", timeout: 15_000 })
      await page.waitForTimeout(300)
      const chatUrl = (await snapshot(page)).url

      await openPage(page, target, where)
      for (const hop of target.hops ?? [])
        await openPage(page, hop, `${where} → ${hop.tab}`)
      const { buttons, usable } = await visibleBackButtons(page, mobile)
      await page.screenshot({ path: `${OUT}/${where.replace("/", "-")}.png` })
      assert.equal(
        usable.length,
        1,
        `${where}: expected exactly one visible ${exitName} in the top bar, found ${usable.length} (of ${await buttons.count()} in the DOM)`
      )
      const detours = (await visibleBackLabels(page)).filter(
        (name) => mobile || !BACK_NAME.test(name)
      )
      assert.deepEqual(
        detours,
        [],
        `${where}: back controls that do not return to the chat: ${detours.join(", ")}`
      )
      await buttons.nth(usable[0]).click()
      if (mobile) {
        const agents = page.getByRole("dialog", {
          name: "App menu",
          exact: true,
        })
        await agents.waitFor({ state: "visible", timeout: 10_000 })
        await agents.getByRole("button", { name: "Ditto", exact: true }).click()
      }
      await waitForChat(page, chatUrl, `${where} back button`)

      // Settings must not bounce back at any point in a settling window, not
      // just at one sampled instant.
      const reopened = await page
        .waitForFunction(
          (config) =>
            [...document.querySelectorAll("[data-main-surface]")].some(
              (node) =>
                (node as HTMLElement).checkVisibility() &&
                config.includes(node.getAttribute("data-main-surface") ?? "")
            ),
          [...CONFIG_SURFACES],
          { timeout: 2_000 }
        )
        .then(() => true)
        .catch((error) => {
          if (error instanceof Error && error.name === "TimeoutError")
            return false
          throw error
        })
      const settled = await snapshot(page)
      if (
        reopened ||
        settled.surfaces.some((surface) => CONFIG_SURFACES.has(surface))
      )
        throw new Error(
          `${where}: Settings reopened after Back: ${JSON.stringify(settled)}`
        )

      if (viewport.label.startsWith("desktop")) {
        await openPage(page, target, `${where} (escape)`)
        for (const hop of target.hops ?? [])
          await openPage(page, hop, `${where} (escape) → ${hop.tab}`)
        await page.keyboard.press("Escape")
        await waitForChat(page, chatUrl, `${where} Escape`)
      }
      passes.push(where)
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error))
      await page
        .screenshot({ path: `${OUT}/${where.replace("/", "-")}-failure.png` })
        .catch(() => undefined)
    }
  }
  await context.close()
}

await browser.close()
console.log(JSON.stringify({ passes, failures }, null, 2))
if (failures.length) {
  console.error(`settings-exit: ${failures.length} failure(s)`)
  process.exit(1)
}
console.log(`settings-exit: ${passes.length} page/viewport cases passed`)
