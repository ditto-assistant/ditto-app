/**
 * Formal TLA-ts spec for `src/lib/chat/jumpLatestPress.ts`.
 *
 * Models `createJumpLatestPress` and `focusAfterJump` over `FormalDomSurface`:
 * - Keyboard activation (pill holds focus and `!wasTouch`) moves focus to the
 *   nearest focusable composer input, or the `#main-content` fallback when no
 *   composer is focusable, so hiding the pill never drops focus to `<body>`.
 * - Touch press while the soft keyboard is closed blurs any leftover focused
 *   editable element so Android Chrome does not summon Gboard on tap.
 * - Touch press while the soft keyboard is open preserves editable focus.
 * - Mouse/pen press preserves editable focus (cancels mousedown, does not blur).
 * - `release()` always clears `touchPress` so an earlier touch press never
 *   leaks into a subsequent keyboard activation.
 */

import { FormalDomSurface } from "../../tla/env/dom.ts"

const dom = new FormalDomSurface()

type ActiveElement = "body" | "composer" | "pill" | "fallback"

let activeElement: ActiveElement = "body"
let softKeyboardOpen = false
let composerFocusable = true
let touchPress = false
let lastReleaseMovedToBodyFromPill = false
let lastTouchClosedLeftEditableFocused = false
let lastTouchOpenBlurredEditable = false
let lastMouseBlurredEditable = false
let ops = 0
const MAX_OPS = 4

function syncDomFocus(): void {
  if (activeElement === "composer") {
    dom.focus()
  } else {
    dom.blur()
  }
}

export function focusComposer(): void {
  if (ops >= MAX_OPS || !composerFocusable) return
  ops = ops + 1
  activeElement = "composer"
  syncDomFocus()
}

export function focusPillViaKeyboard(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  activeElement = "pill"
  syncDomFocus()
}

export function toggleSoftKeyboard(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  softKeyboardOpen = !softKeyboardOpen
}

export function toggleComposerFocusable(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  composerFocusable = !composerFocusable
  if (!composerFocusable && activeElement === "composer") {
    activeElement = "body"
    syncDomFocus()
  }
}

export function pointerDownTouch(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  touchPress = true
}

export function pointerDownMouse(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  touchPress = false
}

export function releasePill(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  const wasTouch = touchPress
  const wasPillFocused = activeElement === "pill"
  const wasComposerFocused = activeElement === "composer"
  touchPress = false

  if (!wasTouch && wasPillFocused) {
    // focusAfterJump(pill)
    if (composerFocusable) {
      activeElement = "composer"
    } else {
      activeElement = "fallback"
    }
    syncDomFocus()
    const landed = activeElement as ActiveElement
    if (landed === "body" || landed === "pill") {
      lastReleaseMovedToBodyFromPill = true
    }
    return
  }

  if (!wasTouch || softKeyboardOpen) {
    // Keep existing focus
    if (
      wasTouch &&
      softKeyboardOpen &&
      wasComposerFocused &&
      activeElement !== "composer"
    ) {
      lastTouchOpenBlurredEditable = true
    }
    if (!wasTouch && wasComposerFocused && activeElement !== "composer") {
      lastMouseBlurredEditable = true
    }
    return
  }

  // Touch press with soft keyboard closed: blur leftover editable focus.
  if (activeElement === "composer") {
    activeElement = "body"
    syncDomFocus()
  }
  const remaining = activeElement as ActiveElement
  if (remaining === "composer") {
    lastTouchClosedLeftEditableFocused = true
  }
}

export function invKeyboardActivationNeverDropsToBody(): boolean {
  return !lastReleaseMovedToBodyFromPill
}

export function invTouchClosedKeyboardBlursEditable(): boolean {
  return !lastTouchClosedLeftEditableFocused
}

export function invTouchOpenKeyboardPreservesFocus(): boolean {
  return !lastTouchOpenBlurredEditable
}

export function invMousePreservesEditableFocus(): boolean {
  return !lastMouseBlurredEditable
}

export function invDomFocusMatchesComposer(): boolean {
  return dom.focused === (activeElement === "composer")
}
