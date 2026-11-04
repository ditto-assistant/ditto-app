import { afterEach, describe, expect, it } from "vitest"
import { createJumpLatestPress, softKeyboardOpen } from "./jumpLatestPress"

const press = (pointerType: string) => {
  const handlers = createJumpLatestPress()
  handlers.onPointerDown(new PointerEvent("pointerdown", { pointerType }))
  const mouseDown = new MouseEvent("mousedown", { cancelable: true })
  handlers.onMouseDown(mouseDown)
  return { handlers, mouseDown }
}

const focusComposer = (): HTMLTextAreaElement => {
  const textarea = document.createElement("textarea")
  document.body.append(textarea)
  textarea.focus()
  return textarea
}

afterEach(() => {
  document.body.className = ""
  document.body.replaceChildren()
})

describe("createJumpLatestPress", () => {
  it("keeps focus through the press itself", () => {
    expect(press("touch").mouseDown.defaultPrevented).toBe(true)
  })

  it("drops a hidden keyboard's leftover composer focus on a touch jump", () => {
    const textarea = focusComposer()
    const { handlers } = press("touch")
    handlers.release()
    expect(document.activeElement).not.toBe(textarea)
  })

  it("keeps the composer focused while the soft keyboard is open", () => {
    for (const open of ["kb-open", "ios-keyboard-open"]) {
      document.body.className = open
      const textarea = focusComposer()
      expect(softKeyboardOpen()).toBe(true)
      const { handlers } = press("touch")
      handlers.release()
      expect(document.activeElement).toBe(textarea)
    }
  })

  it("keeps a mouse user typing", () => {
    const textarea = focusComposer()
    const { handlers } = press("mouse")
    handlers.release()
    expect(document.activeElement).toBe(textarea)
  })

  it("leaves a focused non-editable control alone", () => {
    const button = document.createElement("button")
    document.body.append(button)
    button.focus()
    const { handlers } = press("touch")
    handlers.release()
    expect(document.activeElement).toBe(button)
  })
})
