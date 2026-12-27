/**
 * Formal TLA-ts spec for `src/lib/androidViewportKeyboard.ts`.
 *
 * Imports `createAndroidViewportKeyboardTracker` directly and explores
 * portrait/landscape rotations, early orientation-change events before width
 * updates, split-screen resizes, invalid zero-height samples, and resets.
 */

import {
  ANDROID_KEYBOARD_THRESHOLD_PX,
  type AndroidViewportKeyboardState,
  createAndroidViewportKeyboardTracker,
} from "./androidViewportKeyboard.ts"

const PORTRAIT_W = 400
const PORTRAIT_H = 800
const LANDSCAPE_W = 800
const LANDSCAPE_H = 400
const MAX_OPS = 5

const tracker = createAndroidViewportKeyboardTracker(PORTRAIT_W, PORTRAIT_H)
let lastState: AndroidViewportKeyboardState = {
  keyboardOpen: false,
  baselineWidth: PORTRAIT_W,
  baselineHeight: PORTRAIT_H,
  baselineReset: false,
}
let invalidSampleMutatedState = false
let earlyOrientationMutatedState = false
let fullLandscapeFalseKeyboard = false
let ops = 0

export function openKeyboardPortrait(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  lastState = tracker.update({ width: PORTRAIT_W, height: 500 })
}

export function closeKeyboardPortrait(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  lastState = tracker.update({ width: PORTRAIT_W, height: PORTRAIT_H })
}

export function rotateToLandscapeEarlyHeight(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  const prev = lastState
  const next = tracker.update({
    width: prev.baselineWidth,
    height: LANDSCAPE_H,
    orientationChanged: true,
  })
  if (
    prev.baselineWidth > 0 &&
    (next.keyboardOpen !== prev.keyboardOpen ||
      next.baselineWidth !== prev.baselineWidth ||
      next.baselineHeight !== prev.baselineHeight ||
      next.baselineReset)
  ) {
    earlyOrientationMutatedState = true
  }
  lastState = next
}

export function rotateToLandscapeClosed(): void {
  if (ops >= MAX_OPS || lastState.baselineWidth === LANDSCAPE_W) return
  ops = ops + 1
  const next = tracker.update({
    width: LANDSCAPE_W,
    height: LANDSCAPE_H,
    orientationChanged: true,
    availableHeight: LANDSCAPE_H,
  })
  if (next.keyboardOpen) {
    fullLandscapeFalseKeyboard = true
  }
  lastState = next
}

export function closeKeyboardLandscape(): void {
  if (ops >= MAX_OPS || lastState.baselineWidth !== LANDSCAPE_W) return
  ops = ops + 1
  const next = tracker.update({
    width: LANDSCAPE_W,
    height: LANDSCAPE_H,
  })
  if (next.keyboardOpen) {
    fullLandscapeFalseKeyboard = true
  }
  lastState = next
}

export function rotateToLandscapeWithKeyboard(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  lastState = tracker.update({
    width: LANDSCAPE_W,
    height: 200,
    orientationChanged: true,
    availableHeight: LANDSCAPE_H,
  })
}

export function rotateBackToPortraitClosed(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  lastState = tracker.update({
    width: PORTRAIT_W,
    height: PORTRAIT_H,
    orientationChanged: true,
    availableHeight: PORTRAIT_H,
  })
}

export function splitScreenNarrow(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  lastState = tracker.update({ width: 250, height: 400 })
}

export function invalidZeroHeight(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  const prev = lastState
  const next = tracker.update({ width: PORTRAIT_W, height: 0 })
  if (
    next.keyboardOpen !== prev.keyboardOpen ||
    next.baselineWidth !== prev.baselineWidth ||
    next.baselineHeight !== prev.baselineHeight ||
    next.baselineReset
  ) {
    invalidSampleMutatedState = true
  }
  lastState = next
}

export function resetPortrait(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  tracker.reset(PORTRAIT_W, PORTRAIT_H)
  lastState = {
    keyboardOpen: false,
    baselineWidth: PORTRAIT_W,
    baselineHeight: PORTRAIT_H,
    baselineReset: false,
  }
}

export function invPositiveBaselines(): boolean {
  return lastState.baselineWidth > 0 && lastState.baselineHeight > 0
}

export function invInvalidSamplePreservesState(): boolean {
  return !invalidSampleMutatedState
}

export function invEarlyOrientationPreservesState(): boolean {
  return !earlyOrientationMutatedState
}

export function invFullLandscapeNeverLatchesKeyboard(): boolean {
  return !fullLandscapeFalseKeyboard
}

export function invThresholdConstantPositive(): boolean {
  return ANDROID_KEYBOARD_THRESHOLD_PX > 0
}
