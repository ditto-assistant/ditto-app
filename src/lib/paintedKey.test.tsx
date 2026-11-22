import { createRoot, createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createPaintedKey } from "./deferredOpen"

// Frames are driven by hand, as in afterNextPaint.test.ts: a key change waits
// for the next frame, then the task after it.
const frames: FrameRequestCallback[] = []
const paint = () => {
  frames.shift()!(performance.now())
  vi.advanceTimersByTime(0)
  flush()
}

describe("createPaintedKey", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    frames.length = 0
  })

  const setup = (initial: string | undefined) => {
    vi.useFakeTimers()
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback)
      return frames.length
    })
    vi.stubGlobal("cancelAnimationFrame", () => {})
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    })
    let dispose = () => {}
    const api = createRoot((d) => {
      dispose = d
      const [key, setKey] = createSignal<string | undefined>(initial)
      return { key: createPaintedKey(key), setKey }
    })
    flush()
    return { ...api, dispose }
  }

  it("passes the first key at once", () => {
    const { key, dispose } = setup("a")
    expect(key()).toBe("a")
    dispose()
  })

  it("answers undefined from the change until the frame has painted", () => {
    const { key, setKey, dispose } = setup("a")
    setKey("b")
    flush()
    expect(key()).toBeUndefined()
    vi.advanceTimersByTime(500)
    expect(key()).toBeUndefined()
    paint()
    expect(key()).toBe("b")
    dispose()
  })

  it("lets the last of several quick changes through, and never an earlier one", () => {
    const { key, setKey, dispose } = setup("a")
    const seen: (string | undefined)[] = []
    setKey("b")
    flush()
    seen.push(key())
    setKey("c")
    flush()
    seen.push(key())
    while (frames.length) {
      paint()
      seen.push(key())
    }
    expect(seen.filter((value) => value !== undefined)).toEqual(["c"])
    expect(key()).toBe("c")
    dispose()
  })

  it("passes a key at once when it arrives after none", () => {
    const { key, setKey, dispose } = setup(undefined)
    expect(key()).toBeUndefined()
    setKey("a")
    flush()
    expect(key()).toBe("a")
    setKey(undefined)
    flush()
    expect(key()).toBeUndefined()
    setKey("b")
    flush()
    expect(key()).toBe("b")
    expect(frames).toHaveLength(0)
    dispose()
  })

  it("does not wait for a key that comes back before its paint", () => {
    const { key, setKey, dispose } = setup("a")
    setKey("b")
    flush()
    setKey("a")
    flush()
    expect(key()).toBe("a")
    dispose()
  })
})
