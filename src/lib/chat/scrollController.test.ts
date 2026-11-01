import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  clearChatSurfaceReturn,
  createScrollController,
  planPendingMessageSlide,
  rememberChatSurfaceDeparture,
  type ScrollController,
  setActiveChatFeed,
  takeChatSurfaceReturn,
} from "./scrollController"

// jsdom does no layout and has neither observer, so the scroller's geometry
// and both observers are driven by hand: `layout` is what the browser would
// have computed, `resize()` is a ResizeObserver delivery, `intersect()` an
// IntersectionObserver one.
interface Geometry {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = []
  constructor(public callback: () => void) {
    FakeResizeObserver.instances.push(this)
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = []
  targets: Element[] = []
  constructor(
    public callback: (entries: Array<{ isIntersecting: boolean }>) => void
  ) {
    FakeIntersectionObserver.instances.push(this)
  }
  observe(target: Element) {
    this.targets.push(target)
  }
  unobserve() {}
  disconnect() {}
}

function makeScroller(layout: Geometry) {
  const scroller = document.createElement("div")
  scroller.className = "messages-scroll-view"
  Object.defineProperty(scroller, "scrollTop", {
    get: () => layout.scrollTop,
    set: (value: number) => {
      layout.scrollTop = Math.min(
        Math.max(0, value),
        Math.max(0, layout.scrollHeight - layout.clientHeight)
      )
    },
    configurable: true,
  })
  Object.defineProperty(scroller, "scrollHeight", {
    get: () => layout.scrollHeight,
    configurable: true,
  })
  Object.defineProperty(scroller, "clientHeight", {
    get: () => layout.clientHeight,
    configurable: true,
  })
  scroller.getBoundingClientRect = () =>
    ({ top: 0, bottom: layout.clientHeight }) as DOMRect
  scroller.scrollTo = ((options: ScrollToOptions) => {
    scroller.scrollTop = options.top ?? 0
  }) as typeof scroller.scrollTo
  const top = document.createElement("div")
  const list = document.createElement("div")
  const bottom = document.createElement("div")
  scroller.append(top, list, bottom)
  document.body.append(scroller)
  return { scroller, top, list, bottom }
}

function addRow(
  list: HTMLElement,
  layout: Geometry,
  id: string,
  contentTop: () => number,
  height = 200
) {
  const row = document.createElement("div")
  row.className = "message-pair"
  row.dataset.messageId = id
  row.getBoundingClientRect = () => {
    const top = contentTop() - layout.scrollTop
    return { top, bottom: top + height, height } as DOMRect
  }
  list.append(row)
  return row
}

describe("ScrollController", () => {
  let layout: Geometry
  let controller: ScrollController
  let parts: ReturnType<typeof makeScroller>
  const resize = () =>
    FakeResizeObserver.instances.forEach((observer) => observer.callback())
  const intersectBottom = (isIntersecting: boolean) => {
    const observer = FakeIntersectionObserver.instances.find((io) =>
      io.targets.includes(parts.bottom)
    )
    observer?.callback([{ isIntersecting }])
  }

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "Date",
        "performance",
        "requestAnimationFrame",
        "cancelAnimationFrame",
      ],
    })
    FakeResizeObserver.instances = []
    FakeIntersectionObserver.instances = []
    vi.stubGlobal("ResizeObserver", FakeResizeObserver)
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver)
    layout = { scrollTop: 0, scrollHeight: 2000, clientHeight: 500 }
    parts = makeScroller(layout)
    controller = createScrollController({
      scroller: parts.scroller,
      topSentinel: parts.top,
      bottomSentinel: parts.bottom,
      prefersReducedMotion: () => true,
    })
  })

  afterEach(() => {
    controller.dispose()
    document.body.innerHTML = ""
    vi.unstubAllGlobals()
    vi.useRealTimers()
    clearChatSurfaceReturn()
    setActiveChatFeed(null, null)
  })

  it("lands at the latest message and follows growth while pinned", () => {
    controller.landAtLatest()
    expect(layout.scrollTop).toBe(1500)
    layout.scrollHeight = 2400
    resize()
    expect(layout.scrollTop).toBe(1900)
  })

  it("leaves a reader who scrolled up alone when content grows", () => {
    controller.landAtLatest()
    parts.scroller.dispatchEvent(new Event("wheel"))
    layout.scrollTop = 900
    parts.scroller.dispatchEvent(new Event("scroll"))
    intersectBottom(false)
    vi.advanceTimersByTime(500)
    layout.scrollHeight = 2400
    resize()
    expect(layout.scrollTop).toBe(900)
    flush()
    expect(controller.atBottom()).toBe(false)
  })

  it("never writes during a touch gesture, even while pinned", () => {
    controller.landAtLatest()
    parts.scroller.dispatchEvent(new Event("touchstart"))
    layout.scrollHeight = 2400
    resize()
    expect(layout.scrollTop).toBe(1500)
  })

  it("jump to latest resumes following", () => {
    controller.landAtLatest()
    parts.scroller.dispatchEvent(new Event("wheel"))
    layout.scrollTop = 200
    intersectBottom(false)
    vi.advanceTimersByTime(500)
    controller.jumpToLatest()
    expect(layout.scrollTop).toBe(1500)
    layout.scrollHeight = 2600
    resize()
    expect(layout.scrollTop).toBe(2100)
  })

  it("puts the reader back after an unconsented reset to the top", () => {
    controller.landAtLatest()
    parts.scroller.dispatchEvent(new Event("scroll"))
    parts.scroller.dispatchEvent(new Event("wheel"))
    layout.scrollTop = 700
    parts.scroller.dispatchEvent(new Event("scroll"))
    intersectBottom(false)
    vi.advanceTimersByTime(500)
    // No gesture: something else zeroed the offset.
    layout.scrollTop = 0
    parts.scroller.dispatchEvent(new Event("scroll"))
    expect(layout.scrollTop).toBe(700)
  })

  it("holds the visible row across a prepend where anchoring is absent", () => {
    let prepended = 0
    addRow(parts.list, layout, "older", () => 600 + prepended)
    addRow(parts.list, layout, "reading", () => 1000 + prepended)
    parts.scroller.dispatchEvent(new Event("wheel"))
    layout.scrollTop = 950
    intersectBottom(false)
    vi.advanceTimersByTime(500)
    controller.holdReadingPosition()
    // Older history lands above: everything moves down by 800px and the
    // engine did not compensate.
    prepended = 800
    layout.scrollHeight = 2800
    resize()
    expect(layout.scrollTop).toBe(1750)
  })

  it("lifts the latest turn's prompt to the top inset", () => {
    addRow(parts.list, layout, "earlier", () => 400)
    const latest = addRow(parts.list, layout, "latest", () => 1500, 488)
    latest.setAttribute("data-turn-reserve", "")
    layout.scrollTop = 1000
    controller.revealLatestTurn()
    // requestAnimationFrame under fake timers.
    vi.advanceTimersByTime(32)
    expect(layout.scrollTop).toBe(1500 - 12)
  })
})

describe("leave-and-return reading position", () => {
  afterEach(() => {
    clearChatSurfaceReturn()
    setActiveChatFeed(null, null)
  })

  const fakeController = (snapshot: ReturnType<ScrollController["capture"]>) =>
    ({ capture: () => snapshot }) as unknown as ScrollController

  it("remembers a mid-history reader for the same feed only", () => {
    setActiveChatFeed(
      "u:main:t1",
      fakeController({
        scrollTop: 800,
        atBottom: false,
        anchor: { messageId: "m1", offsetTop: 40 },
      })
    )
    rememberChatSurfaceDeparture()
    expect(takeChatSurfaceReturn("u:main:t2")).toBeNull()
    rememberChatSurfaceDeparture()
    expect(takeChatSurfaceReturn("u:main:t1")?.anchor?.messageId).toBe("m1")
    expect(takeChatSurfaceReturn("u:main:t1")).toBeNull()
  })

  it("does not remember a reader at the bottom", () => {
    setActiveChatFeed(
      "u:main:t1",
      fakeController({
        scrollTop: 800,
        atBottom: true,
        anchor: { messageId: "m1", offsetTop: 40 },
      })
    )
    rememberChatSurfaceDeparture()
    expect(takeChatSurfaceReturn("u:main:t1")).toBeNull()
  })
})

describe("planPendingMessageSlide", () => {
  it("slides a local command send into view while the composer is focused", () => {
    expect(
      planPendingMessageSlide({
        pendingId: "remote-turn-1",
        localSend: true,
        composerFocused: true,
      })
    ).toEqual({ isRemote: false, slide: true })
    expect(
      planPendingMessageSlide({ pendingId: "pending-1", composerFocused: true })
    ).toEqual({ isRemote: false, slide: true })
  })

  it("keeps a typing reader in place when another device's stream starts", () => {
    expect(
      planPendingMessageSlide({
        pendingId: "remote-turn-1",
        composerFocused: true,
      })
    ).toEqual({ isRemote: true, slide: false })
  })
})
