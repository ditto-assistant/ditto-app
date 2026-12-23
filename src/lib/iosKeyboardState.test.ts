import { describe, expect, it } from "vitest"
import {
  evaluateIOSKeyboardState,
  getEditableElement,
} from "./iosKeyboardState"

describe("evaluateIOSKeyboardState", () => {
  it("opens when an editable element is focused and the viewport is compressed", () => {
    const textarea = document.createElement("textarea")

    const result = evaluateIOSKeyboardState({
      initialHeight: 800,
      viewportHeight: 520,
      activeElement: textarea,
      dismissedKeyboardFocus: null,
    })

    expect(result.isKeyboardOpen).toBe(true)
    expect(result.keyboardHeight).toBe(280)
    expect(result.nextInitialHeight).toBe(800)
    expect(result.dismissedKeyboardFocus).toBeNull()
  })

  it("suppresses a stale focused element after a deliberate keyboard dismissal", () => {
    const textarea = document.createElement("textarea")

    const result = evaluateIOSKeyboardState({
      initialHeight: 800,
      viewportHeight: 520,
      activeElement: textarea,
      dismissedKeyboardFocus: textarea,
    })

    expect(result.isKeyboardOpen).toBe(false)
    expect(result.keyboardHeight).toBe(280)
    expect(result.nextInitialHeight).toBe(800)
    expect(result.dismissedKeyboardFocus).toBe(textarea)
  })

  it("clears dismissed focus suppression once the viewport recovers", () => {
    const textarea = document.createElement("textarea")

    const result = evaluateIOSKeyboardState({
      initialHeight: 800,
      viewportHeight: 800,
      activeElement: textarea,
      dismissedKeyboardFocus: textarea,
    })

    expect(result.isKeyboardOpen).toBe(false)
    expect(result.keyboardHeight).toBe(0)
    expect(result.dismissedKeyboardFocus).toBeNull()
  })

  it("allows a new editable focus to reopen the keyboard state", () => {
    const dismissedTextarea = document.createElement("textarea")
    const nextInput = document.createElement("input")

    const result = evaluateIOSKeyboardState({
      initialHeight: 800,
      viewportHeight: 520,
      activeElement: nextInput,
      dismissedKeyboardFocus: dismissedTextarea,
    })

    expect(result.isKeyboardOpen).toBe(true)
    expect(result.dismissedKeyboardFocus).toBeNull()
  })
})

describe("getEditableElement", () => {
  it("detects editable controls and ignores non-editable elements", () => {
    const textarea = document.createElement("textarea")
    const input = document.createElement("input")
    const select = document.createElement("select")
    const div = document.createElement("div")
    const editableDiv = document.createElement("div")
    editableDiv.setAttribute("contenteditable", "true")

    expect(getEditableElement(textarea)).toBe(textarea)
    expect(getEditableElement(input)).toBe(input)
    expect(getEditableElement(select)).toBe(select)
    expect(getEditableElement(editableDiv)).toBe(editableDiv)
    expect(getEditableElement(div)).toBeNull()
    expect(getEditableElement(null)).toBeNull()
  })
})
