import { describe, expect, it } from "vitest"
import { isComposingKey } from "./isComposingKey"

const key = (init: KeyboardEventInit & { keyCode?: number }) => {
  const event = new KeyboardEvent("keydown", init)
  if (init.keyCode !== undefined) {
    Object.defineProperty(event, "keyCode", { value: init.keyCode })
  }
  return event
}

describe("isComposingKey", () => {
  it("treats an in-progress composition as composing", () => {
    expect(isComposingKey(key({ key: "Enter", isComposing: true }))).toBe(true)
  })

  it("treats legacy keyCode 229 as composing after isComposing has cleared", () => {
    expect(
      isComposingKey(key({ key: "Enter", isComposing: false, keyCode: 229 }))
    ).toBe(true)
  })

  it("leaves an ordinary Enter as a command", () => {
    expect(
      isComposingKey(key({ key: "Enter", isComposing: false, keyCode: 13 }))
    ).toBe(false)
  })
})
