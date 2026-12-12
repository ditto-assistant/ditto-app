import { createSignal } from "solid-js"
import { track } from "@/lib/analytics"

/**
 * Whether Pixel, the animated companion over the chat composer, is shown.
 *
 * People can dismiss Pixel with its X button and turn it back on in Settings →
 * General → Appearance ("Show Pixel"). The choice is saved on this device,
 * like interface motion.
 *
 * Every dismissal and re-enable is a product analytics event (`pixel`), and
 * the first time Pixel appears in a page load is a `shown` event, so the
 * dismissal rate is `dismiss / shown` per platform. `track()` sends both to
 * Plausible and to our first-party `analytics_events` table
 * (`/api/v5/analytics/events`), under the same opt-out and privacy rules as
 * every other event.
 */
export const PIXEL_COMPANION_STORAGE_KEY = "ditto-pixel-companion"

const HIDDEN = "hidden"

/** Where a change came from, sent as the event's `source`. */
export type PixelCompanionChangeSource = "composer" | "settings" | "undo"

function readPreference(): boolean {
  try {
    return localStorage.getItem(PIXEL_COMPANION_STORAGE_KEY) !== HIDDEN
  } catch {
    return true
  }
}

const [enabled, setEnabledSignal] = createSignal(readPreference())

/** True while Pixel should be shown over the composer. */
export const pixelCompanionEnabled = enabled

/**
 * The layout Pixel is on, matching the companion's own breakpoint: under
 * 768px wide it is the phone-sized Pixel.
 */
export function pixelCompanionPlatform(): "mobile" | "desktop" {
  try {
    return window.innerWidth < 768 ? "mobile" : "desktop"
  } catch {
    return "desktop"
  }
}

/** Show or hide Pixel, save the choice on this device, and record it. */
export function setPixelCompanionEnabled(
  next: boolean,
  source: PixelCompanionChangeSource
): void {
  setEnabledSignal(next)
  try {
    if (next) localStorage.removeItem(PIXEL_COMPANION_STORAGE_KEY)
    else localStorage.setItem(PIXEL_COMPANION_STORAGE_KEY, HIDDEN)
  } catch {
    // Storage blocked: the choice still holds for this page load.
  }
  track("pixel", {
    action: next ? "restore" : "dismiss",
    source,
    platform: pixelCompanionPlatform(),
  })
}

let shownThisLoad = false

/** Whether this page load already recorded Pixel being shown. */
export function pixelCompanionShownRecorded(): boolean {
  return shownThisLoad
}

/**
 * Whether someone can see Pixel right now: it has a box, the tab is in front,
 * nothing fades or hides it (the composer tucks Pixel away with opacity 0 and
 * Jump to latest with visibility: hidden, both keeping its box), and no
 * ancestor is hidden from people (the phone's directory keeps the chat stage
 * mounted underneath with `aria-hidden`/`inert`).
 */
export function pixelCompanionOnScreen(el: Element): boolean {
  try {
    if (document.visibilityState === "hidden") return false
    if (el.getClientRects().length === 0) return false
    for (let node: Element | null = el; node; node = node.parentElement) {
      const style = window.getComputedStyle(node)
      if (Number(style.opacity) === 0 || style.visibility !== "visible") {
        return false
      }
    }
    return !el.closest('[aria-hidden="true"], [inert]')
  } catch {
    return false
  }
}

/**
 * Record that Pixel appeared, once per page load: the denominator of the
 * dismissal rate. Agent switches and remounts in the same load do not count.
 */
export function notePixelCompanionShown(): void {
  if (shownThisLoad) return
  shownThisLoad = true
  track("pixel", { action: "shown", platform: pixelCompanionPlatform() })
}

if (typeof window !== "undefined") {
  // Another tab changed the setting: follow it without recording again.
  window.addEventListener("storage", (event) => {
    if (event.key !== PIXEL_COMPANION_STORAGE_KEY) return
    setEnabledSignal(readPreference())
  })
}

/** Test-only: forget the per-load `shown` event and re-read storage. */
export function resetPixelCompanionPreferenceForTests(): void {
  shownThisLoad = false
  setEnabledSignal(readPreference())
}
