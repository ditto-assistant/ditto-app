import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import ChatScroller from "./ChatScroller"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("ChatScroller", () => {
  it("keeps focus in the composer when Jump to latest is pressed", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      }
    )
    render(() => (
      <ChatScroller>
        <div />
      </ChatScroller>
    ))
    const view = document.querySelector<HTMLElement>(".chat-scroll-view")!
    Object.defineProperties(view, {
      scrollTop: { configurable: true, writable: true, value: -400 },
      scrollHeight: { configurable: true, value: 2000 },
      clientHeight: { configurable: true, value: 600 },
    })
    fireEvent.scroll(view)

    const jump = await screen.findByTestId("chat-jump-to-latest")
    // A press that blurs the composer closes the iOS keyboard, the pill moves
    // before the finger lifts, and Safari never delivers the click.
    expect(fireEvent.mouseDown(jump)).toBe(false)
  })

  it("does not bring a dismissed keyboard back when Jump to latest is tapped", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      }
    )
    render(() => (
      <ChatScroller>
        <div />
      </ChatScroller>
    ))
    const view = document.querySelector<HTMLElement>(".chat-scroll-view")!
    Object.defineProperties(view, {
      scrollTop: { configurable: true, writable: true, value: -400 },
      scrollHeight: { configurable: true, value: 2000 },
      clientHeight: { configurable: true, value: 600 },
    })
    fireEvent.scroll(view)
    // Android keeps the composer focused after Gboard is dismissed; Chrome
    // re-shows the keyboard after a tap while it still holds focus.
    const composer = document.createElement("textarea")
    document.body.append(composer)
    composer.focus()

    const jump = await screen.findByTestId("chat-jump-to-latest")
    fireEvent.pointerDown(jump, { pointerType: "touch" })
    fireEvent.mouseDown(jump)
    fireEvent.click(jump)
    expect(document.activeElement).not.toBe(composer)
    composer.remove()
  })
})
