import { afterEach, describe, expect, it, vi } from "vitest"
import {
  activeChatScrollController,
  clearChatSurfaceReturn,
  createChatScrollController,
  planPendingMessageSlide,
  readChatScroll,
  rememberChatSurfaceDeparture,
  revealElement,
  setActiveChatFeedKey,
  takeChatSurfaceReturn,
} from "./scrollController"

/**
 * jsdom does no layout, so the column-reverse geometry is modelled by hand:
 * native scrollTop is 0 at the latest message and negative above it, clamped
 * to [-(scrollHeight - clientHeight), 0].
 */
function feed(options: { height?: number; viewport?: number } = {}) {
  const state = {
    top: 0,
    height: options.height ?? 3000,
    viewport: options.viewport ?? 600,
  }
  const el = document.createElement("div")
  el.className = "messages-scroll-view"
  const content = document.createElement("div")
  el.appendChild(content)
  document.body.appendChild(el)
  Object.defineProperties(el, {
    scrollTop: {
      configurable: true,
      get: () => state.top,
      set: (value: number) => {
        const max = Math.max(0, state.height - state.viewport)
        state.top = Math.min(0, Math.max(-max, value))
      },
    },
    scrollHeight: { configurable: true, get: () => state.height },
    clientHeight: { configurable: true, get: () => state.viewport },
  })
  el.getBoundingClientRect = () =>
    ({ top: 0, bottom: state.viewport, height: state.viewport }) as DOMRect
  /** A row whose bottom edge sits `fromBottom()` px above the viewport bottom. */
  const addRow = (id: string, fromBottom: () => number) => {
    const row = document.createElement("div")
    row.dataset.messageId = id
    row.getBoundingClientRect = () => {
      const bottom = state.viewport - fromBottom()
      return { top: bottom - 100, bottom, height: 100 } as DOMRect
    }
    content.appendChild(row)
    return row
  }
  return { el, content, state, addRow }
}

afterEach(() => {
  document.body.innerHTML = ""
  window.__dittoChatScrollWrites = undefined
  clearChatSurfaceReturn()
  setActiveChatFeedKey(null)
  vi.restoreAllMocks()
})

describe("readChatScroll (column-reverse geometry)", () => {
  it("reads distance from the latest message from a negative scrollTop", () => {
    const { el, state } = feed()
    state.top = -400
    const metrics = readChatScroll(el)
    expect(metrics.fromLatest).toBe(400)
    expect(metrics.fromOldest).toBe(2000)
    expect(metrics.atLatest).toBe(false)
  })

  it("treats a positive rubber-band overscroll as at the latest", () => {
    const { el, state } = feed()
    state.top = 6
    expect(readChatScroll(el)).toMatchObject({ fromLatest: 0, atLatest: true })
  })

  it("reports the oldest edge when scrolled all the way up", () => {
    const { el, state } = feed()
    state.top = -2400
    expect(readChatScroll(el)).toMatchObject({ atOldest: true, fromOldest: 0 })
  })
})

describe("ChatScrollController", () => {
  it("jumps to the latest with one counted write, and none when already there", () => {
    const { el, content, state } = feed()
    const controller = createChatScrollController(el, content)
    controller.toLatest()
    expect(window.__dittoChatScrollWrites).toBeUndefined()

    state.top = -900
    controller.toLatest({ reason: "send" })
    expect(state.top).toBe(0)
    expect(window.__dittoChatScrollWrites).toEqual({ send: 1 })
    controller.dispose()
  })

  it("restores a saved row to the same distance above the viewport bottom", async () => {
    const { el, content, state, addRow } = feed()
    const controller = createChatScrollController(el, content)
    // Row "r1" sits 1000px above the latest content.
    addRow("r1", () => 1000 + state.top)
    const landed = await controller.restore({
      fromLatest: 800,
      anchor: { messageId: "r1", fromBottom: 200 },
    })
    expect(landed).toBe(true)
    expect(state.top).toBe(-800)
    expect(window.__dittoChatScrollWrites).toEqual({ restore: 1 })
    controller.dispose()
  })

  it("finds a saved turn by its turn key after the turn's id was renamed", async () => {
    const { el, content, state, addRow } = feed()
    const controller = createChatScrollController(el, content)
    // Saved while the turn was `remote-t1`; it is now the saved pair `pair-9`.
    const row = addRow("pair-9", () => 1000 + state.top)
    row.dataset.turnKey = "remote-t1"
    const landed = await controller.restore({
      fromLatest: 800,
      anchor: { messageId: "remote-t1", turnKey: "remote-t1", fromBottom: 200 },
    })
    expect(landed).toBe(true)
    expect(state.top).toBe(-800)
    controller.dispose()
  })

  it("prefers the turn key over a stale id another row now carries", async () => {
    const { el, content, state, addRow } = feed()
    const controller = createChatScrollController(el, content)
    // A different row happens to carry the old id; the turn moved on.
    addRow("remote-t1", () => 300 + state.top)
    const turn = addRow("pair-9", () => 1000 + state.top)
    turn.dataset.turnKey = "remote-t1"
    await controller.restore({
      fromLatest: 800,
      anchor: { messageId: "remote-t1", turnKey: "remote-t1", fromBottom: 200 },
    })
    expect(state.top).toBe(-800)
    controller.dispose()
  })

  it("falls back to the latest message when the saved row never renders", async () => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      cb(0)
      return 0
    })
    const { el, content, state } = feed()
    state.top = -700
    const controller = createChatScrollController(el, content)
    const landed = await controller.restore({
      fromLatest: 500,
      anchor: { messageId: "gone", fromBottom: 10 },
    })
    expect(landed).toBe(false)
    expect(state.top).toBe(0)
    controller.dispose()
  })

  it("registers the main feed's controller until disposed", () => {
    const { el, content } = feed()
    const controller = createChatScrollController(el, content, {
      primary: true,
    })
    expect(activeChatScrollController()).toBe(controller)
    controller.dispose()
    expect(activeChatScrollController()).toBeNull()
  })

  it("keeps the main feed's controller while a second scroller comes and goes", () => {
    const main = feed()
    const primary = createChatScrollController(main.el, main.content, {
      primary: true,
    })
    const temporary = feed()
    const second = createChatScrollController(temporary.el, temporary.content)
    expect(activeChatScrollController()).toBe(primary)
    second.dispose()
    expect(activeChatScrollController()).toBe(primary)
    primary.dispose()
  })
})

describe("leave-and-return reading position", () => {
  it("hands a mid-history departure back to the same feed, once", () => {
    const { el, content, state, addRow } = feed()
    const controller = createChatScrollController(el, content, {
      primary: true,
    })
    const row = addRow("r1", () => 1000 + state.top)
    row.dataset.turnKey = "pending-1"
    state.top = -900
    setActiveChatFeedKey("u:kg:t1")
    rememberChatSurfaceDeparture()
    expect(takeChatSurfaceReturn("u:kg:other")).toBeNull()

    rememberChatSurfaceDeparture()
    const position = takeChatSurfaceReturn("u:kg:t1")
    expect(position?.fromLatest).toBe(900)
    expect(position?.anchor).toEqual({
      messageId: "r1",
      turnKey: "pending-1",
      fromBottom: 100,
    })
    expect(takeChatSurfaceReturn("u:kg:t1")).toBeNull()
    controller.dispose()
  })

  it("remembers nothing for a reader at the latest message", () => {
    const { el, content } = feed()
    const controller = createChatScrollController(el, content, {
      primary: true,
    })
    setActiveChatFeedKey("u:kg:t1")
    rememberChatSurfaceDeparture()
    expect(takeChatSurfaceReturn("u:kg:t1")).toBeNull()
    controller.dispose()
  })
})

describe("planPendingMessageSlide", () => {
  it("settles a local send even while the composer is focused", () => {
    expect(
      planPendingMessageSlide({
        pendingId: "remote-turn-1",
        localSend: true,
        composerFocused: true,
      })
    ).toEqual({ isRemote: false, slide: true })
  })

  it("treats another device's stream as remote", () => {
    expect(
      planPendingMessageSlide({
        pendingId: "remote-turn-2",
        composerFocused: true,
      })
    ).toEqual({ isRemote: true, slide: false })
  })
})

describe("reveal (DITTO-2108)", () => {
  it("moves the feed through the controller to bring a row's field into view", () => {
    const { el, content, addRow } = feed()
    const controller = createChatScrollController(el, content)
    // A row 900px above the viewport bottom, so its top is above the view.
    const row = addRow("card", () => 900)
    revealElement(row)
    // The row's top was at 600 - 900 - 100 = -400: scroll up by 400.
    expect(el.scrollTop).toBe(-400)
    expect(window.__dittoChatScrollWrites?.reveal).toBe(1)
    controller.dispose()
  })

  it("clamps to the oldest loaded row", () => {
    const { el, content, addRow } = feed({ height: 800 })
    const controller = createChatScrollController(el, content)
    const row = addRow("card", () => 900)
    controller.reveal(row)
    expect(el.scrollTop).toBe(-200)
    controller.dispose()
  })

  it("falls back to scrollIntoView outside the feed", () => {
    const outside = document.createElement("div")
    document.body.appendChild(outside)
    const scrollIntoView = vi.fn()
    outside.scrollIntoView = scrollIntoView
    revealElement(outside, { block: "center", smooth: true })
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: "center",
      behavior: "smooth",
    })
    expect(window.__dittoChatScrollWrites?.reveal).toBeUndefined()
  })
})

describe("Lifted (a send's turn held at the top while its reply grows)", () => {
  const withResizeObserver = () => {
    const callbacks: Array<() => void> = []
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          callbacks.push(callback)
        }
        observe() {}
        disconnect() {}
      }
    )
    return () => {
      for (const callback of callbacks) callback()
    }
  }
  /** The latest turn: its top edge follows the content as it grows. */
  const latestTurn = (
    content: HTMLElement,
    state: { top: number; viewport: number },
    height: () => number
  ) => {
    const row = document.createElement("div")
    row.className = "message-pair"
    row.dataset.messageId = "pending-1"
    row.setAttribute("data-latest-turn", "")
    // Column-reverse: the turn's bottom sits at the viewport bottom at the
    // origin and moves down by |scrollTop| when the reader scrolls up.
    row.getBoundingClientRect = () => {
      const bottom = state.viewport - state.top
      return { top: bottom - height(), bottom, height: height() } as DOMRect
    }
    content.appendChild(row)
    return row
  }

  afterEach(() => vi.unstubAllGlobals())

  it("keeps the prompt at its inset as the reply outgrows the viewport", () => {
    const resize = withResizeObserver()
    const { el, content, state } = feed({ height: 3000, viewport: 600 })
    let turnHeight = 588
    latestTurn(content, state, () => turnHeight)
    const controller = createChatScrollController(el, content)
    controller.toLatest({ reason: "send" })
    controller.liftLatest()
    expect(controller.isLifted()).toBe(true)
    expect(state.top).toBe(0)
    turnHeight = 900
    resize()
    // 900 - 588 px of reply below the fold: scrolled up by exactly that.
    expect(state.top).toBe(-312)
    expect(el.getBoundingClientRect().top + 12).toBe(
      content
        .querySelector<HTMLElement>(".message-pair")!
        .getBoundingClientRect().top
    )
    expect(window.__dittoChatScrollWrites?.lift).toBe(1)
  })

  it("waits for the send's own row instead of lifting the previous turn", () => {
    const resize = withResizeObserver()
    const { el, content, state } = feed({ height: 3000, viewport: 600 })
    let previousHeight = 900
    const previous = latestTurn(content, state, () => previousHeight)
    previous.dataset.turnKey = "memory:pair-1"
    const controller = createChatScrollController(el, content)
    controller.liftLatest("memory:sending-2")
    resize()
    // The previous turn is taller than the viewport but is not lifted.
    expect(state.top).toBe(0)
    previous.removeAttribute("data-latest-turn")
    let turnHeight = 300
    const own = latestTurn(content, state, () => turnHeight)
    own.dataset.turnKey = "memory:sending-2"
    turnHeight = 900
    previousHeight = 0
    resize()
    expect(controller.isLifted()).toBe(true)
    expect(state.top).toBe(-312)
  })

  it("never pulls a short turn down and ends on a wheel or Jump to latest", () => {
    const resize = withResizeObserver()
    const { el, content, state } = feed({ height: 3000, viewport: 600 })
    let turnHeight = 300
    latestTurn(content, state, () => turnHeight)
    const controller = createChatScrollController(el, content)
    controller.liftLatest()
    resize()
    expect(state.top).toBe(0)
    el.dispatchEvent(new Event("wheel"))
    expect(controller.isLifted()).toBe(false)
    turnHeight = 1200
    resize()
    expect(state.top).toBe(0)
    controller.liftLatest()
    controller.toLatest()
    expect(controller.isLifted()).toBe(false)
  })

  it("stays pinned to the latest and releases lift when the viewport shrinks for a mobile keyboard", () => {
    vi.stubGlobal("innerWidth", 390)
    const resize = withResizeObserver()
    const { el, content, state } = feed({ height: 3000, viewport: 600 })
    const turnHeight = 450
    latestTurn(content, state, () => turnHeight)
    const controller = createChatScrollController(el, content)
    controller.toLatest({ reason: "send" })
    controller.liftLatest()
    expect(controller.isLifted()).toBe(true)
    expect(state.top).toBe(0)

    // Soft keyboard shrinks viewport from 600px to 260px: the latest turn now
    // exceeds the shorter viewport, but shrinking the viewport must NOT trigger
    // lift to pull the reader away from the bottom.
    state.viewport = 260
    resize()

    expect(controller.isLifted()).toBe(false)
    expect(state.top).toBe(0)
    expect(window.__dittoChatScrollWrites?.lift).toBeUndefined()
    controller.dispose()
  })

  it("keeps lift active when a desktop window shrinks by >= 80px without a mobile keyboard", () => {
    vi.stubGlobal("innerWidth", 1280)
    const resize = withResizeObserver()
    const { el, content, state } = feed({ height: 3000, viewport: 600 })
    let turnHeight = 300
    latestTurn(content, state, () => turnHeight)
    const controller = createChatScrollController(el, content)
    controller.toLatest({ reason: "send" })
    controller.liftLatest()

    turnHeight = 900
    resize()
    expect(controller.isLifted()).toBe(true)
    expect(state.top).toBe(-312)

    // Resizing a desktop browser window must not release lift or snap to latest.
    state.viewport = 450
    resize()
    expect(controller.isLifted()).toBe(true)
    expect(state.top).toBeLessThanOrEqual(-312)
    expect(window.__dittoChatScrollWrites?.latest).toBeUndefined()
    controller.dispose()
  })

  it("keeps lift active through minor composer/chrome height jitter (<80px) so long replies stay anchored", () => {
    vi.stubGlobal("innerWidth", 390)
    const resize = withResizeObserver()
    const { el, content, state } = feed({ height: 3000, viewport: 600 })
    let turnHeight = 300
    latestTurn(content, state, () => turnHeight)
    const controller = createChatScrollController(el, content)
    controller.toLatest({ reason: "send" })
    controller.liftLatest()

    // Small 12px composer/chrome settle after clicking Send must not release lift.
    state.viewport = 588
    resize()
    expect(controller.isLifted()).toBe(true)

    // Reply outgrows viewport: lift still holds prompt at LIFT_TOP_INSET_PX.
    turnHeight = 900
    resize()
    expect(state.top).toBe(-324)
    expect(window.__dittoChatScrollWrites?.lift).toBe(1)
    controller.dispose()
  })

  it("releases an active lift and returns to latest on a keyboard-sized viewport shrink even after holdLift scrolled away from 0", () => {
    vi.stubGlobal("innerWidth", 390)
    const resize = withResizeObserver()
    const { el, content, state } = feed({ height: 3000, viewport: 600 })
    let turnHeight = 300
    latestTurn(content, state, () => turnHeight)
    const controller = createChatScrollController(el, content)
    controller.toLatest({ reason: "send" })
    controller.liftLatest()

    // Long reply outgrows viewport, so holdLift moves scrollTop outside
    // AT_LATEST_TOLERANCE_PX while lift remains active.
    turnHeight = 900
    resize()
    expect(controller.isLifted()).toBe(true)
    expect(state.top).toBe(-312)
    expect(controller.metrics().atLatest).toBe(false)

    // Mobile keyboard opens (shrink >= 80px): release lift and return to latest.
    state.viewport = 260
    resize()
    expect(controller.isLifted()).toBe(false)
    expect(state.top).toBe(0)
    expect(controller.metrics().atLatest).toBe(true)
    expect(window.__dittoChatScrollWrites?.latest).toBe(1)
    controller.dispose()
  })

  it("accumulates sub-threshold shrink frames for an animated keyboard and resets on growth", () => {
    vi.stubGlobal("innerWidth", 390)
    const resize = withResizeObserver()
    const { el, content, state } = feed({ height: 3000, viewport: 600 })
    const turnHeight = 450
    latestTurn(content, state, () => turnHeight)
    const controller = createChatScrollController(el, content)
    controller.toLatest({ reason: "send" })
    controller.liftLatest()

    // Partial sub-threshold shrink (50px), then growth back to 600 resets accumulator.
    state.viewport = 550
    resize()
    expect(controller.isLifted()).toBe(true)
    state.viewport = 600
    resize()
    expect(controller.isLifted()).toBe(true)

    // Another single 50px shrink stays below 80px because growth reset the total.
    state.viewport = 550
    resize()
    expect(controller.isLifted()).toBe(true)

    // Animated keyboard continues shrinking in 30px steps (50 + 30 = 80px >= threshold).
    state.viewport = 520
    resize()
    expect(controller.isLifted()).toBe(false)
    expect(state.top).toBe(0)
    expect(window.__dittoChatScrollWrites?.lift).toBeUndefined()
    controller.dispose()
  })

  it("does not accumulate spaced-out composer shrink deltas across typing pauses", () => {
    vi.useFakeTimers()
    try {
      vi.stubGlobal("innerWidth", 390)
      const resize = withResizeObserver()
      const { el, content, state } = feed({ height: 3000, viewport: 600 })
      const turnHeight = 450
      latestTurn(content, state, () => turnHeight)
      const controller = createChatScrollController(el, content)
      controller.toLatest({ reason: "send" })
      controller.liftLatest()

      // First line wrap shrinks feed by 45px, then user pauses 1s before next line.
      state.viewport = 555
      resize()
      expect(controller.isLifted()).toBe(true)

      vi.advanceTimersByTime(1000)
      state.viewport = 510
      resize()
      expect(controller.isLifted()).toBe(true)
      controller.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it("snaps back to latest when a viewport shrink shifts a near-bottom scrollTop via native anchoring", () => {
    const resize = withResizeObserver()
    const { el, content, state } = feed({ height: 3000, viewport: 600 })
    const controller = createChatScrollController(el, content)
    // Within AT_LATEST_TOLERANCE_PX (24px): reader is still at latest.
    state.top = -10
    el.dispatchEvent(new Event("scroll"))
    expect(controller.metrics().atLatest).toBe(true)

    // Keyboard opens; Chromium overflow-anchor shifts scrollTop by -Δviewport
    // and fires scroll before ResizeObserver.
    state.viewport = 260
    state.top = -350
    el.dispatchEvent(new Event("scroll"))
    resize()

    expect(state.top).toBe(0)
    expect(controller.metrics().atLatest).toBe(true)
    expect(window.__dittoChatScrollWrites?.latest).toBe(1)
    controller.dispose()
  })

  it("does not jump to latest on viewport shrink when the reader was intentionally scrolled up", () => {
    const resize = withResizeObserver()
    const { el, content, state } = feed({ height: 3000, viewport: 600 })
    const controller = createChatScrollController(el, content)
    state.top = -500
    el.dispatchEvent(new Event("scroll"))
    expect(controller.metrics().atLatest).toBe(false)

    state.viewport = 260
    resize()

    expect(state.top).toBe(-500)
    expect(window.__dittoChatScrollWrites?.latest).toBeUndefined()
    controller.dispose()
  })
})

describe("WebKit fallback (no native scroll anchoring)", () => {
  const withResizeObserver = () => {
    const callbacks: Array<() => void> = []
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          callbacks.push(callback)
        }
        observe() {}
        disconnect() {}
      }
    )
    vi.stubGlobal("CSS", { supports: () => false })
    return () => {
      for (const callback of callbacks) callback()
    }
  }

  afterEach(() => vi.unstubAllGlobals())

  it("holds the paragraph being read inside the turn that is still streaming", () => {
    const resize = withResizeObserver()
    const { el, content, state } = feed({ height: 5000, viewport: 600 })
    // The streaming turn: its bottom sits on the origin, so scrolling up by
    // |scrollTop| moves it down; it grows upward as paragraphs are appended.
    let turnHeight = 2000
    const turnBottom = () => state.viewport - state.top
    const row = document.createElement("div")
    row.className = "message-pair"
    row.dataset.messageId = "remote-1"
    row.getBoundingClientRect = () =>
      ({
        top: turnBottom() - turnHeight,
        bottom: turnBottom(),
        height: turnHeight,
      }) as DOMRect
    const paragraphs: HTMLElement[] = []
    const addParagraph = () => {
      const offset = paragraphs.length * 100
      const paragraph = document.createElement("p")
      paragraph.getBoundingClientRect = () => {
        const top = turnBottom() - turnHeight + offset
        return { top, bottom: top + 100, height: 100 } as DOMRect
      }
      row.appendChild(paragraph)
      paragraphs.push(paragraph)
    }
    for (let index = 0; index < 20; index += 1) addParagraph()
    content.appendChild(row)

    createChatScrollController(el, content)
    // The reader scrolls 300px up into the reply.
    state.top = -300
    el.dispatchEvent(new Event("scroll"))
    const read = paragraphs[16]
    const readTop = read.getBoundingClientRect().top
    expect(readTop).toBeLessThan(state.viewport)

    // Another paragraph streams in below them.
    addParagraph()
    turnHeight += 100
    resize()

    expect(read.getBoundingClientRect().top).toBe(readTop)
    expect(state.top).toBe(-400)
    expect(window.__dittoChatScrollWrites?.["anchor-fallback"]).toBe(1)
  })

  it("never writes from a scroll event, so an iOS fling keeps coasting", () => {
    withResizeObserver()
    const { el, content, state, addRow } = feed({ height: 5000, viewport: 600 })
    let grown = 0
    addRow("remote-1", () => 300 + grown)
    createChatScrollController(el, content)
    state.top = -300
    el.dispatchEvent(new Event("scroll"))

    // A coasting frame: the fling moves the feed and the stream grows.
    state.top -= 40
    grown += 100
    el.dispatchEvent(new Event("scroll"))

    expect(state.top).toBe(-340)
    expect(window.__dittoChatScrollWrites?.["anchor-fallback"]).toBeUndefined()
  })

  it("leaves a reader at the latest message following the stream", () => {
    const resize = withResizeObserver()
    const { el, content, state, addRow } = feed({ height: 5000, viewport: 600 })
    addRow("remote-1", () => 0)
    createChatScrollController(el, content)
    el.dispatchEvent(new Event("scroll"))
    state.height += 100
    resize()
    expect(state.top).toBe(0)
    expect(window.__dittoChatScrollWrites?.["anchor-fallback"]).toBeUndefined()
  })
})
