import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { withScrollPreservationSync } from "./scroll-preservation"

let frames: Map<number, FrameRequestCallback>
let nextFrame: number

const tick = () => {
  vi.advanceTimersByTime(16)
  const pending = [...frames.values()]
  frames.clear()
  pending.forEach((callback) => callback(performance.now()))
}

const fixture = (scrollTop = 409) => {
  const state = {
    scrollTop,
    scrollHeight: 1654,
    clientHeight: 746,
    contentTop: 335.5625,
  }
  const container = document.createElement("div")
  container.className = "messages-scroll-view"
  Object.defineProperties(container, {
    scrollTop: {
      get: () => state.scrollTop,
      set: (value) => (state.scrollTop = value),
    },
    scrollHeight: { get: () => state.scrollHeight },
    clientHeight: { get: () => state.clientHeight },
  })
  container.getBoundingClientRect = () =>
    ({ top: 0, bottom: state.clientHeight }) as DOMRect
  const row = document.createElement("div")
  row.className = "message-pair"
  row.dataset.messageId = "sim-long-37"
  row.getBoundingClientRect = () =>
    ({
      top: state.contentTop - state.scrollTop,
      bottom: state.contentTop - state.scrollTop + 400,
    }) as DOMRect
  container.append(row)
  document.body.append(container)
  return { container, row, state }
}

describe("synchronous chat layout preservation", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    frames = new Map()
    nextFrame = 0
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.set(++nextFrame, callback)
      return nextFrame
    })
    vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id))
  })

  afterEach(() => {
    vi.advanceTimersByTime(1000)
    document.body.innerHTML = ""
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it("preserves the visible row through successive width reflows without requiring a top reset", () => {
    const { row, state } = fixture()
    const offset = row.getBoundingClientRect().top
    withScrollPreservationSync(() => {
      // The browser picked a nested line as its native anchor while opening
      // Tasks. The correct message row moved by 25.4375px despite nonzero top.
      state.scrollHeight = 2422
      state.contentTop = 489.125
      state.scrollTop = 588
    })
    expect(row.getBoundingClientRect().top).toBe(-98.875)
    tick()
    expect(row.getBoundingClientRect().top).toBe(offset)

    state.contentTop += 28
    tick()
    expect(row.getBoundingClientRect().top).toBe(offset)
  })

  it("keeps an already pinned reader at the bottom as layout grows", () => {
    const { state } = fixture(908)
    withScrollPreservationSync(() => {
      state.scrollHeight = 2422
    })
    tick()
    expect(state.scrollTop).toBe(1676)
    state.scrollHeight += 40
    tick()
    expect(state.scrollTop).toBe(1716)
  })

  it.each(["wheel", "touchstart", "pointerdown"])(
    "releases the anchor on %s intent instead of fighting the reader",
    (eventType) => {
      const { container, state } = fixture()
      withScrollPreservationSync(() => {
        state.contentTop += 100
      })
      tick()
      container.dispatchEvent(new Event(eventType))
      state.scrollTop = 700
      state.contentTop += 40
      tick()
      expect(state.scrollTop).toBe(700)
      expect(frames.size).toBe(0)
    }
  )

  it("releases on navigation keys and Jump to latest but keeps ordinary composer typing independent", () => {
    const { container, row, state } = fixture()
    const input = document.createElement("textarea")
    container.append(input)
    const offset = row.getBoundingClientRect().top
    withScrollPreservationSync(() => {
      state.contentTop += 100
    })
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })
    )
    tick()
    expect(row.getBoundingClientRect().top).toBe(offset)
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown" }))
    state.scrollTop = 700
    tick()
    expect(state.scrollTop).toBe(700)
    expect(frames.size).toBe(0)

    withScrollPreservationSync(() => {})
    document.dispatchEvent(new Event("ditto:resume-follow"))
    state.scrollTop = 850
    tick()
    expect(state.scrollTop).toBe(850)
    expect(frames.size).toBe(0)
  })

  it.each([
    ["textarea", false],
    ["textarea", true],
    ["button", false],
    ["button", true],
  ] as const)(
    "allows focus-reveal scrolling after Tab from %s (shift: %s)",
    (tag, shiftKey) => {
      const { container, state } = fixture()
      const origin = document.createElement(tag)
      const destination = document.createElement("button")
      container.append(origin, destination)
      origin.focus()
      withScrollPreservationSync(
        () => {
          state.contentTop += 100
        },
        { durationMs: 1800 }
      )
      tick()

      origin.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true })
      )
      // JSDOM does not implement Tab focus navigation or scroll-into-view.
      // Model the browser's native focus/reveal step after the key event.
      destination.focus()
      state.scrollTop = 700
      tick()
      expect(document.activeElement).toBe(destination)
      expect(state.scrollTop).toBe(700)
      expect(frames.size).toBe(0)
    }
  )

  it("supersedes an earlier transition with the latest captured reading position", () => {
    const { row, state } = fixture()
    withScrollPreservationSync(() => {
      state.contentTop += 100
    })
    tick()
    state.scrollTop += 60
    const latestOffset = row.getBoundingClientRect().top
    withScrollPreservationSync(() => {
      state.contentTop += 50
    })
    expect(frames.size).toBe(1)
    tick()
    expect(row.getBoundingClientRect().top).toBe(latestOffset)
  })

  it.each(["row", "container"])(
    "stops if navigation removes the captured %s",
    (removed) => {
      const { container, row, state } = fixture()
      withScrollPreservationSync(() => {
        state.contentTop += 100
      })
      if (removed === "row") row.remove()
      else container.remove()
      state.scrollTop = 200
      tick()
      expect(state.scrollTop).toBe(200)
      expect(frames.size).toBe(0)
    }
  )

  it("stops after its bounded transition window", () => {
    const { state } = fixture()
    withScrollPreservationSync(() => {}, { durationMs: 32 })
    tick()
    tick()
    state.contentTop += 100
    tick()
    expect(state.scrollTop).toBe(409)
    expect(frames.size).toBe(0)
  })

  it("retains the reset-only fallback for containers without message rows", () => {
    const { row, state } = fixture()
    row.remove()
    withScrollPreservationSync(() => {
      state.scrollTop = 0
    })
    tick()
    expect(state.scrollTop).toBe(409)
    state.scrollTop = 500
    tick()
    expect(state.scrollTop).toBe(500)
  })
})
