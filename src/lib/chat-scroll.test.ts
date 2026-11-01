import { afterEach, describe, expect, it, vi } from "vitest"
import {
  captureChatScrollState,
  clearChatSurfaceReturn,
  clearGestureBuffer,
  collapseGestureBuffer,
  expandGestureBuffer,
  holdChatElementInPlace,
  measureRetainedGestureBuffer,
  planPendingMessageSlide,
  readChatScrollMetrics,
  rememberChatSurfaceDeparture,
  restoreChatScrollState,
  setActiveChatFeedKey,
  shouldPreserveChatScroll,
  streamingOverscrollTarget,
  takeChatSurfaceReturn,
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

  it("slides a local command send into view while the composer is focused", () => {
    // A command-driven send streams under `remote-<turnID>` like any socket
    // stream; only the slot's localSend mark says this device sent it.
    expect(
      planPendingMessageSlide({
        pendingId: "remote-turn-1",
        localSend: true,
        composerFocused: true,
      })
    ).toEqual({ isRemote: false, slide: true })
    expect(
      planPendingMessageSlide({
        pendingId: "pending-1",
        composerFocused: true,
      })
    ).toEqual({ isRemote: false, slide: true })
  })

  it("keeps a typing reader in place when another device's stream starts", () => {
    expect(
      planPendingMessageSlide({
        pendingId: "remote-turn-1",
        composerFocused: true,
      })
    ).toEqual({ isRemote: true, slide: false })
    expect(
      planPendingMessageSlide({
        pendingId: "remote-turn-1",
        composerFocused: false,
      })
    ).toEqual({ isRemote: true, slide: true })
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

  it("does not snap a near-bottom reader to the bottom when they scrolled during the stream (#1709)", () => {
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => {
        callback(0)
        return 1
      })
    const cancelRaf = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation(() => {})

    // scrollTop 1520 / maxScroll 1600 => distanceFromBottom 80 (< 150 tolerance),
    // so geometry reads "at bottom" — but the reader began an upward gesture.
    const state = {
      scrollTop: 1520,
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
        // simulate the browser clamping scrollTop when the buffer is removed
        state.scrollTop = Math.min(state.scrollTop, 2200 - 600)
      }
    })

    collapseGestureBuffer(list, { userScrolled: true })

    // Must stay where the reader left it — NOT yanked to the true bottom (1600).
    expect(state.scrollTop).toBe(1520)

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
})

describe("chat-scroll leave-and-return", () => {
  const midHistory = { scrollTop: 700, scrollHeight: 2200, clientHeight: 600 }

  afterEach(() => {
    document.body.innerHTML = ""
    setActiveChatFeedKey(null)
    clearChatSurfaceReturn()
  })

  it("hands a mid-history departure back to the same feed, once", () => {
    createScrollContainer({ ...midHistory })
    setActiveChatFeedKey("user-a:main:sim-history-long")

    rememberChatSurfaceDeparture()

    const resumed = takeChatSurfaceReturn("user-a:main:sim-history-long")
    expect(resumed?.scrollTop).toBe(700)
    // One-shot: the next mount of the same feed is an ordinary fresh load.
    expect(takeChatSurfaceReturn("user-a:main:sim-history-long")).toBeNull()
  })

  it("never hands a position to a different feed", () => {
    createScrollContainer({ ...midHistory })
    setActiveChatFeedKey("user-a:main:sim-history-long")

    rememberChatSurfaceDeparture()

    expect(takeChatSurfaceReturn("user-a:main:sim-images-gallery")).toBeNull()
  })

  it("never hands a position to another account with the same feed IDs", () => {
    createScrollContainer({ ...midHistory })
    setActiveChatFeedKey("user-a:main:sim-history-long")

    rememberChatSurfaceDeparture()

    expect(takeChatSurfaceReturn("user-b:main:sim-history-long")).toBeNull()
  })

  it("remembers nothing for a reader who was pinned to the bottom", () => {
    createScrollContainer({
      scrollTop: 1600,
      scrollHeight: 2200,
      clientHeight: 600,
    })
    setActiveChatFeedKey("user-a:main:sim-history-long")

    rememberChatSurfaceDeparture()

    expect(takeChatSurfaceReturn("user-a:main:sim-history-long")).toBeNull()
  })

  it("forgets the position when a chat is explicitly selected", () => {
    createScrollContainer({ ...midHistory })
    setActiveChatFeedKey("user-a:main:sim-history-long")
    rememberChatSurfaceDeparture()

    clearChatSurfaceReturn()

    expect(takeChatSurfaceReturn("user-a:main:sim-history-long")).toBeNull()
  })
})

describe("gesture buffer sizing", () => {
  afterEach(() => {
    document.body.innerHTML = ""
  })

  function createList(
    state: { scrollTop: number; scrollHeight: number; clientHeight: number },
    lastRowBottom: number,
    reserve = 72,
    rowMarginBottom = 12
  ) {
    const container = createScrollContainer(state)
    const list = document.createElement("div")
    list.className = "messages-list"
    list.style.setProperty("--chat-feed-bottom-reserve", `${reserve}px`)
    const row = document.createElement("div")
    row.className = "message-pair"
    row.style.marginBottom = `${rowMarginBottom}px`
    row.getBoundingClientRect = () =>
      ({
        top: lastRowBottom - 100,
        bottom: lastRowBottom,
        height: 100,
        left: 0,
        right: 800,
        width: 800,
        x: 0,
        y: lastRowBottom - 100,
        toJSON: () => ({}),
      }) as DOMRect
    list.appendChild(row)
    container.appendChild(list)
    return { container, list, row }
  }

  it("expands the buffer to the scroll viewport height so a send can lift the prompt to the top", () => {
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => {
        callback(0)
        return 1
      })
    const { list } = createList(
      { scrollTop: 0, scrollHeight: 900, clientHeight: 656 },
      400
    )

    expandGestureBuffer(list)

    expect(list.style.getPropertyValue("--gesture-buffer")).toBe("656px")
    raf.mockRestore()
  })

  it("never expands below the historical floor on a very short viewport", () => {
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => {
        callback(0)
        return 1
      })
    const { list } = createList(
      { scrollTop: 0, scrollHeight: 300, clientHeight: 200 },
      100
    )

    expandGestureBuffer(list)

    expect(list.style.getPropertyValue("--gesture-buffer")).toBe("320px")
    raf.mockRestore()
  })

  it("retains exactly the empty space visible under a short last exchange", () => {
    // Viewport 656 tall; the last row ends at 300, so 356px of the viewport is
    // empty below it: minus the row margin (12) and the list reserve (72) that
    // already occupy part of that gap, 272px of buffer keeps the screen as-is.
    const { list } = createList(
      { scrollTop: 1000, scrollHeight: 2000, clientHeight: 656 },
      300
    )

    expect(measureRetainedGestureBuffer(list)).toBe(272)
  })

  it("retains nothing when the last exchange runs past the bottom of the viewport", () => {
    const { list } = createList(
      { scrollTop: 1000, scrollHeight: 2000, clientHeight: 656 },
      900
    )

    expect(measureRetainedGestureBuffer(list)).toBe(0)
  })

  it("retains no more than the last exchange needs to sit at the top of the feed", () => {
    // The reader scrolled past the reply into the buffer: the row (100 tall)
    // ends 60px above the viewport, so the whole 656px viewport is blank.
    // Keeping that would leave the blank screen for good; 472px (656 - 72 -
    // 12 - 100) is what puts the row at the top edge.
    const { list } = createList(
      { scrollTop: 1900, scrollHeight: 2556, clientHeight: 656 },
      -60
    )

    expect(measureRetainedGestureBuffer(list)).toBe(472)
  })

  it("brings a reader who scrolled past the live turn back to its top", () => {
    // The row (100 tall) ends 60px above the viewport: nothing but buffer is
    // on screen. Its top is 160px above the viewport top, so 1900 - 160.
    const { list } = createList(
      { scrollTop: 1900, scrollHeight: 2556, clientHeight: 656 },
      -60
    )
    list.style.setProperty("--gesture-buffer", "656px")

    expect(streamingOverscrollTarget(list)).toBe(1740)
  })

  it("brings a reader past a turn taller than the viewport back to its end", () => {
    // The turn's top is far above; its end is where the buffer starts.
    const { list } = createList(
      { scrollTop: 1900, scrollHeight: 2556, clientHeight: 656 },
      -60
    )
    list.style.setProperty("--gesture-buffer", "400px")

    expect(streamingOverscrollTarget(list)).toBe(1740)
    list.style.setProperty("--gesture-buffer", "100px")
    expect(streamingOverscrollTarget(list)).toBe(1800)
  })

  it("measures from the latest turn when a status row follows it", () => {
    // Same overscroll as above, with a 40px indicator rendered after the
    // turn: the reader comes back to the turn, not to the indicator, and the
    // space kept leaves room for both (656 - 72 - 0 - 140).
    const { list } = createList(
      { scrollTop: 1900, scrollHeight: 2596, clientHeight: 656 },
      -60
    )
    const indicator = document.createElement("div")
    indicator.getBoundingClientRect = () =>
      ({ top: -60, bottom: -20, height: 40 }) as DOMRect
    list.appendChild(indicator)
    list.style.setProperty("--gesture-buffer", "656px")

    expect(streamingOverscrollTarget(list)).toBe(1740)
    expect(measureRetainedGestureBuffer(list)).toBe(444)
  })

  it("leaves a reader alone who has the live turn in view, or has no buffer", () => {
    const { list } = createList(
      { scrollTop: 1000, scrollHeight: 2000, clientHeight: 656 },
      300
    )
    expect(streamingOverscrollTarget(list)).toBeNull()
    list.style.setProperty("--gesture-buffer", "656px")
    expect(streamingOverscrollTarget(list)).toBeNull()
  })

  it("collapses to the retained height instead of 0px", () => {
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => {
        callback(0)
        return 1
      })
    const { list } = createList(
      { scrollTop: 1000, scrollHeight: 2000, clientHeight: 656 },
      300
    )

    collapseGestureBuffer(list, { instant: true, retainPx: 272 })

    expect(list.style.getPropertyValue("--gesture-buffer")).toBe("272px")
    raf.mockRestore()
  })

  it("clears a retained buffer instantly on thread switch", () => {
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => {
        callback(0)
        return 1
      })
    const { list } = createList(
      { scrollTop: 0, scrollHeight: 900, clientHeight: 656 },
      400
    )
    list.style.setProperty("--gesture-buffer", "272px")

    clearGestureBuffer(list)

    expect(list.style.getPropertyValue("--gesture-buffer")).toBe("0px")
    raf.mockRestore()
  })
})

describe("holdChatElementInPlace", () => {
  // A card above which content grows: the hold scrolls by the same amount so
  // the card stays where the reader clicked it, until the person scrolls.
  function setup() {
    const scroll = { top: 400 }
    let cardTopInContent = 1000
    const container = document.createElement("div")
    container.className = "messages-scroll-view"
    Object.defineProperty(container, "scrollTop", {
      get: () => scroll.top,
      set: (v: number) => {
        scroll.top = v
      },
      configurable: true,
    })
    Object.defineProperty(container, "scrollHeight", { value: 5000 })
    Object.defineProperty(container, "clientHeight", { value: 800 })
    container.getBoundingClientRect = () => ({ top: 0 }) as DOMRect
    const card = document.createElement("div")
    card.getBoundingClientRect = () =>
      ({ top: cardTopInContent - scroll.top }) as DOMRect
    container.append(card)
    document.body.append(container)
    return {
      scroll,
      container,
      card,
      grow: (by: number) => {
        cardTopInContent += by
      },
    }
  }
  const frame = () =>
    new Promise((resolve) => requestAnimationFrame(() => resolve(null)))

  afterEach(() => {
    document.body.innerHTML = ""
  })

  it("keeps the card's place while what's around it changes", async () => {
    const { scroll, card, grow } = setup()
    const stop = holdChatElementInPlace(card, 1_000)
    grow(120)
    await frame()
    await frame()
    expect(scroll.top).toBe(520)
    expect(card.getBoundingClientRect().top).toBe(600)
    stop()
  })

  it("lets go as soon as the person scrolls", async () => {
    const { scroll, card, container, grow } = setup()
    holdChatElementInPlace(card, 1_000)
    container.dispatchEvent(new Event("wheel"))
    grow(120)
    await frame()
    await frame()
    expect(scroll.top).toBe(400)
  })

  it("with yieldToScroll, gives way to any other scroll of the feed", async () => {
    const { scroll, card, grow } = setup()
    holdChatElementInPlace(card, 1_000, { yieldToScroll: true })
    grow(50)
    await frame()
    await frame()
    expect(scroll.top).toBe(450)
    // Jump to latest, or a pin to the bottom: not undone.
    scroll.top = 4200
    grow(80)
    await frame()
    await frame()
    expect(scroll.top).toBe(4200)
  })
})
