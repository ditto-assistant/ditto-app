/**
 * Swallow the stray taps that follow a trip to a native surface.
 *
 * The camera activity, the photo picker and the file chooser all pause the
 * WebView. When control comes back, the WebView can replay the tail of the
 * touch that dismissed the native surface (and the user's next tap may land
 * before the page has re-laid out), so a "click" reaches whatever DOM sits
 * under the finger: a menu item, the send button, a recall toggle. For a short
 * window after the return, pointer, touch, mouse and click events are stopped
 * in the capture phase before any app handler sees them.
 */

export const STRAY_INPUT_GUARD_MS = 400

const GUARDED_EVENTS = [
  "pointerdown",
  "pointerup",
  "touchstart",
  "touchend",
  "mousedown",
  "mouseup",
  "click",
  "contextmenu",
] as const

let guardUntil = 0
let releaseTimer: ReturnType<typeof setTimeout> | undefined
let installed = false

function swallow(event: Event): void {
  if (performance.now() >= guardUntil) return
  event.preventDefault()
  event.stopImmediatePropagation()
}

function install(): void {
  if (installed || typeof window === "undefined") return
  installed = true
  for (const type of GUARDED_EVENTS) {
    window.addEventListener(type, swallow, { capture: true, passive: false })
  }
}

function uninstall(): void {
  if (!installed || typeof window === "undefined") return
  installed = false
  for (const type of GUARDED_EVENTS) {
    window.removeEventListener(type, swallow, { capture: true })
  }
}

/**
 * Drop pointer input for `ms` from now. Calls while a guard is active extend
 * it; the listeners are removed once the last window has passed.
 */
export function guardStrayInput(ms: number = STRAY_INPUT_GUARD_MS): void {
  if (typeof window === "undefined") return
  guardUntil = Math.max(guardUntil, performance.now() + ms)
  install()
  if (releaseTimer !== undefined) clearTimeout(releaseTimer)
  releaseTimer = setTimeout(
    () => {
      releaseTimer = undefined
      uninstall()
    },
    Math.max(0, guardUntil - performance.now())
  )
}

/** Test seam: drop any active guard immediately. */
export function resetStrayInputGuard(): void {
  guardUntil = 0
  if (releaseTimer !== undefined) clearTimeout(releaseTimer)
  releaseTimer = undefined
  uninstall()
}
