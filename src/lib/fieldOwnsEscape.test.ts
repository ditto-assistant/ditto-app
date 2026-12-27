import { afterEach, describe, expect, it } from "vitest"
import { filledTextField, yieldEscapeToFilledField } from "./fieldOwnsEscape"

const escapeFrom = (target: EventTarget, keys: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    ...keys,
    bubbles: true,
    cancelable: true,
  })
  Object.defineProperty(event, "target", { value: target })
  return event
}

afterEach(() => {
  document.body.innerHTML = ""
})

describe("filledTextField", () => {
  it("returns a textarea or text input only when it holds text", () => {
    const textarea = document.createElement("textarea")
    const input = document.createElement("input")
    document.body.append(textarea, input)

    expect(filledTextField(textarea)).toBeNull()
    expect(filledTextField(input)).toBeNull()

    textarea.value = "Every Monday, summarize my inbox"
    input.value = "slack"
    expect(filledTextField(textarea)).toBe(textarea)
    expect(filledTextField(input)).toBe(input)
  })

  it("ignores non-text inputs, disabled and read-only fields", () => {
    const checkbox = document.createElement("input")
    checkbox.type = "checkbox"
    checkbox.value = "on"
    const disabled = document.createElement("textarea")
    disabled.value = "x"
    disabled.disabled = true
    const readOnly = document.createElement("input")
    readOnly.value = "x"
    readOnly.readOnly = true
    document.body.append(checkbox, disabled, readOnly)

    expect(filledTextField(checkbox)).toBeNull()
    expect(filledTextField(disabled)).toBeNull()
    expect(filledTextField(readOnly)).toBeNull()
    expect(filledTextField(document.body)).toBeNull()
    expect(filledTextField(null)).toBeNull()
  })

  it("treats a contenteditable with text as filled", () => {
    const editor = document.createElement("div")
    editor.setAttribute("contenteditable", "true")
    // jsdom does not compute isContentEditable.
    Object.defineProperty(editor, "isContentEditable", { value: true })
    document.body.append(editor)

    expect(filledTextField(editor)).toBeNull()
    editor.textContent = "draft"
    expect(filledTextField(editor)).toBe(editor)
  })
})

describe("yieldEscapeToFilledField", () => {
  it.each([
    { isComposing: true, keyCode: 27 },
    { isComposing: false, keyCode: 229 },
  ])("leaves Escape to the input method ($keyCode)", (keys) => {
    const search = document.createElement("input")
    search.type = "search"
    document.body.append(search)
    search.focus()
    const seen: string[] = []
    search.addEventListener("input", () => seen.push(search.value))

    for (const value of ["候補", ""]) {
      search.value = value
      const event = escapeFrom(search, keys)
      expect(yieldEscapeToFilledField(event)).toBe(true)
      expect(event.defaultPrevented).toBe(false)
      expect(search.value).toBe(value)
      expect(seen).toEqual([])
      expect(document.activeElement).toBe(search)
    }
    expect(yieldEscapeToFilledField(escapeFrom(search))).toBe(false)
  })

  it("blurs a filled textarea and keeps its text", () => {
    const textarea = document.createElement("textarea")
    textarea.value = "Every Monday, summarize my inbox"
    document.body.append(textarea)
    textarea.focus()

    expect(yieldEscapeToFilledField(escapeFrom(textarea))).toBe(true)
    expect(document.activeElement).not.toBe(textarea)
    expect(textarea.value).toBe("Every Monday, summarize my inbox")
  })

  it("clears a filled search box, reports the input, and keeps focus", () => {
    const search = document.createElement("input")
    search.type = "search"
    search.value = "slack"
    document.body.append(search)
    search.focus()
    const seen: string[] = []
    search.addEventListener("input", () => seen.push(search.value))
    const event = escapeFrom(search)

    expect(yieldEscapeToFilledField(event)).toBe(true)
    expect(search.value).toBe("")
    expect(seen).toEqual([""])
    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(search)
  })

  it("does not take Escape from an empty field", () => {
    const textarea = document.createElement("textarea")
    document.body.append(textarea)
    textarea.focus()

    expect(yieldEscapeToFilledField(escapeFrom(textarea))).toBe(false)
    expect(document.activeElement).toBe(textarea)
  })
})
