import { afterEach, describe, expect, it, vi } from "vitest"
import { afterLayoutSettles } from "@/lib/afterLayoutSettles"

describe("afterLayoutSettles", () => {
  const frames: FrameRequestCallback[] = []
  const flushFrame = () => frames.splice(0).forEach((frame) => frame(0))
  let visibility: DocumentVisibilityState = "visible"

  afterEach(() => {
    vi.restoreAllMocks()
    frames.length = 0
    visibility = "visible"
  })

  const stub = () => {
    vi.spyOn(document, "visibilityState", "get").mockImplementation(
      () => visibility
    )
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) => {
      frames.push(frame)
      return frames.length
    })
  }

  it("waits two frames on a visible page", () => {
    stub()
    const callback = vi.fn()
    afterLayoutSettles(callback)
    flushFrame()
    expect(callback).not.toHaveBeenCalled()
    flushFrame()
    expect(callback).toHaveBeenCalledTimes(1)
  })

  it("runs at once on a hidden page, where frames never come", () => {
    visibility = "hidden"
    stub()
    const callback = vi.fn()
    afterLayoutSettles(callback)
    expect(callback).toHaveBeenCalledTimes(1)
    expect(frames).toHaveLength(0)
  })

  it("runs once when the page is hidden while it waits", () => {
    stub()
    const callback = vi.fn()
    afterLayoutSettles(callback)
    visibility = "hidden"
    document.dispatchEvent(new Event("visibilitychange"))
    expect(callback).toHaveBeenCalledTimes(1)
    flushFrame()
    flushFrame()
    expect(callback).toHaveBeenCalledTimes(1)
  })
})
