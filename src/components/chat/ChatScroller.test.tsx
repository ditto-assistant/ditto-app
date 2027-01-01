import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createSignal, flush } from "solid-js"
import { FLAG_ANDROID_RENDERING_STABILITY } from "@/api/features"
import { setTestFlags } from "@/test/featureFlags"

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

import ChatScroller from "./ChatScroller"

afterEach(() => {
  cleanup()
  setTestFlags({})
  vi.unstubAllGlobals()
})

describe("ChatScroller", () => {
  it("delays the newer-message status without moving cached rows and resets on a switch", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      }
    )
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      const [key, setKey] = createSignal("a")
      const [fetching, setFetching] = createSignal(true)
      const [streaming, setStreaming] = createSignal(false)
      const [locating, setLocating] = createSignal(false)
      render(() => (
        <ChatScroller
          resetKey={key()}
          loadingNewer={fetching()}
          loadingOlder={locating()}
          isStreaming={streaming()}
        >
          <div>Cached reply</div>
        </ChatScroller>
      ))
      flush()
      const row = screen.getByText("Cached reply")
      const view = document.querySelector<HTMLElement>(".chat-scroll-view")!
      const tick = (ms: number) => {
        vi.advanceTimersByTime(ms)
        flush()
      }
      tick(100)
      expect(screen.queryByRole("status")).toBeNull()
      setKey("b")
      flush()
      view.scrollTop = -90
      tick(50)
      expect(screen.queryByRole("status")).toBeNull()
      tick(80)
      const status = screen.getByRole("status")
      expect(status).toHaveTextContent("Loading newer messages…")
      expect(view.contains(status)).toBe(false)
      expect(screen.getByText("Cached reply")).toBe(row)
      expect(view.scrollTop).toBe(-90)
      setFetching(false)
      flush()
      expect(screen.queryByRole("status")).toBeNull()
      setFetching(true)
      setStreaming(true)
      flush()
      tick(200)
      expect(screen.queryByRole("status")).toBeNull()
      // A jump to an older message says so even while a reply arrives.
      setLocating(true)
      flush()
      expect(screen.queryByRole("status")).toBeNull()
      tick(130)
      expect(screen.getByRole("status")).toHaveTextContent(
        "Loading older messages…"
      )
      setLocating(false)
      flush()
      expect(screen.queryByRole("status")).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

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

  it("fills a single gallery with only a few pixels of overflow", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      }
    )
    const underfilled = vi.fn()
    render(() => (
      <ChatScroller onUnderfilled={underfilled}>
        <div class="message-pair" data-message-id="gallery" />
      </ChatScroller>
    ))
    const view = document.querySelector<HTMLElement>(".chat-scroll-view")!
    Object.defineProperties(view, {
      scrollHeight: { configurable: true, value: 509 },
      clientHeight: { configurable: true, value: 500 },
    })
    await waitFor(() => expect(underfilled).toHaveBeenCalled())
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
    view.scrollTop = -3500
    fireEvent.scroll(view)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(approach).not.toHaveBeenCalled()
    view.scrollTop = -2000
    fireEvent.scroll(view)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(approach).not.toHaveBeenCalled()
    view.scrollTop = -2900
    fireEvent.wheel(view, { deltaY: -100 })
    fireEvent.scroll(view)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(approach).not.toHaveBeenCalled()
    // Deep into history, start at three screens before the loaded edge.
    view.scrollTop = -3000
    fireEvent.wheel(view, { deltaY: -100 })
    fireEvent.scroll(view)
    await waitFor(() => expect(approach).toHaveBeenCalledTimes(1))
    view.scrollTop = -2900
    fireEvent.scroll(view)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(approach).toHaveBeenCalledTimes(1)
  })

  it("asks for older history when a wheel or key gesture lands at the oldest edge", async () => {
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
      scrollTop: { configurable: true, writable: true, value: -4500 },
      scrollHeight: { configurable: true, value: 5000 },
      clientHeight: { configurable: true, value: 500 },
    })
    await new Promise((resolve) => requestAnimationFrame(resolve))
    // Parked at the top: the browser cannot scroll further, so no scroll
    // event follows the gesture.
    fireEvent.wheel(view, { deltaY: -100 })
    await waitFor(() => expect(approach).toHaveBeenCalledTimes(1))
    fireEvent.keyDown(view, { key: "Home" })
    await waitFor(() => expect(approach).toHaveBeenCalledTimes(2))
    // Toward the latest message is not a request for history.
    fireEvent.wheel(view, { deltaY: 100 })
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(approach).toHaveBeenCalledTimes(2)
  })

  it("asks for the next page when a page lands while the reader is still near the top", async () => {
    let resize: (() => void) | undefined
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback
        }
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
    let scrollHeight = 5000
    Object.defineProperties(view, {
      scrollTop: { configurable: true, writable: true, value: -4500 },
      scrollHeight: { configurable: true, get: () => scrollHeight },
      clientHeight: { configurable: true, value: 500 },
    })
    await new Promise((resolve) => requestAnimationFrame(resolve))
    fireEvent.wheel(view, { deltaY: -100 })
    await waitFor(() => expect(approach).toHaveBeenCalledTimes(1))
    // The page prepends above the reader (column-reverse keeps scrollTop), so
    // the reader is now 600px from the oldest edge with no scroll event.
    scrollHeight = 5600
    resize?.()
    await waitFor(() => expect(approach).toHaveBeenCalledTimes(2))
    // A page landing once the reader is far from the top asks for nothing.
    view.scrollTop = -1000
    fireEvent.scroll(view)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    scrollHeight = 6200
    resize?.()
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(approach).toHaveBeenCalledTimes(2)
  })

  it("does not treat unrelated content growth near the top as a page landing", async () => {
    let resize: (() => void) | undefined
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback
        }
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
    let scrollHeight = 5000
    Object.defineProperties(view, {
      // 900px from the oldest edge: near it, but not at it.
      scrollTop: { configurable: true, writable: true, value: -3600 },
      scrollHeight: { configurable: true, get: () => scrollHeight },
      clientHeight: { configurable: true, value: 500 },
    })
    await new Promise((resolve) => requestAnimationFrame(resolve))
    // A gesture opens the intent window but asks for nothing yet.
    fireEvent.wheel(view, { deltaY: -100 })
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(approach).not.toHaveBeenCalled()
    // A streaming reply or an image grows the content: no page was requested.
    scrollHeight = 5050
    resize?.()
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(approach).not.toHaveBeenCalled()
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

  it("suppresses streaming Jump-to-latest flicker on small offsets and uses hysteresis on every platform", async () => {
    // No flag: the show threshold applies with default (off) feature flags.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      }
    )
    const returned = vi.fn()
    render(() => (
      <ChatScroller isStreaming onReturnedToLatest={returned}>
        <div />
      </ChatScroller>
    ))
    const view = document.querySelector<HTMLElement>(".chat-scroll-view")!
    Object.defineProperties(view, {
      scrollTop: { configurable: true, writable: true, value: 0 },
      scrollHeight: { configurable: true, value: 2400 },
      clientHeight: { configurable: true, value: 600 },
    })
    const settle = async (top: number) => {
      view.scrollTop = top
      fireEvent.scroll(view)
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }

    // Small drift (40px, above 24px live edge) while streaming must NOT flash the pill.
    await settle(-40)
    expect(screen.queryByTestId("chat-jump-to-latest")).toBeNull()

    // Returning from that small drift still fires onReturnedToLatest for history release.
    await settle(0)
    expect(returned).toHaveBeenCalledTimes(1)

    // Scrolling meaningfully away (200px >= 160px streaming threshold) shows the pill.
    await settle(-200)
    expect(screen.getByTestId("chat-jump-to-latest")).toBeTruthy()

    // Hysteresis keeps the pill visible at 60px so streaming growth cannot make it flicker.
    await settle(-60)
    expect(screen.getByTestId("chat-jump-to-latest")).toBeTruthy()

    // Returning inside AT_LATEST_TOLERANCE_PX hides the pill cleanly.
    await settle(-10)
    expect(screen.queryByTestId("chat-jump-to-latest")).toBeNull()
  })

  it("loads older history when an Android touch drag reverses toward older messages without lifting", async () => {
    setTestFlags({ [FLAG_ANDROID_RENDERING_STABILITY]: true })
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
      scrollTop: { configurable: true, writable: true, value: -3000 },
      scrollHeight: { configurable: true, value: 5000 },
      clientHeight: { configurable: true, value: 500 },
    })
    await new Promise((resolve) => requestAnimationFrame(resolve))

    // Finger first nudges upward toward latest (clientY drops by 20px), then reverses
    // downward toward older messages without lifting.
    fireEvent.touchStart(view, { touches: [{ clientX: 100, clientY: 200 }] })
    fireEvent.touchMove(view, { touches: [{ clientX: 100, clientY: 180 }] })
    fireEvent.touchMove(view, { touches: [{ clientX: 100, clientY: 240 }] })
    view.scrollTop = -3600
    fireEvent.scroll(view)

    await waitFor(() => expect(approach).toHaveBeenCalledTimes(1))
  })

  it("latches underfilled-feed older intent once per downward drag stretch and re-arms after reversal", async () => {
    setTestFlags({ [FLAG_ANDROID_RENDERING_STABILITY]: true })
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
      scrollHeight: { configurable: true, value: 300 },
      clientHeight: { configurable: true, value: 500 },
    })
    await new Promise((resolve) => requestAnimationFrame(resolve))

    // Multiple downward moves in one drag stretch should only trigger once.
    fireEvent.touchStart(view, { touches: [{ clientX: 100, clientY: 100 }] })
    fireEvent.touchMove(view, { touches: [{ clientX: 100, clientY: 120 }] })
    fireEvent.touchMove(view, { touches: [{ clientX: 100, clientY: 145 }] })
    fireEvent.touchMove(view, { touches: [{ clientX: 100, clientY: 170 }] })
    await waitFor(() => expect(approach).toHaveBeenCalledTimes(1))

    // Reversing upward and dragging downward again re-arms older intent.
    fireEvent.touchMove(view, { touches: [{ clientX: 100, clientY: 140 }] })
    fireEvent.touchMove(view, { touches: [{ clientX: 100, clientY: 170 }] })
    await waitFor(() => expect(approach).toHaveBeenCalledTimes(2))
  })

  it("refreshes older-history intent during a continuous Android drag longer than 3 seconds", async () => {
    setTestFlags({ [FLAG_ANDROID_RENDERING_STABILITY]: true })
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      }
    )
    let now = 1000
    vi.spyOn(performance, "now").mockImplementation(() => now)
    const approach = vi.fn()
    render(() => (
      <ChatScroller onApproachingOlder={approach}>
        <div />
      </ChatScroller>
    ))
    const view = document.querySelector<HTMLElement>(".chat-scroll-view")!
    Object.defineProperties(view, {
      scrollTop: { configurable: true, writable: true, value: -1000 },
      scrollHeight: { configurable: true, value: 5000 },
      clientHeight: { configurable: true, value: 500 },
    })
    await new Promise((resolve) => requestAnimationFrame(resolve))

    fireEvent.touchStart(view, { touches: [{ clientX: 100, clientY: 100 }] })
    fireEvent.touchMove(view, { touches: [{ clientX: 100, clientY: 120 }] })

    // More than 3 seconds pass while the user keeps dragging toward older messages.
    now = 5000
    fireEvent.touchMove(view, { touches: [{ clientX: 100, clientY: 150 }] })
    view.scrollTop = -3600
    fireEvent.scroll(view)

    await waitFor(() => expect(approach).toHaveBeenCalledTimes(1))
  })

  it("shares one ResizeObserver with the scroll controller and still measures on resize", async () => {
    let observerCount = 0
    let callback: ResizeObserverCallback | undefined
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: ResizeObserverCallback) {
          observerCount += 1
          callback = cb
        }
        observe() {}
        disconnect() {}
      }
    )
    const onAtTopChange = vi.fn()
    render(() => (
      <ChatScroller onAtTopChange={onAtTopChange}>
        <div class="message-pair" data-message-id="m-1">
          Hello
        </div>
      </ChatScroller>
    ))
    flush()
    expect(observerCount).toBe(1)

    const view = document.querySelector<HTMLElement>(".chat-scroll-view")!
    Object.defineProperties(view, {
      scrollTop: { configurable: true, writable: true, value: -1800 },
      scrollHeight: { configurable: true, value: 2400 },
      clientHeight: { configurable: true, value: 600 },
    })
    callback?.([], {} as ResizeObserver)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(onAtTopChange).toHaveBeenCalledWith(true)
  })
})
