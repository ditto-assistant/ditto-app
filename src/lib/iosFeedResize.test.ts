import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createIOSFeedResizePreserver } from "./iosFeedResize"

function fixture(scrollTop = 1800) {
  const state = {
    scrollTop,
    scrollHeight: 2400,
    clientHeight: 600,
    clientWidth: 390,
    rowTop: 920,
    scope: "thread-a",
  }
  const container = document.createElement("div")
  for (const key of ["scrollHeight", "clientHeight", "clientWidth"] as const) {
    Object.defineProperty(container, key, { get: () => state[key] })
  }
  Object.defineProperty(container, "scrollTop", {
    get: () => state.scrollTop,
    set: (value: number) => {
      state.scrollTop = value
    },
  })
  container.getBoundingClientRect = () =>
    ({
      top: 100,
      bottom: 100 + state.clientHeight,
      height: state.clientHeight,
    }) as DOMRect
  const row = document.createElement("div")
  row.className = "message-pair"
  row.dataset.messageId = "stable-row"
  row.getBoundingClientRect = () =>
    ({
      top: 100 + state.rowTop - state.scrollTop,
      bottom: 300 + state.rowTop - state.scrollTop,
      height: 200,
    }) as DOMRect
  container.append(row)
  document.body.append(container)
  const guard = createIOSFeedResizePreserver(container, () => state.scope)
  return { state, container, row, guard }
}

describe("native iOS feed height preservation", () => {
  const frames = new Map<number, FrameRequestCallback>()
  beforeEach(() => {
    frames.clear()
    let nextFrame = 0
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.set(++nextFrame, callback)
      return nextFrame
    })
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      frames.delete(id)
    })
  })
  afterEach(() => {
    document.body.replaceChildren()
    vi.restoreAllMocks()
  })
  const paint = () => {
    const pending = [...frames.values()]
    frames.clear()
    pending.forEach((callback) => callback(performance.now()))
  }

  it("coalesces full long-feed anchor scans while keeping same-frame reading intent", () => {
    const { state, container, row, guard } = fixture(900)
    const reads = Array.from({ length: 1000 }, (_, index) => {
      const extra = document.createElement("div")
      extra.className = "message-pair"
      extra.dataset.messageId = `extra-${index}`
      const read = vi.fn(() => ({ top: 5000, bottom: 5100 }) as DOMRect)
      extra.getBoundingClientRect = read
      container.append(extra)
      return read
    })
    const retainedRead = vi.spyOn(row, "getBoundingClientRect")
    for (let i = 0; i < 20; i++) {
      state.scrollTop += 2
      container.dispatchEvent(new Event("scroll"))
    }
    // Event handling reads only the retained anchor, independent of row count.
    reads.forEach((read) => expect(read).not.toHaveBeenCalled())
    expect(retainedRead).toHaveBeenCalledTimes(20)
    expect(frames.size).toBe(0)
    for (let i = 0; i < 20; i++) {
      state.scrollTop += 12
      container.dispatchEvent(new Event("scroll"))
    }
    reads.forEach((read) => expect(read).not.toHaveBeenCalled())
    expect(frames.size).toBe(1)
    paint()
    reads.forEach((read) => expect(read).toHaveBeenCalledOnce())
    guard.dispose()
  })

  it("preserves the latest scroll anchor when resize beats the queued capture", () => {
    const { state, container, row, guard } = fixture(900)
    state.scrollTop = 1140
    container.dispatchEvent(new Event("scroll"))
    expect(frames.size).toBe(1)
    const offset = row.getBoundingClientRect().top
    state.clientHeight = 400
    state.rowTop += 18
    // RAF sees the new height before RO; it must not overwrite old geometry.
    paint()
    guard.resize()
    expect(row.getBoundingClientRect().top).toBe(offset)
    expect(state.scrollTop).toBe(1158)
    guard.dispose()
  })

  it("cancels queued anchor capture on dispose", () => {
    const { state, container, guard } = fixture(900)
    state.scrollTop = 1140
    container.dispatchEvent(new Event("scroll"))
    expect(frames.size).toBe(1)
    guard.dispose()
    expect(frames.size).toBe(0)
  })

  it("keeps an already-pinned feed at bottom before every keyboard/composer animation paint", () => {
    const { state, guard } = fixture()
    for (const height of [580, 548, 470, 330, 480, 600]) {
      state.clientHeight = height
      guard.resize()
      expect(state.scrollTop).toBe(state.scrollHeight - height)
    }
    guard.dispose()
  })

  it("preserves the captured message offset for a reader during height changes", () => {
    const { state, row, guard } = fixture(900)
    const top = row.getBoundingClientRect().top
    state.clientHeight = 350
    state.rowTop += 18
    guard.resize()
    expect(row.getBoundingClientRect().top).toBe(top)
    expect(state.scrollTop).toBe(918)
    guard.dispose()
  })

  it("adopts deliberate scrolling during a resize instead of restoring old bottom intent", () => {
    const { state, container, guard } = fixture()
    state.clientHeight = 500
    container.dispatchEvent(new Event("wheel"))
    state.scrollTop = 900
    container.dispatchEvent(new Event("scroll"))
    guard.resize()
    expect(state.scrollTop).toBe(900)
    state.clientHeight = 400
    guard.resize()
    expect(state.scrollTop).toBe(900)
    guard.dispose()
  })

  it("does not mistake resize-clamped scroll events for a reader action", () => {
    const { state, container, guard } = fixture()
    state.clientHeight = 500
    container.dispatchEvent(new Event("scroll"))
    guard.resize()
    expect(state.scrollTop).toBe(1900)
    guard.dispose()
  })

  it("honors native user movement when resize delivery precedes its scroll event", () => {
    const { state, container, guard } = fixture()
    state.clientHeight = 500
    container.dispatchEvent(new Event("touchmove"))
    state.scrollTop = 900
    guard.resize()
    expect(state.scrollTop).toBe(900)
    container.dispatchEvent(new Event("scroll"))
    state.clientHeight = 400
    guard.resize()
    expect(state.scrollTop).toBe(900)
    guard.dispose()
  })

  it("follows a reader who deliberately returned to bottom before a later resize", () => {
    const { state, container, guard } = fixture(900)
    container.dispatchEvent(new Event("wheel"))
    state.scrollTop = 1800
    container.dispatchEvent(new Event("scroll"))
    state.clientHeight = 400
    guard.resize()
    expect(state.scrollTop).toBe(2000)
    guard.dispose()
  })

  it("does not let wheel input without an actual scroll suppress bottom following", () => {
    const { state, container, guard } = fixture()
    container.dispatchEvent(new Event("wheel"))
    state.clientHeight = 400
    guard.resize()
    expect(state.scrollTop).toBe(2000)
    guard.dispose()
  })

  it("leaves ordinary content growth and width reflow to their existing owners", () => {
    const { state, guard } = fixture()
    state.scrollHeight += 100
    guard.resize()
    expect(state.scrollTop).toBe(1800)
    state.clientWidth = 768
    state.clientHeight = 500
    guard.resize()
    expect(state.scrollTop).toBe(1800)
    guard.dispose()
  })

  it("does not restore the old thread after navigation or a hidden feed reappears", () => {
    const { state, guard } = fixture()
    state.scope = "thread-b"
    state.clientHeight = 500
    state.scrollTop = 0
    guard.resize()
    expect(state.scrollTop).toBe(0)
    state.clientHeight = 0
    guard.resize()
    state.clientHeight = 400
    state.scrollTop = 30
    guard.resize()
    expect(state.scrollTop).toBe(30)
    guard.dispose()
  })

  it("includes simultaneous content growth when the actual feed viewport shrinks", () => {
    const { state, guard } = fixture()
    state.scrollHeight += 100
    state.clientHeight = 500
    guard.resize()
    expect(state.scrollTop).toBe(2000)
    guard.dispose()
  })

  it("does not write to detached feed nodes", () => {
    const { state, container, guard } = fixture()
    container.remove()
    state.clientHeight = 300
    guard.resize()
    expect(state.scrollTop).toBe(1800)
    guard.dispose()
  })
})
