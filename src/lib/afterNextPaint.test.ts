import { afterEach, describe, expect, it, vi } from "vitest"
import { afterNextPaint } from "./deferredOpen"

describe("afterNextPaint", () => {
  const frames: FrameRequestCallback[] = []
  const setVisibility = (state: DocumentVisibilityState) =>
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => state,
    })

  afterEach(() => {
    // Unstub first: the stubs must not outlive this block in any order.
    vi.unstubAllGlobals()
    vi.useRealTimers()
    frames.length = 0
    setVisibility("visible")
  })

  const useFrames = () => {
    // Default fake timers (a narrowed toFake config would persist into the
    // other blocks' bare useFakeTimers()), then frames driven by hand.
    vi.useFakeTimers()
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback)
      return frames.length
    })
    vi.stubGlobal("cancelAnimationFrame", () => {})
    setVisibility("visible")
  }

  it("runs in the task after the next frame, however late that frame is", () => {
    useFrames()
    const fn = vi.fn()
    afterNextPaint(fn)
    // A janky frame: well past any short timeout, the click has not painted.
    vi.advanceTimersByTime(500)
    expect(fn).not.toHaveBeenCalled()
    frames.shift()!(performance.now())
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(0)
    expect(fn).toHaveBeenCalledOnce()
  })

  it("runs on the next task when the page is not visible", () => {
    useFrames()
    setVisibility("hidden")
    const fn = vi.fn()
    afterNextPaint(fn)
    vi.advanceTimersByTime(0)
    expect(fn).toHaveBeenCalledOnce()
    expect(frames).toHaveLength(0)
  })

  it("runs at once when the page is hidden while waiting", () => {
    useFrames()
    const fn = vi.fn()
    afterNextPaint(fn)
    setVisibility("hidden")
    document.dispatchEvent(new Event("visibilitychange"))
    expect(fn).toHaveBeenCalledOnce()
    frames.shift()!(performance.now())
    vi.advanceTimersByTime(5000)
    expect(fn).toHaveBeenCalledOnce()
  })

  it("never runs once cancelled", () => {
    useFrames()
    const fn = vi.fn()
    const cancel = afterNextPaint(fn)
    cancel()
    frames.shift()?.(performance.now())
    vi.advanceTimersByTime(5000)
    expect(fn).not.toHaveBeenCalled()
  })
})
