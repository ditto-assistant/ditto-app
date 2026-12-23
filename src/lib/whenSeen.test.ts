/// <reference lib="dom" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { whenSeen } from "./whenSeen"

type Entry = { isIntersecting: boolean; intersectionRatio: number }
let report: (entry: Entry) => void = () => {}
let disconnected = 0
let visibility: DocumentVisibilityState = "visible"

beforeEach(() => {
  vi.useFakeTimers()
  disconnected = 0
  visibility = "visible"
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility
  )
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: Entry[]) => void) {
        report = (entry) => callback([entry])
      }
      observe() {}
      disconnect() {
        disconnected += 1
      }
    }
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const inView = (ratio: number) =>
  report({ isIntersecting: ratio > 0, intersectionRatio: ratio })
const hide = (state: DocumentVisibilityState) => {
  visibility = state
  document.dispatchEvent(new Event("visibilitychange"))
}

describe("whenSeen", () => {
  it("fires once, after half the element has been on screen for a second", () => {
    const seen = vi.fn()
    whenSeen(document.createElement("div"), seen)
    inView(0.5)
    vi.advanceTimersByTime(999)
    expect(seen).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(seen).toHaveBeenCalledOnce()
    expect(disconnected).toBe(1)
    inView(1)
    vi.advanceTimersByTime(5_000)
    expect(seen).toHaveBeenCalledOnce()
  })

  it("starts over when it leaves the screen, and ignores a sliver", () => {
    const seen = vi.fn()
    whenSeen(document.createElement("div"), seen)
    inView(0.49)
    vi.advanceTimersByTime(5_000)
    inView(0.8)
    vi.advanceTimersByTime(900)
    inView(0)
    vi.advanceTimersByTime(5_000)
    expect(seen).not.toHaveBeenCalled()
    inView(0.8)
    vi.advanceTimersByTime(1_000)
    expect(seen).toHaveBeenCalledOnce()
  })

  it("doesn't count a tab nobody is looking at", () => {
    const seen = vi.fn()
    whenSeen(document.createElement("div"), seen)
    hide("hidden")
    inView(1)
    vi.advanceTimersByTime(5_000)
    expect(seen).not.toHaveBeenCalled()
    // Hidden part-way through: the second starts again on return.
    hide("visible")
    vi.advanceTimersByTime(600)
    hide("hidden")
    vi.advanceTimersByTime(5_000)
    expect(seen).not.toHaveBeenCalled()
    hide("visible")
    vi.advanceTimersByTime(1_000)
    expect(seen).toHaveBeenCalledOnce()
  })

  it("stops watching when asked", () => {
    const seen = vi.fn()
    const stop = whenSeen(document.createElement("div"), seen)
    inView(1)
    stop()
    vi.advanceTimersByTime(5_000)
    expect(seen).not.toHaveBeenCalled()
    expect(disconnected).toBe(1)
  })

  it("never reports seen without IntersectionObserver", () => {
    vi.stubGlobal("IntersectionObserver", undefined)
    const seen = vi.fn()
    const stop = whenSeen(document.createElement("div"), seen)
    vi.advanceTimersByTime(5_000)
    expect(seen).not.toHaveBeenCalled()
    stop()
  })
})
