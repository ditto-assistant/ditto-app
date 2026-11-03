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
})
