import { afterEach, describe, expect, it, vi } from "vitest"
import {
  countRepeatedNames,
  moveFocusAfterAttachmentRemoval,
} from "./attachmentRemoval"

describe("countRepeatedNames", () => {
  it("numbers only the names that repeat", () => {
    expect(countRepeatedNames(["image.png", "a.pdf", "image.png"])).toEqual([
      { name: "image.png", n: 1, total: 2 },
      { name: "a.pdf", n: 1, total: 1 },
      { name: "image.png", n: 2, total: 2 },
    ])
  })
})

describe("moveFocusAfterAttachmentRemoval", () => {
  afterEach(() => {
    // Ends any focus hold or held-key guard a test left running.
    window.dispatchEvent(new KeyboardEvent("keyup"))
    document.dispatchEvent(new Event("pointerdown"))
    document.body.replaceChildren()
  })

  function setup(count: number) {
    const tray = document.createElement("div")
    tray.setAttribute("data-attachment-tray", "")
    const composer = document.createElement("textarea")
    const buttons = Array.from({ length: count }, () => {
      const button = document.createElement("button")
      button.setAttribute("data-attachment-remove", "")
      button.addEventListener("click", (event) => {
        moveFocusAfterAttachmentRemoval(event, () => composer)
        button.remove()
      })
      tray.append(button)
      return button
    })
    document.body.append(tray, composer)
    const press = (button: HTMLElement, detail = 0) => {
      button.focus()
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail }))
    }
    return { buttons, composer, press }
  }

  it("goes to the next button, then the previous one, then the composer", async () => {
    const { buttons, composer, press } = setup(3)
    press(buttons[1]!)
    await vi.waitFor(() =>
      expect(document.activeElement === buttons[2]).toBe(true)
    )
    press(buttons[2]!)
    await vi.waitFor(() =>
      expect(document.activeElement === buttons[0]).toBe(true)
    )
    press(buttons[0]!)
    await vi.waitFor(() =>
      expect(document.activeElement === composer).toBe(true)
    )
  })

  it("leaves focus alone after a pointer press", async () => {
    const { buttons, press } = setup(1)
    press(buttons[0]!, 1)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(document.activeElement === document.body).toBe(true)
  })

  it("keeps a held Enter from reaching the next control until it is released", () => {
    const { buttons, composer, press } = setup(1)
    const onKeyDown = vi.fn()
    composer.addEventListener("keydown", onKeyDown)
    const enter = (repeat: boolean) =>
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
        repeat,
      })
    press(buttons[0]!)
    const held = enter(true)
    composer.dispatchEvent(held)
    expect(held.defaultPrevented).toBe(true)
    expect(onKeyDown).not.toHaveBeenCalled()
    composer.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }))
    composer.dispatchEvent(enter(false))
    expect(onKeyDown).toHaveBeenCalledTimes(1)
  })
})
