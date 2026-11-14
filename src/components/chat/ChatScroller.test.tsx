import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createSignal } from "solid-js"
import ChatScroller from "./ChatScroller"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("ChatScroller", () => {
  it("exposes nonempty underfilled history for automatic loading and fallback", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      }
    )
    const underfilled = vi.fn()
    const atTop = vi.fn()
    render(() => (
      <ChatScroller onUnderfilled={underfilled} onAtTopChange={atTop}>
        <div class="message-pair" data-message-id="short-turn" />
      </ChatScroller>
    ))
    const view = document.querySelector<HTMLElement>(".chat-scroll-view")!
    Object.defineProperties(view, {
      scrollHeight: { configurable: true, value: 300 },
      clientHeight: { configurable: true, value: 500 },
    })
    await waitFor(() => expect(underfilled).toHaveBeenCalled())
    await waitFor(() => expect(atTop).toHaveBeenLastCalledWith(true))
  })

  it("does not carry a prior thread's scroll intent into the next thread", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      }
    )
    const [key, setKey] = createSignal("first")
    const approach = vi.fn()
    render(() => (
      <ChatScroller resetKey={key()} onApproachingOlder={approach}>
        <div />
      </ChatScroller>
    ))
    const view = document.querySelector<HTMLElement>(".chat-scroll-view")!
    Object.defineProperties(view, {
      scrollTop: { configurable: true, writable: true, value: 0 },
      scrollHeight: { configurable: true, value: 5000 },
      clientHeight: { configurable: true, value: 500 },
    })
    await new Promise((resolve) => requestAnimationFrame(resolve))
    fireEvent.wheel(view, { deltaY: -100 })
    setKey("second")
    await new Promise((resolve) => requestAnimationFrame(resolve))
    view.scrollTop = -3600
    fireEvent.scroll(view)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(approach).not.toHaveBeenCalled()
  })

  it("recognizes an upward-history touch gesture", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      }
    )
    const approach = vi.fn()
    render(() => (
      <ChatScroller onApproachingOlder={approach}>
        <div />
      </ChatScroller>
    ))
    const view = document.querySelector<HTMLElement>(".chat-scroll-view")!
    Object.defineProperties(view, {
      scrollTop: { configurable: true, writable: true, value: 0 },
      scrollHeight: { configurable: true, value: 5000 },
      clientHeight: { configurable: true, value: 500 },
    })
    await new Promise((resolve) => requestAnimationFrame(resolve))
    fireEvent.touchStart(view, { touches: [{ clientX: 100, clientY: 100 }] })
    fireEvent.touchMove(view, { touches: [{ clientX: 100, clientY: 160 }] })
    view.scrollTop = -3600
    fireEvent.scroll(view)
    await waitFor(() => expect(approach).toHaveBeenCalledTimes(1))
  })

  it("loads near the oldest edge after a scrollbar-style pointer drag", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      }
    )
    const approach = vi.fn()
    render(() => (
      <ChatScroller onApproachingOlder={approach}>
        <div />
      </ChatScroller>
    ))
    const view = document.querySelector<HTMLElement>(".chat-scroll-view")!
    Object.defineProperties(view, {
      scrollTop: { configurable: true, writable: true, value: 0 },
      scrollHeight: { configurable: true, value: 5000 },
      clientHeight: { configurable: true, value: 500 },
    })
    vi.spyOn(view, "getBoundingClientRect").mockReturnValue({
      left: 0,
      right: 400,
      top: 0,
      bottom: 500,
      width: 400,
      height: 500,
    } as DOMRect)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    fireEvent(
      view,
      new MouseEvent("pointerdown", {
        bubbles: true,
        button: 0,
        clientX: 396,
        clientY: 250,
      })
    )
    view.scrollTop = -3600
    fireEvent.scroll(view)
    await waitFor(() => expect(approach).toHaveBeenCalledTimes(1))
  })

  it("signals approaching older history only while moving toward it", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      }
    )
    const approach = vi.fn()
    render(() => (
      <ChatScroller onApproachingOlder={approach}>
        <div />
      </ChatScroller>
    ))
    const view = document.querySelector<HTMLElement>(".chat-scroll-view")!
    Object.defineProperties(view, {
      scrollTop: { configurable: true, writable: true, value: 0 },
      scrollHeight: { configurable: true, value: 5000 },
      clientHeight: { configurable: true, value: 500 },
    })
    view.scrollTop = -2000
    fireEvent.scroll(view)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(approach).not.toHaveBeenCalled()
    view.scrollTop = -3500
    fireEvent.scroll(view)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(approach).not.toHaveBeenCalled()
    view.scrollTop = -3600
    fireEvent.wheel(view, { deltaY: -100 })
    fireEvent.scroll(view)
    await waitFor(() => expect(approach).toHaveBeenCalledTimes(1))
    view.scrollTop = -3400
    fireEvent.scroll(view)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(approach).toHaveBeenCalledTimes(1)
  })

  // DITTO-2802: the feed releases older history only after a real return.
  it("reports a return to the latest message, not an open at it", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      }
    )
    const [key, setKey] = createSignal("first")
    const returned = vi.fn()
    render(() => (
      <ChatScroller resetKey={key()} onReturnedToLatest={returned}>
        <div />
      </ChatScroller>
    ))
    const view = document.querySelector<HTMLElement>(".chat-scroll-view")!
    Object.defineProperties(view, {
      scrollTop: { configurable: true, writable: true, value: 0 },
      scrollHeight: { configurable: true, value: 5000 },
      clientHeight: { configurable: true, value: 500 },
    })
    const settle = async (top: number) => {
      view.scrollTop = top
      fireEvent.scroll(view)
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
    await settle(0)
    expect(returned).not.toHaveBeenCalled()
    await settle(-3000)
    await settle(-1500)
    expect(returned).not.toHaveBeenCalled()
    await settle(0)
    expect(returned).toHaveBeenCalledTimes(1)
    await settle(0)
    expect(returned).toHaveBeenCalledTimes(1)
    // Away in one feed, then another feed opens at its latest message.
    await settle(-3000)
    setKey("second")
    await new Promise((resolve) => requestAnimationFrame(resolve))
    await settle(0)
    expect(returned).toHaveBeenCalledTimes(1)
  })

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
