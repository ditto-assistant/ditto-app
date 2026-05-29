import { afterEach, describe, expect, it, vi } from "vitest"
import {
  captureChatScrollState,
  collapseGestureBuffer,
  readChatScrollMetrics,
  restoreChatScrollState,
  scrollChatFeedToBottomAfterLayout,
  shouldPreserveChatScroll,
} from "./chat-scroll"

function createScrollContainer(state: {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}) {
  const el = document.createElement("div")
  el.className = "messages-scroll-view"

  Object.defineProperty(el, "scrollTop", {
    get: () => state.scrollTop,
    set: (value: number) => {
      state.scrollTop = value
    },
    configurable: true,
  })
  Object.defineProperty(el, "scrollHeight", {
    get: () => state.scrollHeight,
    configurable: true,
  })
  Object.defineProperty(el, "clientHeight", {
    get: () => state.clientHeight,
    configurable: true,
  })
  el.getBoundingClientRect = () =>
    ({
      top: 0,
      bottom: state.clientHeight,
      height: state.clientHeight,
      left: 0,
      right: 800,
      width: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect

  document.body.appendChild(el)
  return el
}

function addMessageRow(
  container: HTMLElement,
  state: { scrollTop: number },
  messageId: string,
  contentTop: () => number,
  height = 180
) {
  const row = document.createElement("div")
  row.className = "message-pair"
  row.dataset.messageId = messageId
  row.getBoundingClientRect = () => {
    const top = contentTop() - state.scrollTop
    return {
      top,
      bottom: top + height,
      height,
      left: 0,
      right: 800,
      width: 800,
      x: 0,
      y: top,
      toJSON: () => ({}),
    } as DOMRect
  }
  container.appendChild(row)
  return row
}

describe("chat-scroll", () => {
  afterEach(() => {
    document.body.innerHTML = ""
    window.__dittoChatStreamReaderSnapshot = null
  })

  it("reads normalized scroll metrics", () => {
    createScrollContainer({
      scrollTop: 300,
      scrollHeight: 1200,
      clientHeight: 600,
    })

    expect(readChatScrollMetrics()).toMatchObject({
      scrollTop: 300,
      scrollHeight: 1200,
      clientHeight: 600,
      maxScroll: 600,
      distanceFromBottom: 300,
      fractionFromTop: 0.5,
      wasAtTop: false,
    })
  })

  it("captures the visible message closest to the top of the viewport", () => {
    const state = {
      scrollTop: 500,
      scrollHeight: 2200,
      clientHeight: 600,
    }
    const container = createScrollContainer(state)
    addMessageRow(container, state, "above", () => 200)
    addMessageRow(container, state, "visible-top", () => 520)
    addMessageRow(container, state, "visible-lower", () => 760)

    expect(captureChatScrollState()?.anchor).toEqual({
      messageId: "visible-top",
      offsetTop: 20,
    })
  })

  it("restores by message anchor when content is inserted above the viewport", () => {
    const state = {
      scrollTop: 500,
      scrollHeight: 2200,
      clientHeight: 600,
    }
    let insertedAbove = 0
    const container = createScrollContainer(state)
    addMessageRow(container, state, "m1", () => 200 + insertedAbove)
    addMessageRow(container, state, "m2", () => 800 + insertedAbove)
    addMessageRow(container, state, "m3", () => 1200 + insertedAbove)

    const snapshot = captureChatScrollState()
    insertedAbove = 300
    state.scrollHeight += insertedAbove

    expect(
      restoreChatScrollState(snapshot, { container, mode: "prepend" })
    ).toBe(true)
    expect(state.scrollTop).toBe(800)
  })

  it("falls back to prepend height delta when the anchor is gone", () => {
    const state = {
      scrollTop: 500,
      scrollHeight: 2200,
      clientHeight: 600,
    }
    const container = createScrollContainer(state)
    const row = addMessageRow(container, state, "m2", () => 800)
    const snapshot = captureChatScrollState()
    row.remove()
    state.scrollHeight = 2500

    expect(
      restoreChatScrollState(snapshot, { container, mode: "prepend" })
    ).toBe(true)
    expect(state.scrollTop).toBe(800)
  })

  it("does not use fallback math in anchor-only mode", () => {
    const state = {
      scrollTop: 500,
      scrollHeight: 2200,
      clientHeight: 600,
    }
    const container = createScrollContainer(state)
    const row = addMessageRow(container, state, "m2", () => 800)
    const snapshot = captureChatScrollState()
    row.remove()
    state.scrollHeight = 2500

    expect(
      restoreChatScrollState(snapshot, { container, mode: "anchor-only" })
    ).toBe(false)
    expect(state.scrollTop).toBe(500)
  })

  it("does not treat a top reset as a preservable reader position", () => {
    expect(
      shouldPreserveChatScroll({
        scrollTop: 0,
        scrollHeight: 2200,
        clientHeight: 600,
        maxScroll: 1600,
        distanceFromBottom: 1600,
        fractionFromTop: 0,
        wasAtBottom: false,
        wasAtTop: true,
      })
    ).toBe(false)
  })

  it("restores a mid-history anchor when streaming buffer collapse resets scrollTop", () => {
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => {
        callback(0)
        return 1
      })
    const cancelRaf = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation(() => {})

    const state = {
      scrollTop: 500,
      scrollHeight: 2200,
      clientHeight: 600,
    }
    const container = createScrollContainer(state)
    const list = document.createElement("div")
    container.appendChild(list)
    addMessageRow(container, state, "visible-top", () => 520)

    const setProperty = list.style.setProperty.bind(list.style)
    vi.spyOn(list.style, "setProperty").mockImplementation((name, value) => {
      setProperty(name, value)
      if (name === "--gesture-buffer" && value === "0px") {
        state.scrollTop = 0
      }
    })

    collapseGestureBuffer(list)

    expect(state.scrollTop).toBe(500)

    raf.mockRestore()
    cancelRaf.mockRestore()
  })

  it("pins a bottom reader when instant streaming buffer collapse resets scrollTop", () => {
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => {
        callback(0)
        return 1
      })
    const cancelRaf = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation(() => {})

    const state = {
      scrollTop: 1600,
      scrollHeight: 2200,
      clientHeight: 600,
    }
    const container = createScrollContainer(state)
    const list = document.createElement("div")
    container.appendChild(list)

    const setProperty = list.style.setProperty.bind(list.style)
    vi.spyOn(list.style, "setProperty").mockImplementation((name, value) => {
      setProperty(name, value)
      if (name === "--gesture-buffer" && value === "0px") {
        state.scrollTop = 0
      }
    })

    collapseGestureBuffer(list, { instant: true })

    expect(state.scrollTop).toBe(1600)

    raf.mockRestore()
    cancelRaf.mockRestore()
  })

  it("clears a stale stream snapshot when collapsing without a scroll container", () => {
    const staleSnapshot = {
      scrollTop: 0,
      scrollHeight: 2200,
      clientHeight: 600,
      maxScroll: 1600,
      distanceFromBottom: 1600,
      fractionFromTop: 0,
      wasAtBottom: false,
      wasAtTop: true,
    }
    window.__dittoChatStreamReaderSnapshot = staleSnapshot
    const list = document.createElement("div")

    collapseGestureBuffer(list)

    expect(window.__dittoChatStreamReaderSnapshot).toBeNull()
  })

  it("keeps pinning bottom while initial layout height grows", () => {
    vi.useFakeTimers()
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => {
        const id = window.setTimeout(() => callback(performance.now()), 0)
        return Number(id)
      })
    const cancelRaf = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation((id) => {
        window.clearTimeout(id)
      })

    const state = {
      scrollTop: 0,
      scrollHeight: 600,
      clientHeight: 600,
    }
    const container = createScrollContainer(state)

    const cancel = scrollChatFeedToBottomAfterLayout(container, {
      frames: 1,
      delaysMs: [50, 150],
    })

    expect(state.scrollTop).toBe(0)

    state.scrollHeight = 1600
    vi.advanceTimersByTime(50)
    expect(state.scrollTop).toBe(1000)

    state.scrollHeight = 2000
    vi.advanceTimersByTime(100)
    expect(state.scrollTop).toBe(1400)

    cancel()
    raf.mockRestore()
    cancelRaf.mockRestore()
    vi.useRealTimers()
  })

  it("stops delayed bottom pinning after cancel", () => {
    vi.useFakeTimers()
    const state = {
      scrollTop: 0,
      scrollHeight: 600,
      clientHeight: 600,
    }
    const container = createScrollContainer(state)

    const cancel = scrollChatFeedToBottomAfterLayout(container, {
      frames: 0,
      delaysMs: [50],
    })
    cancel()

    state.scrollHeight = 1600
    vi.advanceTimersByTime(50)
    expect(state.scrollTop).toBe(0)

    vi.useRealTimers()
  })

  it("stops delayed bottom pinning after scroll position changes without height growth", () => {
    vi.useFakeTimers()
    const state = {
      scrollTop: 0,
      scrollHeight: 1600,
      clientHeight: 600,
    }
    const container = createScrollContainer(state)

    scrollChatFeedToBottomAfterLayout(container, {
      frames: 0,
      delaysMs: [50, 150],
    })
    expect(state.scrollTop).toBe(1000)

    state.scrollTop = 300
    vi.advanceTimersByTime(50)
    expect(state.scrollTop).toBe(300)

    state.scrollHeight = 2200
    vi.advanceTimersByTime(100)
    expect(state.scrollTop).toBe(300)

    vi.useRealTimers()
  })
})
