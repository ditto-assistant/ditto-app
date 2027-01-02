/**
 * Formal TLA-ts spec for `src/lib/viewport/iosViewportPanGuard.ts`.
 *
 * Models `installIOSViewportPanGuard()` touch tracking (`onStart`, `onMove`,
 * `onEnd`) and `canScrollFor()` edge checks (normal and `column-reverse`)
 * in half-pixel integer units so TLC explores sub-pixel 120Hz ProMotion
 * drags, multi-touch pinch transitions, mid-touch guard installation, and
 * native drag control exemptions.
 */

const MAX_OPS = 5

let ops = 0
let keyboardOpen = true
let isNativeControl = false
let reversed = false
// Scroller state: max = 2, scrollTop in [0, 2] for normal or [-2, 0] for column-reverse
let scrollTop = 0
const SCROLL_MAX = 2

// Touch state (coordinates in half-pixels: 2 units = 1.0px)
let touchCount: 0 | 1 | 2 = 0
let fingerY = 4
let lastY = -1 // -1 models null
let dragOriginY = -1
let unblockedPanActive = false
let panBlocked = false
let falsePreventDefault = false

function stepBudget(): boolean {
  if (ops >= MAX_OPS) return false
  ops = ops + 1
  return true
}

/** Exact port of `canScrollFor` in `iosViewportPanGuard.ts`. */
function canScroll(direction: "up" | "down"): boolean {
  const atTop = reversed ? scrollTop <= -SCROLL_MAX : scrollTop <= 0
  const atBottom = reversed ? scrollTop >= 0 : scrollTop >= SCROLL_MAX
  return direction === "down" ? !atTop : !atBottom
}

/** Mirrors fixed `onMove` in `iosViewportPanGuard.ts`. */
function applyTouchMove(deltaHalfPx: number): void {
  if (touchCount !== 1) return
  const nextY = fingerY + deltaHalfPx
  if (nextY < 0 || nextY > 10) return
  fingerY = nextY
  if (lastY === -1) {
    lastY = fingerY
    dragOriginY = fingerY
    return
  }
  const dyHalf = fingerY - lastY
  const absDyHalf = dyHalf < 0 ? -dyHalf : dyHalf
  if (absDyHalf < 2) return
  lastY = fingerY
  if (!keyboardOpen) return
  if (isNativeControl) return
  const dir: "up" | "down" = dyHalf > 0 ? "down" : "up"
  if (!canScroll(dir)) {
    panBlocked = true
    if (!keyboardOpen || isNativeControl || touchCount !== 1) {
      falsePreventDefault = true
    }
  }
}

export function touchStartOneFinger(): void {
  if (!stepBudget() || touchCount !== 0) return
  touchCount = 1
  fingerY = 4
  lastY = 4
  dragOriginY = 4
  unblockedPanActive = true
  panBlocked = false
}

export function touchStartSecondFinger(): void {
  if (!stepBudget() || touchCount !== 1) return
  touchCount = 2
  lastY = -1
  dragOriginY = -1
  unblockedPanActive = false
}

export function touchEndOneOfTwo(): void {
  if (!stepBudget() || touchCount !== 2) return
  touchCount = 1
  lastY = fingerY
  dragOriginY = fingerY
  unblockedPanActive = true
  panBlocked = false
}

export function touchEndAll(): void {
  if (!stepBudget() || touchCount === 0) return
  touchCount = 0
  lastY = -1
  dragOriginY = -1
  unblockedPanActive = false
  panBlocked = false
}

/** Models guard installed while a single finger is already touching the screen. */
export function installMidTouch(): void {
  if (!stepBudget() || touchCount !== 0) return
  touchCount = 1
  fingerY = 4
  lastY = -1
  dragOriginY = -1
  unblockedPanActive = true
  panBlocked = false
}

export function moveHalfPxDown(): void {
  if (!stepBudget()) return
  applyTouchMove(1)
}

export function moveHalfPxUp(): void {
  if (!stepBudget()) return
  applyTouchMove(-1)
}

export function moveOnePxDown(): void {
  if (!stepBudget()) return
  applyTouchMove(2)
}

export function moveOnePxUp(): void {
  if (!stepBudget()) return
  applyTouchMove(-2)
}

export function toggleKeyboard(): void {
  if (!stepBudget() || touchCount !== 0) return
  keyboardOpen = !keyboardOpen
}

export function toggleNativeControl(): void {
  if (!stepBudget() || touchCount !== 0) return
  isNativeControl = !isNativeControl
}

export function switchToColumnReverseAtBottom(): void {
  if (!stepBudget() || touchCount !== 0) return
  reversed = true
  scrollTop = 0
}

export function switchToNormalAtTop(): void {
  if (!stepBudget() || touchCount !== 0) return
  reversed = false
  scrollTop = 0
}

/**
 * When the keyboard is open on a non-native-control target whose scroller
 * cannot consume the drag direction, a single-finger displacement of >= 1px
 * (`>= 2` half-pixels) from the gesture origin must trigger `preventDefault()`.
 */
export function invNoUnblockedPanBeyondThreshold(): boolean {
  if (
    !unblockedPanActive ||
    touchCount !== 1 ||
    !keyboardOpen ||
    isNativeControl ||
    dragOriginY === -1
  ) {
    return true
  }
  const netHalf = fingerY - dragOriginY
  const absNet = netHalf < 0 ? -netHalf : netHalf
  if (absNet < 2) return true
  const dir: "up" | "down" = netHalf > 0 ? "down" : "up"
  if (canScroll(dir)) return true
  return panBlocked
}

/** `preventDefault()` must never fire when keyboard is closed or on native controls. */
export function invNoFalsePreventDefault(): boolean {
  return !falsePreventDefault
}

/**
 * Edge symmetry: at top edge `down` is blocked and `up` is allowed; at bottom
 * edge `up` is blocked and `down` is allowed, for both normal and column-reverse.
 */
export function invScrollEdgeSymmetry(): boolean {
  const atTop = reversed ? scrollTop === -SCROLL_MAX : scrollTop === 0
  const atBottom = reversed ? scrollTop === 0 : scrollTop === SCROLL_MAX
  if (atTop && canScroll("down")) return false
  if (atBottom && canScroll("up")) return false
  return true
}
