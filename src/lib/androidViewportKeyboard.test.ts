import { describe, expect, it } from "vitest"
import {
  ANDROID_KEYBOARD_THRESHOLD_PX,
  createAndroidViewportKeyboardTracker,
} from "./androidViewportKeyboard"

describe("createAndroidViewportKeyboardTracker", () => {
  it("detects a soft keyboard open and close at constant width", () => {
    const tracker = createAndroidViewportKeyboardTracker(390, 844)

    const opened = tracker.update({ width: 390, height: 520 })
    expect(opened.keyboardOpen).toBe(true)
    expect(opened.baselineHeight).toBe(844)
    expect(opened.baselineReset).toBe(false)

    const closed = tracker.update({ width: 390, height: 844 })
    expect(closed.keyboardOpen).toBe(false)
    expect(closed.baselineHeight).toBe(844)
  })

  it("resets baseline on portrait-to-landscape rotation instead of latching kb-open", () => {
    const tracker = createAndroidViewportKeyboardTracker(390, 844)

    // Portrait (390x844) rotated to landscape (844x390): height shrank by 454px
    // (> 150px), which a height-only tracker misclassifies as an open keyboard.
    const rotated = tracker.update({
      width: 844,
      height: 390,
      orientationChanged: true,
    })
    expect(rotated.keyboardOpen).toBe(false)
    expect(rotated.baselineReset).toBe(true)
    expect(rotated.baselineWidth).toBe(844)
    expect(rotated.baselineHeight).toBe(390)

    // Subsequent resize event without orientationChanged flag keeps landscape baseline.
    const settled = tracker.update({ width: 844, height: 390 })
    expect(settled.keyboardOpen).toBe(false)

    // Opening the keyboard in landscape still triggers kb-open accurately.
    const landscapeKeyboard = tracker.update({
      width: 844,
      height: 390 - ANDROID_KEYBOARD_THRESHOLD_PX - 20,
    })
    expect(landscapeKeyboard.keyboardOpen).toBe(true)
  })

  it("resets baseline on width-driven split-screen or foldable resize without orientationchange", () => {
    const tracker = createAndroidViewportKeyboardTracker(390, 844)

    const split = tracker.update({ width: 520, height: 600 })
    expect(split.keyboardOpen).toBe(false)
    expect(split.baselineReset).toBe(true)
    expect(split.baselineWidth).toBe(520)
    expect(split.baselineHeight).toBe(600)
  })

  it("raises baseline when browser chrome hides without triggering keyboard state", () => {
    const tracker = createAndroidViewportKeyboardTracker(390, 800)
    const expanded = tracker.update({ width: 390, height: 860 })
    expect(expanded.keyboardOpen).toBe(false)
    expect(expanded.baselineHeight).toBe(860)
  })

  it("preserves kb-open when rotating with the keyboard still open and clears it on close", () => {
    const tracker = createAndroidViewportKeyboardTracker(412, 915)
    expect(tracker.update({ width: 412, height: 560 }).keyboardOpen).toBe(true)

    const rotatedOpen = tracker.update({
      width: 915,
      height: 210,
      orientationChanged: true,
    })
    expect(rotatedOpen.keyboardOpen).toBe(true)
    expect(rotatedOpen.baselineReset).toBe(true)
    expect(rotatedOpen.baselineWidth).toBe(915)
    expect(rotatedOpen.baselineHeight).toBe(412)

    const closedLandscape = tracker.update({ width: 915, height: 412 })
    expect(closedLandscape.keyboardOpen).toBe(false)
    expect(closedLandscape.baselineHeight).toBe(412)
  })

  it("clears kb-open when rotation dismisses the keyboard", () => {
    const tracker = createAndroidViewportKeyboardTracker(412, 915)
    expect(tracker.update({ width: 412, height: 560 }).keyboardOpen).toBe(true)

    const rotatedClosed = tracker.update({
      width: 915,
      height: 360,
      orientationChanged: true,
    })
    expect(rotatedClosed.keyboardOpen).toBe(false)
    expect(rotatedClosed.baselineReset).toBe(true)
    expect(rotatedClosed.baselineHeight).toBe(360)
  })

  it("ignores a stale pre-rotation sample and preserves kb-open when rotated resize arrives", () => {
    const tracker = createAndroidViewportKeyboardTracker(412, 915)
    expect(tracker.update({ width: 412, height: 560 }).keyboardOpen).toBe(true)

    // Orientation event arrives before visualViewport has updated from portrait width.
    const stale = tracker.update({
      width: 412,
      height: 560,
      orientationChanged: true,
    })
    expect(stale.keyboardOpen).toBe(true)
    expect(stale.baselineReset).toBe(false)
    expect(stale.baselineHeight).toBe(915)

    // Subsequent visualViewport resize delivers rotated landscape dimensions with keyboard open.
    const rotated = tracker.update({
      width: 915,
      height: 210,
      orientationChanged: false,
    })
    expect(rotated.keyboardOpen).toBe(true)
    expect(rotated.baselineReset).toBe(true)
    expect(rotated.baselineHeight).toBe(412)
  })

  it("preserves closed keyboard state if orientationchange updates height before width", () => {
    const tracker = createAndroidViewportKeyboardTracker(412, 915)
    const partial = tracker.update({
      width: 412,
      height: 412,
      orientationChanged: true,
    })
    expect(partial.keyboardOpen).toBe(false)
    expect(partial.baselineReset).toBe(false)
  })

  it("uses landscape available height on wide devices so a dismissed keyboard stays closed", () => {
    const tracker = createAndroidViewportKeyboardTracker(800, 1280)
    expect(tracker.update({ width: 800, height: 850 }).keyboardOpen).toBe(true)

    const rotatedClosed = tracker.update({
      width: 1280,
      height: 600,
      orientationChanged: true,
      availableHeight: 600,
    })
    expect(rotatedClosed.keyboardOpen).toBe(false)
    expect(rotatedClosed.baselineHeight).toBe(600)

    const settled = tracker.update({ width: 1280, height: 600 })
    expect(settled.keyboardOpen).toBe(false)
  })

  it("does not erase open keyboard state on an invalid zero-height sample before rotation", () => {
    const tracker = createAndroidViewportKeyboardTracker(412, 915)
    expect(tracker.update({ width: 412, height: 560 }).keyboardOpen).toBe(true)

    const invalid = tracker.update({ width: 412, height: 0 })
    expect(invalid.keyboardOpen).toBe(true)

    const rotatedOpen = tracker.update({
      width: 915,
      height: 210,
      orientationChanged: true,
    })
    expect(rotatedOpen.keyboardOpen).toBe(true)
    expect(rotatedOpen.baselineHeight).toBe(412)
  })

  it("does not treat a width-only split-screen resize as an axis swap", () => {
    const originalScreen = window.screen
    Object.defineProperty(window, "screen", {
      configurable: true,
      value: { availWidth: 1280, availHeight: 800 },
    })
    try {
      const tracker = createAndroidViewportKeyboardTracker(844, 390)
      expect(tracker.update({ width: 844, height: 200 }).keyboardOpen).toBe(
        true
      )

      const splitClosed = tracker.update({ width: 420, height: 390 })
      expect(splitClosed.keyboardOpen).toBe(false)
      expect(splitClosed.baselineReset).toBe(true)
      expect(splitClosed.baselineHeight).toBe(390)
    } finally {
      Object.defineProperty(window, "screen", {
        configurable: true,
        value: originalScreen,
      })
    }
  })
})
