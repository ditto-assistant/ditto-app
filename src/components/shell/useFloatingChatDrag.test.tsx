import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import { useFloatingChatDrag } from "./useFloatingChatDrag"
import { FLOATING_CHAT_OFFSET_KEY } from "./floatingChatPosition"

afterEach(() => {
  cleanup()
  localStorage.clear()
})

const mount = (initiallyEnabled = true) => {
  const [enabled, setEnabled] = createSignal(initiallyEnabled)
  const [toggles, setToggles] = createSignal(0)
  let main: HTMLElement | undefined
  render(() => {
    const drag = useFloatingChatDrag({
      element: () => main,
      enabled,
    })
    return (
      <main ref={(el) => (main = el)} data-testid="main" style={drag.style()}>
        <button
          type="button"
          {...drag.handlers}
          onClick={() => {
            if (drag.consumeClick()) return
            setToggles(toggles() + 1)
          }}
        >
          Chat
        </button>
      </main>
    )
  })
  flush()
  return {
    toggles,
    setEnabled,
    button: screen.getByRole("button", { name: "Chat" }),
  }
}

const press = (button: HTMLElement, path: Array<[number, number]>) => {
  const [startX, startY] = path[0]!
  fireEvent.pointerDown(button, {
    pointerId: 1,
    button: 0,
    clientX: startX,
    clientY: startY,
  })
  for (const [clientX, clientY] of path.slice(1)) {
    fireEvent.pointerMove(button, { pointerId: 1, clientX, clientY })
  }
  const [endX, endY] = path[path.length - 1]!
  fireEvent.pointerUp(button, { pointerId: 1, clientX: endX, clientY: endY })
  fireEvent.click(button)
  flush()
}

const offsetOf = () => {
  const style = screen.getByTestId("main").style
  return [
    style.getPropertyValue("--floating-chat-x"),
    style.getPropertyValue("--floating-chat-y"),
  ]
}

describe("useFloatingChatDrag", () => {
  it("keeps a plain click on the header as the minimize toggle", () => {
    const { toggles, button } = mount()
    press(button, [
      [100, 100],
      [102, 101],
    ])
    expect(toggles()).toBe(1)
    expect(offsetOf()).toEqual(["0px", "0px"])
  })

  it("moves the window when the header is dragged, without toggling", () => {
    const { toggles, button } = mount()
    press(button, [
      [500, 500],
      [450, 470],
      [300, 400],
    ])
    expect(toggles()).toBe(0)
    expect(offsetOf()).toEqual(["-200px", "-100px"])
    expect(JSON.parse(localStorage.getItem(FLOATING_CHAT_OFFSET_KEY)!)).toEqual(
      { x: -200, y: -100 }
    )
    // The next click is a click again.
    fireEvent.click(button)
    flush()
    expect(toggles()).toBe(1)
  })

  it("moves with the arrow keys and resets with Home", () => {
    const { button } = mount()
    fireEvent.keyDown(button, { key: "ArrowLeft" })
    fireEvent.keyDown(button, { key: "ArrowUp", shiftKey: true })
    flush()
    expect(offsetOf()).toEqual(["-24px", "-96px"])
    fireEvent.keyDown(button, { key: "Home" })
    flush()
    expect(offsetOf()).toEqual(["0px", "0px"])
  })

  it("does nothing when the chat isn't floating", () => {
    const { toggles, button } = mount(false)
    press(button, [
      [500, 500],
      [300, 400],
    ])
    expect(toggles()).toBe(1)
    expect(offsetOf()).toEqual(["", ""])
  })

  it("drops a drag, unsaved, when the chat stops floating mid-drag", () => {
    const { setEnabled, button } = mount()
    fireEvent.pointerDown(button, {
      pointerId: 1,
      button: 0,
      clientX: 500,
      clientY: 500,
    })
    fireEvent.pointerMove(button, { pointerId: 1, clientX: 400, clientY: 450 })
    flush()
    setEnabled(false)
    flush()
    fireEvent.pointerMove(button, { pointerId: 1, clientX: 100, clientY: 100 })
    fireEvent.pointerUp(button, { pointerId: 1, clientX: 100, clientY: 100 })
    flush()
    expect(localStorage.getItem(FLOATING_CHAT_OFFSET_KEY)).toBeNull()
    setEnabled(true)
    flush()
    expect(offsetOf()).toEqual(["0px", "0px"])
  })

  it("restores a remembered position", () => {
    localStorage.setItem(
      FLOATING_CHAT_OFFSET_KEY,
      JSON.stringify({ x: -40, y: -12 })
    )
    mount()
    expect(offsetOf()).toEqual(["-40px", "-12px"])
  })
})
