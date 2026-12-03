import { afterEach, describe, expect, it, vi } from "vitest"
import { getTopDrawerPortalRoot, observeTopDrawerGeometry } from "./topDrawer"

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("top drawer geometry observation", () => {
  it("ignores unrelated rows but remeasures for ancestor changes, header replacement and resize", async () => {
    let resizeCallback!: ResizeObserverCallback
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          resizeCallback = callback
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    let frame: FrameRequestCallback | undefined
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frame = callback
      return 1
    })
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {
      frame = undefined
    })
    const runFrame = () => {
      const callback = frame
      frame = undefined
      callback?.(0)
    }
    const app = document.createElement("div")
    app.id = "root"
    const shell = document.createElement("div")
    const header = document.createElement("header")
    header.className = "shell-header"
    header.getBoundingClientRect = vi.fn(
      () => ({ left: 16, bottom: 76, width: 358 }) as DOMRect
    )
    const feed = document.createElement("main")
    shell.append(header, feed)
    app.append(shell)
    document.body.append(app)
    const stop = observeTopDrawerGeometry()
    try {
      expect(header.getBoundingClientRect).toHaveBeenCalledTimes(1)
      feed.append(document.createElement("article"))
      await Promise.resolve()
      expect(frame).toBeUndefined()
      expect(header.getBoundingClientRect).toHaveBeenCalledTimes(1)

      shell.append(document.createElement("aside"))
      await Promise.resolve()
      expect(frame).toBeDefined()
      runFrame()
      expect(header.getBoundingClientRect).toHaveBeenCalledTimes(2)

      const replacement = document.createElement("header")
      replacement.className = "shell-header"
      replacement.getBoundingClientRect = vi.fn(
        () => ({ left: 20, bottom: 90, width: 400 }) as DOMRect
      )
      shell.replaceChild(replacement, header)
      await Promise.resolve()
      expect(frame).toBeDefined()
      runFrame()
      expect(
        getTopDrawerPortalRoot().style.getPropertyValue("--drawer-top")
      ).toBe("89px")
      expect(replacement.getBoundingClientRect).toHaveBeenCalledTimes(1)

      resizeCallback([], {} as ResizeObserver)
      expect(frame).toBeDefined()
      runFrame()
      expect(replacement.getBoundingClientRect).toHaveBeenCalledTimes(2)
    } finally {
      stop()
    }
  })
})
