import { describe, expect, it } from "vitest"
import {
  computeIOSKeyboardViewportState,
  IOS_KEYBOARD_TARGET_ATTRIBUTE,
  isIOSKeyboardTargetFocused,
} from "./iosKeyboardViewport"

const makeTextarea = () => {
  const textarea = document.createElement("textarea")
  textarea.setAttribute(IOS_KEYBOARD_TARGET_ATTRIBUTE, "true")
  document.body.appendChild(textarea)
  return textarea
}

describe("iosKeyboardViewport", () => {
  it("detects keyboard-open state when the composer is focused and viewport contracts", () => {
    const textarea = makeTextarea()

    const state = computeIOSKeyboardViewportState({
      baselineHeight: 844,
      visualViewportHeight: 520,
      visualViewportOffsetTop: 0,
      activeElement: textarea,
    })

    expect(state).toMatchObject({
      hasKeyboardTargetFocus: true,
      isKeyboardOpen: true,
      keyboardHeight: 324,
    })

    textarea.remove()
  })

  it("ignores viewport contractions when the composer is not focused", () => {
    const input = document.createElement("input")
    document.body.appendChild(input)

    const state = computeIOSKeyboardViewportState({
      baselineHeight: 844,
      visualViewportHeight: 520,
      visualViewportOffsetTop: 0,
      activeElement: input,
    })

    expect(state.isKeyboardOpen).toBe(false)
    expect(state.keyboardHeight).toBe(0)

    input.remove()
  })

  it("does not treat small viewport changes as keyboard-open state", () => {
    const textarea = makeTextarea()

    const state = computeIOSKeyboardViewportState({
      baselineHeight: 844,
      visualViewportHeight: 760,
      visualViewportOffsetTop: 0,
      activeElement: textarea,
    })

    expect(state.isKeyboardOpen).toBe(false)
    expect(state.keyboardHeight).toBe(0)

    textarea.remove()
  })

  it("accounts for visual viewport offset when calculating keyboard height", () => {
    const textarea = makeTextarea()

    const state = computeIOSKeyboardViewportState({
      baselineHeight: 844,
      visualViewportHeight: 500,
      visualViewportOffsetTop: 44,
      activeElement: textarea,
    })

    expect(state.isKeyboardOpen).toBe(true)
    expect(state.keyboardHeight).toBe(300)

    textarea.remove()
  })

  it("recognizes keyboard targets by data attribute", () => {
    const textarea = makeTextarea()

    expect(isIOSKeyboardTargetFocused(textarea)).toBe(true)

    textarea.remove()
  })
})
