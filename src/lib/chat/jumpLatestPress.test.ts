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

  describe("keyboard activation (DITTO-4100)", () => {
    const layout = () => {
      const shell = document.createElement("main")
      shell.tabIndex = -1
      const feed = document.createElement("div")
      const pill = document.createElement("button")
      feed.append(pill)
      const composer = document.createElement("div")
      composer.setAttribute("contenteditable", "true")
      composer.dataset.testid = "chat-composer-textarea"
      shell.append(feed, composer)
      document.body.append(shell)
      return { shell, pill, composer }
    }

    const activate = (pill: HTMLElement) => {
      pill.focus()
      // Enter or Space: no pointer events before the click.
      createJumpLatestPress().release(pill)
    }

    it("moves focus from the focused pill to the message input", () => {
      const { pill, composer } = layout()
      activate(pill)
      expect(document.activeElement).toBe(composer)
    })

    it("moves focus to the connector composer field", () => {
      const { pill, composer } = layout()
      composer.remove()
      const field = document.createElement("textarea")
      field.className = "connector-composer-field"
      pill.parentElement?.parentElement?.append(field)
      activate(pill)
      expect(document.activeElement).toBe(field)
    })

    it("skips a disabled or hidden input and falls back to the region", () => {
      const { shell, pill, composer } = layout()
      composer.setAttribute("contenteditable", "false")
      const hidden = document.createElement("textarea")
      hidden.className = "connector-composer-field"
      const wrapper = document.createElement("div")
      wrapper.setAttribute("aria-hidden", "true")
      wrapper.append(hidden)
      shell.append(wrapper)
      activate(pill)
      expect(document.activeElement).toBe(shell)
    })

    it("keeps a touch press on a still-focused pill on the touch path", () => {
      const { pill, composer } = layout()
      pill.focus()
      const { handlers } = press("touch")
      handlers.release(pill)
      expect(document.activeElement).not.toBe(composer)
    })

    it("does not move focus when a pointer press left the pill unfocused", () => {
      const { pill, composer } = layout()
      const other = document.createElement("button")
      document.body.append(other)
      other.focus()
      const { handlers } = press("mouse")
      handlers.release(pill)
      expect(document.activeElement).toBe(other)
      expect(document.activeElement).not.toBe(composer)
    })
  })
})
