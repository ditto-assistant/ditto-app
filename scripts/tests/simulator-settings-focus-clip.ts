#!/usr/bin/env bun
/**
 * Keyboard focus rings on Settings fields are never clipped (DITTO-2878).
 *
 * SIMULATOR_URL=http://127.0.0.1:4173/ bun scripts/tests/simulator-settings-focus-clip.ts
 * FOCUS_CLIP_SCREENSHOTS=.tmp/focus-clip saves one PNG per clipped field.
 *
 * A field's focus ring (outline plus offset, or a box-shadow spread) paints
 * outside its border box. Settings scroll owners sat flush against their
 * fields, so the ring of a first-column field such as Account > First name
 * was cut off on the left. For every Settings tab, at desktop, narrow and
 * phone-width windows with a mouse and keyboard, in the light and dark themes, the probe
 * Tab-focuses each visible text field, measures how far its ring reaches past
 * the border box, and fails when any ancestor that clips overflow hides part
 * of it. Fields are scrolled to the centre of their scroller first, so only
 * a ring the user can never see whole counts.
 *
 * Coverage guards: every case must find the Account first-name field, and a
 * run that measured no ring at all is a failure.
 */
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { chromium, type Page } from "playwright"
import { version } from "../../package.json"
import type { SettingsSurfaceTab } from "../../src/hooks/useHomeScreen"

const base = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173/").replace(
  /\/?$/,
  "/"
)
const shots = process.env.FOCUS_CLIP_SCREENSHOTS

type Theme = "light" | "dark"
const themes: Theme[] = ["light", "dark"]
const viewports = [
  { id: "desktop", width: 1440, height: 900 },
  { id: "narrow", width: 700, height: 900 },
  { id: "phone-width", width: 420, height: 900 },
]
const tabs: SettingsSurfaceTab[] = [
  "general",
  "preferences",
  "instructions",
  "skills",
  "keyboard",
  "notifications",
  "friends",
  "groups",
  "usage",
  "receipts",
  "referrals",
  "feedback",
  "apps",
  "agents",
  "workflows",
  "archived",
  "ditto-code",
  "models",
  "voice",
  "storage",
  "mcp",
  "ditto-mcp",
  "security",
  "secrets",
  "consoles",
  "import",
  "passport",
  "teleport",
  "dev",
  "danger",
  "about",
]
const FIELDS =
  "input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=hidden]):not([type=file]):not([type=color]), textarea, select"

type Clip = {
  field: string
  ring: number
  clipped: { left: number; right: number; top: number; bottom: number }
  by: string
}

const failures: string[] = []
let measured = 0
let firstNameSeen = 0

async function load(page: Page, theme: Theme) {
  await page.addInitScript(
    ({ dismissed }) => {
      localStorage.setItem("ditto-simulator-email", "focus-clip@omniaura.ai")
      localStorage.setItem(
        "whats-new-dismissed-versions",
        JSON.stringify([dismissed])
      )
    },
    { dismissed: version }
  )
  const url = new URL(base)
  url.searchParams.set("shell", "v2")
  url.searchParams.set("snapshotTheme", theme)
  await page.goto(url.href, { waitUntil: "commit", timeout: 20_000 })
  await page.waitForFunction(
    () =>
      !!window.__dittoSimulator && !!document.querySelector("#main-content"),
    undefined,
    { timeout: 30_000 }
  )
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if ((await page.locator('[data-slot="dialog-overlay"]').count()) === 0)
      break
    await page.keyboard.press("Escape")
    await page.waitForTimeout(250)
  }
}

/** Focus each visible field from the keyboard and measure its ring's clip. */
async function measureTab(
  page: Page
): Promise<{ count: number; clips: Clip[] }> {
  const count = await page.evaluate((selector) => {
    const fields = [...document.querySelectorAll<HTMLElement>(selector)]
    const visible = fields.filter((el) => {
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && !el.closest("[hidden], [inert]")
    })
    visible.forEach((el, i) => el.setAttribute("data-focus-clip", String(i)))
    return visible.length
  }, FIELDS)
  const clips: Clip[] = []
  let measuredHere = 0
  for (let i = 0; i < count; i += 1) {
    // A Tab press puts Chromium in keyboard modality, so a following
    // programmatic focus matches :focus-visible like real Tab focus does.
    await page.keyboard.press("Shift")
    await page.keyboard.press("Tab")
    const result = await page.evaluate((index) => {
      const el = document.querySelector<HTMLElement>(
        `[data-focus-clip="${index}"]`
      )
      if (!el) return null
      el.scrollIntoView({ block: "center", inline: "nearest" })
      el.focus({ preventScroll: true })
      if (document.activeElement !== el) return null
      const s = getComputedStyle(el)
      let ring = 0
      if (s.outlineStyle !== "none")
        ring = Math.max(
          ring,
          parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset)
        )
      for (const layer of s.boxShadow.split(/,(?![^(]*\))/)) {
        if (layer.includes("inset") || layer.trim() === "none") continue
        if (/(rgba\((?:[^,)]*,){3}|\/)\s*0\)|transparent/.test(layer)) continue
        const lengths = (layer.match(/-?[\d.]+px/g) ?? []).map(parseFloat)
        const [x = 0, y = 0, blur = 0, spread = 0] = lengths
        ring = Math.max(
          ring,
          spread + Math.max(Math.abs(x), Math.abs(y)) + blur / 2
        )
      }
      const r = el.getBoundingClientRect()
      const name =
        el.getAttribute("name") ||
        el.getAttribute("aria-label") ||
        el.getAttribute("placeholder") ||
        el.id ||
        el.tagName.toLowerCase()
      if (ring <= 0) return { name, ring, clip: null }
      const ringBox = {
        left: r.left - ring,
        right: r.right + ring,
        top: r.top - ring,
        bottom: r.bottom + ring,
      }
      let worst: {
        left: number
        right: number
        top: number
        bottom: number
        by: string
      } | null = null
      for (let a = el.parentElement; a; a = a.parentElement) {
        const as = getComputedStyle(a)
        const clipsX = as.overflowX !== "visible"
        const clipsY = as.overflowY !== "visible"
        if (!clipsX && !clipsY) continue
        const ar = a.getBoundingClientRect()
        const box = {
          left: ar.left + parseFloat(as.borderLeftWidth),
          right: ar.left + parseFloat(as.borderLeftWidth) + a.clientWidth,
          top: ar.top + parseFloat(as.borderTopWidth),
          bottom: ar.top + parseFloat(as.borderTopWidth) + a.clientHeight,
        }
        // A field that does not fit its scroller vertically can never show
        // its whole ring; only judge sides the field itself fits within.
        const fitsY = r.top >= box.top && r.bottom <= box.bottom
        const cut = {
          left: clipsX ? Math.max(0, box.left - ringBox.left) : 0,
          right: clipsX ? Math.max(0, ringBox.right - box.right) : 0,
          top: clipsY && fitsY ? Math.max(0, box.top - ringBox.top) : 0,
          bottom:
            clipsY && fitsY ? Math.max(0, ringBox.bottom - box.bottom) : 0,
        }
        const total = cut.left + cut.right + cut.top + cut.bottom
        if (
          total > 0.5 &&
          (!worst ||
            total > worst.left + worst.right + worst.top + worst.bottom)
        )
          worst = {
            ...cut,
            by:
              a.tagName.toLowerCase() +
              (a.className && typeof a.className === "string"
                ? "." + a.className.trim().split(/\s+/).slice(0, 3).join(".")
                : ""),
          }
      }
      return { name, ring, clip: worst }
    }, i)
    if (!result || result.ring <= 0) continue
    measuredHere += 1
    if (result.name === "firstName") firstNameSeen += 1
    if (result.clip) {
      const { by, ...clipped } = result.clip
      clips.push({ field: result.name, ring: result.ring, clipped, by })
    }
  }
  measured += measuredHere
  return { count: measuredHere, clips }
}

const browser = await chromium.launch()
try {
  for (const theme of themes) {
    for (const viewport of viewports) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        colorScheme: theme,
      })
      const page = await context.newPage()
      await load(page, theme)
      for (const tab of tabs) {
        const label = `${theme}/${viewport.id}/${tab}`
        await page.evaluate(
          (t) => window.__dittoSimulator!.openSettingsTab(t),
          tab
        )
        await page.waitForTimeout(700)
        const { count, clips } = await measureTab(page)
        console.log(
          `${label}: fields with a ring=${count} clipped=${clips.length}`
        )
        for (const clip of clips) {
          const sides = Object.entries(clip.clipped)
            .filter(([, px]) => px > 0)
            .map(([side, px]) => `${side} ${px.toFixed(1)}px`)
            .join(", ")
          failures.push(
            `${label}: ${clip.field} ring ${clip.ring}px clipped (${sides}) by ${clip.by}`
          )
          if (shots) {
            mkdirSync(shots, { recursive: true })
            await page.screenshot({
              path: join(
                shots,
                `${label.replaceAll("/", "-")}-${clip.field.replace(/\W+/g, "_")}.png`
              ),
            })
          }
        }
      }
      await context.close()
    }
  }
} finally {
  await browser.close()
}

const cases = themes.length * viewports.length
if (firstNameSeen < cases)
  failures.push(
    `Account first name measured in ${firstNameSeen} of ${cases} cases`
  )
if (measured === 0) failures.push("no focus ring was measured")
console.log(`measured=${measured} failures=${failures.length}`)
if (failures.length) {
  console.error(failures.join("\n"))
  process.exit(1)
}
