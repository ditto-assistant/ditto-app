import { flush } from "solid-js"
import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2MobileSidebarWave from "./V2MobileSidebarWave"

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("mobile sidebar wave lifecycle", () => {
  it("keeps a static poster without animating for reduced motion", () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    const requestFrame = vi.spyOn(window, "requestAnimationFrame")
    render(() => <V2MobileSidebarWave />)
    expect(screen.getByTestId("v2-mobile-sidebar-wave")).toHaveAttribute(
      "aria-hidden",
      "true"
    )
    expect(requestFrame).not.toHaveBeenCalled()
  })

  it("pauses offscreen or hidden and releases observers and frames on close", async () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    const requestFrame = vi
      .spyOn(window, "requestAnimationFrame")
      .mockReturnValue(17)
    const cancelFrame = vi.spyOn(window, "cancelAnimationFrame")
    const resizeDisconnect = vi.fn()
    const intersectionDisconnect = vi.fn()
    let setIntersection!: (entries: Array<{ isIntersecting: boolean }>) => void
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect = resizeDisconnect
      }
    )
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: typeof setIntersection) {
          setIntersection = callback
        }
        observe() {}
        disconnect = intersectionDisconnect
      }
    )
    let hidden = false
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() =>
      hidden ? "hidden" : "visible"
    )
    const { unmount } = render(() => <V2MobileSidebarWave />)
    await Promise.resolve()
    expect(screen.getByTestId("v2-mobile-sidebar-wave")).toHaveAttribute(
      "aria-hidden",
      "true"
    )
    expect(requestFrame).toHaveBeenCalledOnce()
    setIntersection([{ isIntersecting: false }])
    flush()
    expect(cancelFrame).toHaveBeenCalledWith(17)
    setIntersection([{ isIntersecting: true }])
    flush()
    expect(requestFrame).toHaveBeenCalledTimes(2)
    hidden = true
    document.dispatchEvent(new Event("visibilitychange"))
    expect(cancelFrame).toHaveBeenCalledTimes(2)
    hidden = false
    document.dispatchEvent(new Event("visibilitychange"))
    expect(requestFrame).toHaveBeenCalledTimes(3)
    unmount()
    expect(resizeDisconnect).toHaveBeenCalledOnce()
    expect(intersectionDisconnect).toHaveBeenCalledOnce()
    expect(cancelFrame).toHaveBeenCalledTimes(3)
    document.dispatchEvent(new Event("visibilitychange"))
    expect(requestFrame).toHaveBeenCalledTimes(3)
  })
})
