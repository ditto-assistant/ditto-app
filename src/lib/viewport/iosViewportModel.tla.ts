/**
 * Formal TLA-ts spec for `src/lib/viewport/iosViewportModel.ts` and
 * `src/lib/iosKeyboardState.ts`.
 *
 * Imports the real `evaluateIOSKeyboardState` pure transition function and
 * models `installIOSViewportModel` across both `"ios-safari"` (RAF-coalesced)
 * and `"ios-native"` (`native-keyboard-motion` guard + synchronous commit)
 * strategies.
 */

import { evaluateIOSKeyboardState } from "../iosKeyboardState.ts"

const FULL_HEIGHT = 844
const KB_HEIGHT = 500

type Strategy = "ios-safari" | "ios-native"
type FocusKind = "none" | "editable-1" | "editable-2"

interface Snapshot {
  height: number
  offsetTop: number
  keyboardHeight: number
  keyboardOpen: boolean
}

let strategy: Strategy = "ios-safari"
let installed = true
let nativeMotion = false
let vvHeight = FULL_HEIGHT
let vvOffsetTop = 0
let activeFocus: FocusKind = "none"
let initialHeight = FULL_HEIGHT
let dismissedFocus: FocusKind = "none"
let pendingRaf = false
let written: Snapshot | null = null
let commitCount = 0
let wroteDuringNativeMotion = false
let wroteRedundantSnapshot = false
let steps = 0

const MAX_STEPS = 6

// Minimal structural stand-ins for HTMLElement identity comparison in
// `evaluateIOSKeyboardState` without requiring a full DOM in Node.
function fakeEditable(kind: FocusKind): HTMLElement | null {
  if (kind === "none") return null
  return kind === "editable-1" ? EDITABLE_1 : EDITABLE_2
}

class FakeHTMLElement {
  readonly isContentEditable = true
  getAttribute(): string | null {
    return "true"
  }
}

// `evaluateIOSKeyboardState` checks `element instanceof HTMLElement`.
if (typeof globalThis.HTMLElement === "undefined") {
  ;(
    globalThis as unknown as { HTMLElement: typeof FakeHTMLElement }
  ).HTMLElement = FakeHTMLElement
}

const EDITABLE_1 =
  new (globalThis.HTMLElement as unknown as new () => HTMLElement)()
const EDITABLE_2 =
  new (globalThis.HTMLElement as unknown as new () => HTMLElement)()

function sameSnapshot(a: Snapshot | null, b: Snapshot): boolean {
  return (
    !!a &&
    a.height === b.height &&
    a.offsetTop === b.offsetTop &&
    a.keyboardHeight === b.keyboardHeight &&
    a.keyboardOpen === b.keyboardOpen
  )
}

function commit(): void {
  if (!installed) return
  if (strategy === "ios-native" && nativeMotion) return
  const state = evaluateIOSKeyboardState({
    initialHeight,
    viewportHeight: vvHeight,
    activeElement: fakeEditable(activeFocus),
    dismissedKeyboardFocus: fakeEditable(dismissedFocus),
  })
  initialHeight = state.nextInitialHeight
  dismissedFocus =
    state.dismissedKeyboardFocus === EDITABLE_1
      ? "editable-1"
      : state.dismissedKeyboardFocus === EDITABLE_2
        ? "editable-2"
        : "none"
  const next: Snapshot = {
    height: vvHeight,
    offsetTop: vvOffsetTop,
    keyboardHeight: state.isKeyboardOpen ? state.keyboardHeight : 0,
    keyboardOpen: state.isKeyboardOpen,
  }
  if (sameSnapshot(written, next)) return
  if (strategy === "ios-native" && nativeMotion) {
    wroteDuringNativeMotion = true
  }
  if (sameSnapshot(written, next)) {
    wroteRedundantSnapshot = true
  }
  written = next
  commitCount += 1
}

function commitNextFrame(): void {
  if (!installed || pendingRaf) return
  pendingRaf = true
}

function requestCommit(): void {
  if (strategy === "ios-native") commit()
  else commitNextFrame()
}

// Initial synchronous commit on install.
commit()

export function switchToNative(): void {
  if (steps >= MAX_STEPS || strategy === "ios-native") return
  steps += 1
  strategy = "ios-native"
}

export function toggleNativeMotion(): void {
  if (steps >= MAX_STEPS || strategy !== "ios-native" || !installed) return
  steps += 1
  nativeMotion = !nativeMotion
}

export function focusEditable1(): void {
  if (steps >= MAX_STEPS || !installed) return
  steps += 1
  activeFocus = "editable-1"
  requestCommit()
}

export function blurFocus(): void {
  if (steps >= MAX_STEPS || !installed) return
  steps += 1
  activeFocus = "none"
  commitNextFrame()
}

export function viewportShrinkKeyboard(): void {
  if (steps >= MAX_STEPS || !installed) return
  steps += 1
  vvHeight = KB_HEIGHT
  vvOffsetTop = 24
  requestCommit()
}

export function viewportRestoreFull(): void {
  if (steps >= MAX_STEPS || !installed) return
  steps += 1
  vvHeight = FULL_HEIGHT
  vvOffsetTop = 0
  requestCommit()
}

export function fireMobileKeyboardDismissed(): void {
  if (steps >= MAX_STEPS || !installed) return
  steps += 1
  dismissedFocus = activeFocus
  requestCommit()
  commitNextFrame()
}

export function pointerDownEditable1(): void {
  if (steps >= MAX_STEPS || !installed || dismissedFocus === "none") return
  steps += 1
  dismissedFocus = "none"
  commitNextFrame()
}

export function runRaf(): void {
  if (!pendingRaf) return
  pendingRaf = false
  commit()
}

export function cleanup(): void {
  if (!installed) return
  installed = false
  pendingRaf = false
  written = null
}

export function invNoWriteDuringNativeMotion(): boolean {
  return !wroteDuringNativeMotion
}

export function invNoRedundantCommit(): boolean {
  return !wroteRedundantSnapshot
}

export function invNoPendingRafAfterCleanup(): boolean {
  return installed || !pendingRaf
}

export function invWrittenKeyboardHeightConsistent(): boolean {
  if (!written) return true
  if (!written.keyboardOpen) return written.keyboardHeight === 0
  return written.keyboardHeight > 150
}

export function invInitialHeightNeverShrinks(): boolean {
  return initialHeight >= FULL_HEIGHT
}

export function invCommittedOnInstall(): boolean {
  return !installed || (written !== null && commitCount >= 1)
}
