import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  activeChatScrollController,
  clampColumnReverseScrollTop,
  clearChatSurfaceReturn,
  columnReverseMaxScroll,
  createChatScrollController,
  isColumnReverseShrinkClamp,
  planPendingMessageSlide,
  readChatScroll,
  rememberChatSurfaceDeparture,
  revealElement,
  setActiveChatFeedKey,
  shiftColumnReverseScrollTop,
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
  const addRow = (id: string, fromBottom: () => number, height = 100) => {
    const row = document.createElement("div")
    row.dataset.messageId = id
    row.getBoundingClientRect = () => {
      const bottom = state.viewport - fromBottom()
      return { top: bottom - height, bottom, height } as DOMRect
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

  it("aligns a row at top inset in column-reverse when block is start", () => {
    const { el, content, state, addRow } = feed({ height: 3000, viewport: 600 })
    const controller = createChatScrollController(el, content)
    // Content-fixed row 1000px above content bottom: at scrollTop 0, top = 600 - 1000 - 100 = -500.
    const row = addRow("match", () => 1000 + state.top)
    revealElement(row, { block: "start", insetPx: 16 })
    // Moving rect.top (-500) to box.top (0) + insetPx (16) needs delta = -516 -> scrollTop = -516.
    expect(el.scrollTop).toBe(-516)
    expect(row.getBoundingClientRect().top).toBe(16)
    expect(window.__dittoChatScrollWrites?.reveal).toBe(1)

    // From higher up in history, revealing a newer row moves toward 0 without clamping positive.
    el.scrollTop = -1500
    // At scrollTop -1500, row.top = 600 - (1000 - 1500) - 100 = 1000; delta = 1000 - 16 = +984 -> -516.
    revealElement(row, { block: "start", insetPx: 16 })
    expect(el.scrollTop).toBe(-516)
    expect(row.getBoundingClientRect().top).toBe(16)
    expect(window.__dittoChatScrollWrites?.reveal).toBe(2)

    // Near the latest message, block:"start" clamps cleanly at 0 (never positive).
    const newest = addRow("newest", () => 20 + state.top)
    el.scrollTop = -100
    revealElement(newest, { block: "start", insetPx: 16 })
    expect(el.scrollTop).toBe(0)
    controller.dispose()
  })

  it("centres a row that fits, but shows the start of one that does not (DITTO-4888)", () => {
    const { el, content, state, addRow } = feed({ height: 5000, viewport: 600 })
    el.style.scrollPaddingTop = "40px"
    const controller = createChatScrollController(el, content)
    // The visible area is 40..600, so its centre is 320.
    const short = addRow("short", () => 1000 + state.top)
    controller.reveal(short, { block: "center" })
    expect(short.getBoundingClientRect().top).toBe(270)

    // Taller than the visible 560px: from below and from above, its start
    // lands below the header instead of its middle landing in the centre.
    const tall = addRow("tall", () => 1000 + state.top, 1400)
    for (const from of [0, -4400]) {
      el.scrollTop = from
      controller.reveal(tall, { block: "center" })
      expect(tall.getBoundingClientRect().top).toBe(40)
      controller.reveal(tall, { block: "center", insetPx: 48 })
      expect(tall.getBoundingClientRect().top).toBe(88)
    }
    controller.dispose()
  })

  it("falls back to scrollIntoView outside the feed and honors start insetPx", () => {
    const outside = document.createElement("div")
    outside.style.scrollMarginTop = "4px"
    document.body.appendChild(outside)
    const seenMargins: string[] = []
    const scrollIntoView = vi.fn(() => {
      seenMargins.push(outside.style.scrollMarginTop)
    })
    outside.scrollIntoView = scrollIntoView
    revealElement(outside, { block: "center", smooth: true })
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: "center",
      behavior: "smooth",
    })
    expect(seenMargins[0]).toBe("4px")

    revealElement(outside, { block: "start", insetPx: 16 })
    expect(scrollIntoView).toHaveBeenLastCalledWith({
      block: "start",
      behavior: "auto",
    })
    expect(seenMargins[1]).toBe("16px")
    expect(outside.style.scrollMarginTop).toBe("4px")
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

  it("publishes the live viewport height for the send buffer", () => {
    const resize = withResizeObserver()
    const { el, content, state } = feed({ height: 3000, viewport: 600 })
    createChatScrollController(el, content)
    const published = () => el.style.getPropertyValue("--chat-viewport-height")
    expect(published()).toBe("600px")
    state.viewport = 320
    resize()
    expect(published()).toBe("320px")
    // A hidden feed measures 0 and keeps the last real height.
    state.viewport = 0
    resize()
    expect(published()).toBe("320px")
  })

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

  it("keeps the prompt below a clear header that covers the top of the feed", () => {
    const resize = withResizeObserver()
    const { el, content, state } = feed({ height: 3000, viewport: 600 })
    el.style.setProperty("scroll-padding-top", "56px")
    let turnHeight = 532
    latestTurn(content, state, () => turnHeight)
    const controller = createChatScrollController(el, content)
    controller.toLatest({ reason: "send" })
    controller.liftLatest()
    expect(state.top).toBe(0)
    turnHeight = 900
    resize()
    expect(state.top).toBe(-368)
  })

  /** The sent bubble, `height` px tall, at the top of its turn. */
  const promptIn = (row: HTMLElement, height: number) => {
    const prompt = document.createElement("div")
    prompt.className = "chat-message-row is-user"
    prompt.getBoundingClientRect = () => {
      const { top } = row.getBoundingClientRect()
      return { top, bottom: top + height, height } as DOMRect
    }
    row.appendChild(prompt)
    return prompt
  }

  it("holds a prompt taller than the feed by its end, so the reply starts on screen", () => {
    const resize = withResizeObserver()
    const { el, content, state } = feed({ height: 5000, viewport: 612 })
    let turnHeight = 1700
    const prompt = promptIn(
      latestTurn(content, state, () => turnHeight),
      1600
    )
    const controller = createChatScrollController(el, content)
    controller.toLatest({ reason: "send" })
    controller.liftLatest()
    // The waiting row under the prompt fits: the feed stays at the latest.
    expect(state.top).toBe(0)
    turnHeight = 1800
    resize()
    expect(state.top).toBe(0)
    // 40% of the 600px below the inset is the reply's; more grows off screen.
    turnHeight = 2400
    resize()
    expect(prompt.getBoundingClientRect().bottom).toBe(612 - 240)
    turnHeight = 3000
    resize()
    expect(prompt.getBoundingClientRect().bottom).toBe(612 - 240)
  })

  it("keeps a prompt that leaves the reply its share at the top", () => {
    const resize = withResizeObserver()
    const { el, content, state } = feed({ height: 5000, viewport: 612 })
    let turnHeight = 500
    const row = latestTurn(content, state, () => turnHeight)
    promptIn(row, 360)
    const controller = createChatScrollController(el, content)
    controller.liftLatest()
    turnHeight = 1500
    resize()
    expect(row.getBoundingClientRect().top).toBe(12)
  })

  it("leaves a reader who scrolled alone while the reply to a long prompt grows", () => {
    const resize = withResizeObserver()
    const { el, content, state } = feed({ height: 5000, viewport: 612 })
    let turnHeight = 1700
    promptIn(
      latestTurn(content, state, () => turnHeight),
      1600
    )
    const controller = createChatScrollController(el, content)
    controller.liftLatest()
    el.dispatchEvent(new Event("wheel"))
    state.top = -900
    turnHeight = 2600
    resize()
    expect(controller.isLifted()).toBe(false)
    expect(window.__dittoChatScrollWrites?.lift).toBeUndefined()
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

  it("does not trigger a lift write on a sub-threshold mobile keyboard shrink when scroll fires before ResizeObserver", () => {
    // Regression for TLA+ counterexample:
    // Init -> liftLatestAction -> mobileKeyboardShrinkScrollFirst -> runResizeObserver
    vi.stubGlobal("innerWidth", 390)
    const resize = withResizeObserver()
    const { el, content, state } = feed({ height: 3000, viewport: 600 })
    const turnHeight = 560
    latestTurn(content, state, () => turnHeight)
    const controller = createChatScrollController(el, content)
    controller.toLatest({ reason: "send" })
    controller.liftLatest()
    expect(state.top).toBe(0)

    // Sub-threshold 50px animated keyboard frame where scroll precedes ResizeObserver.
    state.viewport = 550
    el.dispatchEvent(new Event("scroll"))
    resize()

    expect(state.top).toBe(0)
    expect(window.__dittoChatScrollWrites?.lift).toBeUndefined()
    controller.dispose()
  })

  it("refreshes the viewport height baseline in liftLatest so a keyboard shrink after an unobserved growth still suppresses lift", () => {
    // Regression for TLA+ counterexample:
    // Init -> mobileKeyboardShrinkScrollFirst -> viewportGrowsBack -> liftLatestAction -> mobileKeyboardShrinkScrollFirst -> runResizeObserver
    vi.stubGlobal("innerWidth", 390)
    const resize = withResizeObserver()
    const { el, content, state } = feed({ height: 3000, viewport: 600 })
    const turnHeight = 560
    latestTurn(content, state, () => turnHeight)
    const controller = createChatScrollController(el, content)

    state.viewport = 550
    el.dispatchEvent(new Event("scroll"))
    state.viewport = 600
    controller.liftLatest()

    state.viewport = 550
    el.dispatchEvent(new Event("scroll"))
    resize()

    expect(state.top).toBe(0)
    expect(window.__dittoChatScrollWrites?.lift).toBeUndefined()
    controller.dispose()
  })

  it("cancels an in-flight restore RAF loop when liftLatest takes ownership", async () => {
    // Regression for TLA+ counterexample:
    // Init -> startRestore -> liftLatestAction -> runRestoreRaf
    const rafQueue: Array<FrameRequestCallback> = []
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafQueue.push(cb)
      return rafQueue.length
    })
    const resize = withResizeObserver()
    const { el, content, state } = feed({ height: 3000, viewport: 600 })
    let turnHeight = 300
    latestTurn(content, state, () => turnHeight)
    const controller = createChatScrollController(el, content)

    const restorePromise = controller.restore({
      fromLatest: 500,
      anchor: { messageId: "missing", fromBottom: 10 },
    })
    controller.liftLatest()
    turnHeight = 900
    resize()
    expect(state.top).toBe(-312)

    while (rafQueue.length > 0) {
      const cb = rafQueue.shift()!
      cb(0)
    }

    expect(await restorePromise).toBe(false)
    expect(controller.isLifted()).toBe(true)
    expect(state.top).toBe(-312)
    expect(window.__dittoChatScrollWrites?.restore).toBeUndefined()
    controller.dispose()
  })
})

describe("The message box growing over the end of the chat (DITTO-5330)", () => {
  let resize = () => {}
  beforeEach(() => {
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
  })
  afterEach(() => vi.unstubAllGlobals())

  /** A feed whose newest message ends above `state.padding` px of clearance. */
  const restingAt = (top: number) => {
    const { el, content, state } = feed({ height: 3000, viewport: 800 })
    const clearance = { px: 112 }
    content.getBoundingClientRect = () =>
      ({ bottom: state.viewport - state.top }) as DOMRect
    const list = document.createElement("div")
    list.className = "messages-list"
    list.style.paddingBottom = "112px"
    const message = document.createElement("div")
    message.className = "chat-message-row"
    message.getBoundingClientRect = () =>
      ({ bottom: state.viewport - state.top - clearance.px }) as DOMRect
    list.appendChild(message)
    content.appendChild(list)
    state.top = top
    const controller = createChatScrollController(el, content)
    return {
      el,
      state,
      controller,
      /** Desktop: the feed shrinks and the browser anchors the reader. */
      shrink: (px: number) => {
        state.viewport -= px
        state.top -= px
      },
      /** Phone: the list's padding grows and the browser anchors the reader. */
      pad: (px: number) => {
        clearance.px += px
        list.style.paddingBottom = `${clearance.px}px`
        state.height += px
        state.top -= px
      },
    }
  }

  it.each(["shrink", "pad"] as const)(
    "moves a reader resting just above the latest up with the box (%s)",
    (grow) => {
      const view = restingAt(-55)
      view[grow](60)
      resize()
      expect(view.state.top).toBe(-55)
      view[grow](56)
      // The anchoring scroll can arrive before the observer.
      view.el.dispatchEvent(new Event("scroll"))
      resize()
      expect(view.state.top).toBe(-55)
      view.controller.dispose()
    }
  )

  it.each(["shrink", "pad"] as const)(
    "leaves a reader alone once the end of the chat is off screen (%s)",
    (grow) => {
      const view = restingAt(-200)
      view[grow](116)
      view.el.dispatchEvent(new Event("scroll"))
      resize()
      expect(view.state.top).toBe(-316)
      expect(window.__dittoChatScrollWrites?.latest).toBeUndefined()
      view.controller.dispose()
    }
  )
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

describe("column-reverse coordinate helpers and shrink-clamp recovery (DITTO-3698)", () => {
  const withResizeObserver = (nativeAnchoring: boolean) => {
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
    vi.stubGlobal("CSS", { supports: () => nativeAnchoring })
    return () => {
      for (const callback of callbacks) callback()
    }
  }

  afterEach(() => vi.unstubAllGlobals())

  it("clamps and shifts column-reverse scrollTop cleanly and detects shrink clamps", () => {
    expect(columnReverseMaxScroll(2723, 790)).toBe(1933)
    expect(columnReverseMaxScroll(400, 790)).toBe(0)
    expect(clampColumnReverseScrollTop(45, 1933)).toBe(0)
    expect(clampColumnReverseScrollTop(-2500, 1933)).toBe(-1933)
    expect(clampColumnReverseScrollTop(-1400, 1933)).toBe(-1400)
    expect(shiftColumnReverseScrollTop(-1932, 532, 1933)).toBe(-1400)
    expect(shiftColumnReverseScrollTop(0, 288, 1933)).toBe(0)
    // Content shrink clamps live scrollTop to -nextMaxScroll (exact or 1px subpixel).
    expect(isColumnReverseShrinkClamp(2780, 1933, -1933)).toBe(true)
    expect(isColumnReverseShrinkClamp(2780, 1933, -1932)).toBe(true)
    // Viewport growth clamps live scrollTop to -nextMaxScroll.
    expect(isColumnReverseShrinkClamp(1500, 1156, -1156)).toBe(true)
    // In-bounds shrink (including concurrent user scroll toward latest) does not clamp.
    expect(isColumnReverseShrinkClamp(4210, 3363, -1400)).toBe(false)
    expect(isColumnReverseShrinkClamp(2780, 1933, -1000)).toBe(false)
    // Non-scrollable feed at scrollTop === 0 is not a shrink clamp.
    expect(isColumnReverseShrinkClamp(500, 0, 0)).toBe(false)
    // Growth never shrink-clamps.
    expect(isColumnReverseShrinkClamp(1933, 2780, -1400)).toBe(false)
    // WebKit/iOS rubber-band overscroll (unchanged maxScroll) is not a shrink clamp.
    expect(isColumnReverseShrinkClamp(2400, 2400, -2440)).toBe(false)
  })

  for (const engine of [
    { name: "Chromium (native overflow-anchor)", native: true },
    { name: "WebKit (fallback anchoring)", native: false },
  ]) {
    it(`keeps the reader's visible anchor across a near-top shrink clamp on ${engine.name} even when scroll fires before ResizeObserver`, () => {
      const resize = withResizeObserver(engine.native)
      // Matches W5-1 geometry: viewport=790, content grows 2723 -> 3570 (+847),
      // then shrinks back to 2723 while scrolled at fromTop=533 (raw=-2247).
      const { el, content, state } = feed({ height: 3570, viewport: 790 })
      // Anchor row's top sits 254px above the viewport bottom (y=536) at raw=-2247,
      // i.e. distance from top of content is 533 + 536 = 1069.
      const rowOffsetFromContentTop = 1069
      const row = document.createElement("div")
      row.dataset.messageId = "w5-pair-5"
      const formChild = document.createElement("div")
      row.getBoundingClientRect = () => {
        const max = Math.max(0, state.height - state.viewport)
        const fromOldest = max - Math.min(max, Math.max(0, -state.top))
        const top = rowOffsetFromContentTop - fromOldest
        return { top, bottom: top + 900, height: 900 } as DOMRect
      }
      formChild.getBoundingClientRect = () => {
        const rr = row.getBoundingClientRect()
        return { top: rr.top + 100, bottom: rr.bottom, height: 800 } as DOMRect
      }
      row.appendChild(formChild)
      content.appendChild(row)

      const controller = createChatScrollController(el, content)
      state.top = -2247
      el.dispatchEvent(new Event("scroll"))
      const beforeTop = row.getBoundingClientRect().top

      // Content below shrinks by 847px -> browser clamps scrollTop to -1933
      // (fromTop=0, Prompt #1) and dispatches `scroll` BEFORE ResizeObserver.
      formChild.remove()
      state.height = 2723
      state.top = -1933
      el.dispatchEvent(new Event("scroll"))
      resize()

      expect(state.top).toBe(-1400)
      expect(row.getBoundingClientRect().top).toBe(beforeTop)
      expect(readChatScroll(el).fromOldest).toBe(533)
      expect(window.__dittoChatScrollWrites?.["anchor-fallback"]).toBe(1)
      controller.dispose()
    })
  }

  it("never double-corrects in-bounds growth or in-bounds shrink on Chromium (zero anchor-fallback writes)", () => {
    const resize = withResizeObserver(true)
    const { el, content, state } = feed({ height: 5000, viewport: 600 })
    const rowOffsetFromContentTop = 2600
    const row = document.createElement("div")
    row.dataset.messageId = "mid-row"
    row.getBoundingClientRect = () => {
      const max = Math.max(0, state.height - state.viewport)
      const fromOldest = max - Math.min(max, Math.max(0, -state.top))
      const top = rowOffsetFromContentTop - fromOldest
      return { top, bottom: top + 120, height: 120 } as DOMRect
    }
    content.appendChild(row)

    const controller = createChatScrollController(el, content)
    // Reader sits mid-history (fromOldest = 2600, raw = -1800).
    state.top = -1800
    el.dispatchEvent(new Event("scroll"))

    const rectSpy = vi.spyOn(row, "getBoundingClientRect")

    // 1. In-bounds growth below the fold (5000 -> 5400): native overflow-anchor
    // adjusts scrollTop by -growth with 0 JS anchor-fallback writes and 0 layout reads.
    state.height = 5400
    state.top = -2200
    el.dispatchEvent(new Event("scroll"))
    resize()
    expect(window.__dittoChatScrollWrites?.["anchor-fallback"]).toBeUndefined()
    expect(rectSpy).not.toHaveBeenCalled()
    expect(state.top).toBe(-2200)

    // 1b. If user scrolling overlaps stream growth in the same frame, scrollTop
    // diverges from `-growth`, so the anchor refreshes instead of going stale.
    state.height = 5600
    state.top = -2650
    el.dispatchEvent(new Event("scroll"))
    expect(rectSpy).toHaveBeenCalled()
    rectSpy.mockClear()

    // 2. In-bounds shrink below the fold (5600 -> 4600, newMax=4000 >= 2650):
    // scrollTop stays in bounds, so native anchoring handles it with 0 writes.
    state.height = 4600
    state.top = -1400
    resize()
    expect(window.__dittoChatScrollWrites?.["anchor-fallback"]).toBeUndefined()
    expect(rectSpy).not.toHaveBeenCalled()
    expect(state.top).toBe(-1400)

    // 3. Even if scroll fires before ResizeObserver on an in-bounds shrink,
    // no anchor-fallback write occurs.
    state.height = 4200
    state.top = -1000
    el.dispatchEvent(new Event("scroll"))
    resize()
    expect(window.__dittoChatScrollWrites?.["anchor-fallback"]).toBeUndefined()
    expect(state.top).toBe(-1000)

    controller.dispose()
  })

  it("keeps syncing scroll state when ResizeObserver is unavailable", () => {
    vi.stubGlobal("ResizeObserver", undefined)
    vi.stubGlobal("CSS", { supports: () => true })
    const { el, content, state } = feed({ height: 3000, viewport: 600 })
    const controller = createChatScrollController(el, content)

    // Reader starts pinned at latest, then scrolls up and content shrinks past
    // |scrollTop| without a ResizeObserver to run recovery.
    state.top = -2200
    el.dispatchEvent(new Event("scroll"))
    state.height = 2000
    state.top = -1400
    el.dispatchEvent(new Event("scroll"))

    // Subsequent user scroll remains mid-history; a later viewport shrink must
    // not treat pinnedToLatest as stale true and jump to 0.
    state.top = -500
    el.dispatchEvent(new Event("scroll"))
    state.viewport = 300
    el.dispatchEvent(new Event("scroll"))
    expect(state.top).toBe(-500)
    expect(window.__dittoChatScrollWrites?.latest).toBeUndefined()
    controller.dispose()
  })

  for (const engine of [
    { name: "Chromium (native overflow-anchor)", native: true },
    { name: "WebKit (fallback anchoring)", native: false },
  ]) {
    it(`anchors on the top-most visible row so a lower card's Suspense shrink -> expand -> cancel clamp lands with 0px drift on ${engine.name}`, () => {
      const resize = withResizeObserver(engine.native)
      const { el, content, state } = feed({ height: 2723, viewport: 790 })
      // Models W5-1 multi-row geometry: pair-3/4 sit above pair-5, pair-6 sits below.
      let pair5Height = 464
      const rowDefs = [
        { id: "w5-pair-3", top: () => 524, height: () => 225 },
        { id: "w5-pair-4", top: () => 749, height: () => 226 },
        { id: "w5-pair-5", top: () => 975, height: () => pair5Height },
        { id: "w5-pair-6", top: () => 975 + pair5Height, height: () => 225 },
      ]
      const rows = rowDefs.map((def) => {
        const r = document.createElement("div")
        r.dataset.messageId = def.id
        r.getBoundingClientRect = () => {
          const max = Math.max(0, state.height - state.viewport)
          const fromOldest = max - Math.min(max, Math.max(0, -state.top))
          const top = def.top() - fromOldest
          const h = def.height()
          return { top, bottom: top + h, height: h } as DOMRect
        }
        content.appendChild(r)
        return r
      })

      const controller = createChatScrollController(el, content)
      // Reader scrolled near top (fromOldest = 623, scrollTop = -1310).
      state.top = -1310
      el.dispatchEvent(new Event("scroll"))
      const beforeTop3 = rows[0].getBoundingClientRect().top

      // Frame 1 (Edit clicked -> Suspense fallback): pair-5 shrinks -151px,
      // pulling pair-6 into the bottom of the viewport while pair-3 stays fixed.
      pair5Height = 313
      state.height = 2572
      if (engine.native) {
        state.top = -1159
        el.dispatchEvent(new Event("scroll"))
      }
      resize()

      // Frame 2 (AutomationForm mounts): pair-5 grows +998px, pushing pair-6 offscreen.
      pair5Height = 1311
      state.height = 3570
      if (engine.native) {
        state.top = -2157
        el.dispatchEvent(new Event("scroll"))
      }
      resize()

      // Frame 3 (Cancel clicked): pair-5 shrinks -847px back to 464px ->
      // browser clamps scrollTop to -1933 (fromOldest = 0) before ResizeObserver.
      pair5Height = 464
      state.height = 2723
      state.top = -1933
      el.dispatchEvent(new Event("scroll"))
      resize()

      expect(state.top).toBe(-1310)
      expect(readChatScroll(el).fromOldest).toBe(623)
      expect(rows[0].getBoundingClientRect().top).toBe(beforeTop3)
      controller.dispose()
    })
  }

  it("holds a lifted turn at its top inset when an expanded tool card collapses at stream end without writing during growth", () => {
    const resize = withResizeObserver(true)
    const { el, content, state } = feed({ height: 2600, viewport: 600 })
    let turnHeight = 588
    const row = document.createElement("div")
    row.className = "message-pair"
    row.dataset.messageId = "pending-1"
    row.setAttribute("data-latest-turn", "")
    row.getBoundingClientRect = () => {
      const bottom = state.viewport - state.top
      return {
        top: bottom - turnHeight,
        bottom,
        height: turnHeight,
      } as DOMRect
    }
    content.appendChild(row)

    const controller = createChatScrollController(el, content)
    controller.toLatest({ reason: "send" })
    controller.liftLatest()

    // Reply grows past viewport: 1 lift write places prompt at 12px.
    turnHeight = 1200
    state.height = 3212
    resize()
    expect(state.top).toBe(-612)
    expect(row.getBoundingClientRect().top).toBe(12)
    expect(window.__dittoChatScrollWrites?.lift).toBe(1)

    // Tool card inside the lifted turn collapses by 350px at stream end:
    // 1 lift write brings prompt back from y=362 to y=12, even if a
    // non-clamping scroll event fires before ResizeObserver.
    turnHeight = 850
    state.height = 2862
    el.dispatchEvent(new Event("scroll"))
    resize()
    expect(state.top).toBe(-262)
    expect(row.getBoundingClientRect().top).toBe(12)
    expect(window.__dittoChatScrollWrites?.lift).toBe(2)

    controller.dispose()
  })

  it("uses live scrollTop when user scrolling and content shrink occur in the same frame", () => {
    const resize = withResizeObserver(true)
    const { el, content, state } = feed({ height: 3570, viewport: 790 })
    const rowOffsetFromContentTop = 1500
    const row = document.createElement("div")
    row.dataset.messageId = "concurrent-row"
    row.getBoundingClientRect = () => {
      const max = Math.max(0, state.height - state.viewport)
      const fromOldest = max - Math.min(max, Math.max(0, -state.top))
      const top = rowOffsetFromContentTop - fromOldest
      return { top, bottom: top + 200, height: 200 } as DOMRect
    }
    content.appendChild(row)

    const controller = createChatScrollController(el, content)

    // Case A: reader was near top (-2247), then content shrinks (max 2780 -> 1933)
    // in the same frame the user scrolls toward latest to -1000 (in bounds).
    // Must NOT defer or overwrite the user's scroll back to the old anchor.
    state.top = -2247
    el.dispatchEvent(new Event("scroll"))
    state.height = 2723
    state.top = -1000
    el.dispatchEvent(new Event("scroll"))
    resize()
    expect(state.top).toBe(-1000)
    expect(window.__dittoChatScrollWrites?.["anchor-fallback"]).toBeUndefined()

    // Case B: reader was in bounds (-1500, fromOldest=1280, row visible at y=220),
    // then content shrinks (max 2780 -> 1933) in the same frame a user scroll hits
    // the new oldest edge (-1933). Live scrollTop catches the clamp and recovers.
    state.height = 3570
    state.top = -1500
    el.dispatchEvent(new Event("scroll"))
    const beforeTop = row.getBoundingClientRect().top
    expect(beforeTop).toBe(220)
    state.height = 2723
    state.top = -1933
    el.dispatchEvent(new Event("scroll"))
    resize()
    expect(row.getBoundingClientRect().top).toBe(beforeTop)
    expect(window.__dittoChatScrollWrites?.["anchor-fallback"]).toBe(1)

    controller.dispose()
  })
})
