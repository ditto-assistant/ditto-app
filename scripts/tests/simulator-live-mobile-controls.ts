#!/usr/bin/env bun
/**
 * One set of voice controls per live call on phones (DITTO-3042).
 *
 * SIMULATOR_URL=http://127.0.0.1:3026 bun scripts/tests/simulator-live-mobile-controls.ts
 * LIVE_CONTROLS_ARTIFACT_DIR=/absolute/dir saves one screenshot per case/phase.
 *
 * The orb is mounted through the simulator-devtools preview hook, because the
 * simulator gates real voice sessions. The expanded view and a real call are
 * preview QA, not this probe. Desktop is the control: its composer keeps the
 * Live button beside Send, so an orb that hides controls everywhere fails.
 */
import { mkdir } from "node:fs/promises"
import { chromium, type Page } from "playwright"
import { version } from "../../package.json"
import { openMobileAppMenu } from "./simulator-agent-chats"

const baseURL = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3026"
const artifactDir = process.env.LIVE_CONTROLS_ARTIFACT_DIR
if (artifactDir) await mkdir(artifactDir, { recursive: true })

const widths = [320, 375, 390, 430, 768, 1023, 1440]
const states = ["connecting", "listening", "resume_unavailable"] as const
const surfaces = ["home", "agent"] as const

interface Controls {
  dictation: number
  composerLive: number
  headerLive: number
  send: number
  stop: number
  mute: number
  expand: number
  end: number
  restart: number
  unreachable: string[]
  sendCovered: boolean
}

const failures: string[] = []
let measured = 0
const measuredStates = new Set<string>()
const check = (ok: boolean, id: string, what: string) => {
  if (!ok) failures.push(`${id}: ${what}`)
}

/** Visible controls, and whether a real tap on each dock control lands. */
async function controls(page: Page): Promise<Controls> {
  return page.evaluate(() => {
    const visible = (selector: string) =>
      Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(
        (el) => {
          const r = el.getBoundingClientRect()
          return (
            r.width > 0 &&
            r.height > 0 &&
            getComputedStyle(el).visibility !== "hidden"
          )
        }
      )
    const tappable = (el: HTMLElement) => {
      const r = el.getBoundingClientRect()
      const hit = document.elementFromPoint(
        r.left + r.width / 2,
        r.top + r.height / 2
      )
      return !!hit && el.contains(hit)
    }
    const launcher = (placement: string) =>
      visible(
        `[data-testid="live-mode-launcher"][data-placement="${placement}"]`
      ).length
    const send = visible('[aria-label="Send message"]')
    return {
      dictation: visible('[aria-label="Dictate message"]').length,
      composerLive: launcher("composer"),
      headerLive: launcher("header"),
      send: send.length,
      stop: visible('[aria-label="Stop generation"]').length,
      mute: visible(
        '.live-dock-capsule [aria-label="Mute microphone"], .live-dock-capsule [aria-label="Unmute microphone"]'
      ).length,
      expand: visible('[aria-label="Expand live mode"]').length,
      end: visible('[aria-label="End live mode"]').length,
      restart: visible('[aria-label="Start new call"]').length,
      unreachable: visible(".live-dock-capsule button")
        .filter((el) => !tappable(el))
        .map((el) => el.getAttribute("aria-label") ?? "unlabelled"),
      sendCovered: send.some((el) => !tappable(el)),
    }
  })
}

const browser = await chromium.launch({
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
  ],
})
try {
  for (const width of widths) {
    for (const surface of surfaces) {
      const compact = width < 1024
      const context = await browser.newContext({
        viewport: { width, height: 844 },
        colorScheme: "light",
        permissions: ["microphone"],
        hasTouch: compact,
        isMobile: compact,
      })
      const page = await context.newPage()
      page.setDefaultTimeout(20_000)
      await page.addInitScript((dismissed) => {
        localStorage.setItem(
          "whats-new-dismissed-versions",
          JSON.stringify([dismissed])
        )
      }, version)
      const response = await page.goto(baseURL, {
        waitUntil: "domcontentloaded",
      })
      if (!response?.ok()) throw new Error(`navigation: ${response?.status()}`)
      const textarea = page.locator('[data-testid="chat-composer-textarea"]')
      await textarea.first().waitFor()
      if (surface === "agent") await openAgentChat(page, compact)
      await page
        .locator(
          '[data-testid="live-mode-launcher"][data-placement="composer"]'
        )
        .waitFor()
      await page.waitForTimeout(500)
      const id = `${width}-${surface}`
      const idle = await controls(page)
      check(idle.composerLive === 1, id, `idle: one Live ${json(idle)}`)
      if (compact)
        check(idle.dictation === 1, id, `idle: one mic ${json(idle)}`)

      for (const state of states) {
        const ok = await page.evaluate((next) => {
          if (!window.__dittoLiveDockPreview) return false
          window.__dittoLiveDockPreview({
            state: next,
            level: 0.3,
            agent: "Research agent",
            caption: next === "listening" ? "open memory settings" : null,
          })
          return true
        }, state)
        if (!ok) throw new Error("missing __dittoLiveDockPreview")
        await page
          .locator(`[data-testid="live-orb"][data-state="${state}"]`)
          .waitFor()
        await page.waitForTimeout(500)
        const phase = `${id}-${state}`
        const live = await controls(page)
        measured++
        measuredStates.add(state)
        const lost = state === "resume_unavailable"
        // The dock is always complete and reachable ...
        check(live.mute === (lost ? 0 : 1), phase, `mute ${json(live)}`)
        check(live.restart === (lost ? 1 : 0), phase, `restart ${json(live)}`)
        check(live.expand === 1, phase, `expand ${json(live)}`)
        check(live.end === 1, phase, `end ${json(live)}`)
        check(live.unreachable.length === 0, phase, `covered ${json(live)}`)
        check(live.headerLive === 0, phase, `header Live ${json(live)}`)
        // ... and on phones it is the only set; text can still be sent.
        check(live.send === 1, phase, `one Send ${json(live)}`)
        check(!live.sendCovered, phase, "Send covered by the dock")
        check(
          live.composerLive === (compact ? 0 : 1),
          phase,
          `composer Live ${json(live)}`
        )
        if (compact)
          check(live.dictation === 0, phase, `second mic ${json(live)}`)
        if (artifactDir && state === "listening")
          await page.screenshot({ path: `${artifactDir}/${phase}.png` })
      }

      if (compact) {
        // A draft during the call keeps Send and brings no voice control back.
        await textarea.first().fill("Text during the call")
        const draft = await controls(page)
        check(
          draft.send === 1 && draft.dictation === 0 && draft.composerLive === 0,
          id,
          `draft ${json(draft)}`
        )
        await textarea.first().fill("")
      }
      // Ending the call from the dock gives the composer its controls back.
      await page.locator('[aria-label="End live mode"]').click()
      await page
        .locator('[data-testid="live-orb"]')
        .waitFor({ state: "hidden" })
      await page.waitForTimeout(200)
      const ended = await controls(page)
      check(ended.composerLive === 1, id, `ended: Live ${json(ended)}`)
      if (compact) check(ended.dictation === 1, id, `ended: mic ${json(ended)}`)
      await context.close()
    }
  }
} finally {
  await browser.close()
}

/** Open the mock Ops agent (connector rows share the class), and prove the header left Main's chat. */
async function openAgentChat(page: Page, compact: boolean) {
  const title = page.locator("[data-header-page-title]").first()
  await title.waitFor()
  const before = await title.textContent()
  if (compact) await openMobileAppMenu(page)
  const row = page
    .locator("button.bot-row__open")
    .filter({ hasText: "Ops agent", visible: true })
    .first()
  await row.waitFor()
  await row.click()
  await page.waitForFunction(
    (was) =>
      document.querySelector("[data-header-page-title]")?.textContent !== was,
    before
  )
  if (compact)
    await page
      .getByRole("dialog", { name: "App menu", exact: true })
      .waitFor({ state: "detached" })
}

function json(value: unknown): string {
  return JSON.stringify(value)
}

const expected = widths.length * surfaces.length * states.length
if (measured !== expected)
  failures.push(`coverage: measured ${measured} of ${expected}`)
console.log(
  JSON.stringify(
    {
      ok: failures.length === 0,
      measured,
      expected,
      widths,
      surfaces,
      states: [...measuredStates],
      failureCount: failures.length,
      failures: failures.slice(0, 40),
    },
    null,
    2
  )
)
if (failures.length) process.exit(1)
