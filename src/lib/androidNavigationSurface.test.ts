import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  native: vi.fn(() => true),
  platform: vi.fn(() => "android"),
  sync: vi.fn<(color: string) => Promise<void>>(),
}))
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: mocks.native, getPlatform: mocks.platform },
}))
vi.mock("./systemBars", () => ({ syncAndroidNavigationSurface: mocks.sync }))

import { observeAndroidNavigationSurface } from "./androidNavigationSurface"

describe("Android navigation surface observer", () => {
  let dispose = () => {}
  let pixel: Uint8ClampedArray
  let painted: string[]
  let context: {
    fillStyle: string
    fillRect: () => void
    getImageData: () => { data: Uint8ClampedArray }
  }
  let layers: Element[]

  beforeEach(() => {
    vi.useFakeTimers()
    mocks.native.mockReturnValue(true)
    mocks.platform.mockReturnValue("android")
    mocks.sync.mockReset().mockResolvedValue(undefined)
    painted = []
    pixel = new Uint8ClampedArray([128, 128, 255, 255])
    context = {
      fillStyle: "",
      fillRect: () => painted.push(context.fillStyle),
      getImageData: () => ({ data: pixel }),
    }
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as unknown as CanvasRenderingContext2D
    )
    const background = document.createElement("div")
    background.style.backgroundColor = "transparent"
    const overlay = document.createElement("div")
    overlay.style.backgroundColor = "rgba(0, 0, 255, 0.5)"
    layers = [overlay, background]
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: vi.fn(() => [...layers]),
    })
  })

  afterEach(() => {
    dispose()
    dispose = () => {}
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    document.documentElement.removeAttribute("data-theme")
    delete (document as Partial<Document>).elementsFromPoint
  })

  const resize = async () => {
    window.dispatchEvent(new Event("resize"))
    await vi.advanceTimersByTimeAsync(100)
  }

  it("paints an opaque white base then layers back-to-front and sends the canvas result", async () => {
    dispose = observeAndroidNavigationSurface()
    await vi.advanceTimersByTimeAsync(100)
    expect(painted).toEqual([
      "#ffffff",
      "rgba(0, 0, 0, 0)",
      "rgba(0, 0, 255, 0.5)",
    ])
    expect(mocks.sync).toHaveBeenCalledExactlyOnceWith("#8080ff")
    expect(document.elementsFromPoint).toHaveBeenCalledWith(
      innerWidth / 2,
      innerHeight - 1
    )
  })

  it("deduplicates unchanged colors but sends a changed surface", async () => {
    dispose = observeAndroidNavigationSurface()
    await resize()
    await resize()
    expect(mocks.sync).toHaveBeenCalledTimes(1)
    pixel = new Uint8ClampedArray([16, 32, 48, 255])
    await resize()
    expect(mocks.sync).toHaveBeenLastCalledWith("#102030")
    expect(mocks.sync).toHaveBeenCalledTimes(2)
  })

  it("resamples when the theme changes without a resize", async () => {
    dispose = observeAndroidNavigationSurface()
    await vi.advanceTimersByTimeAsync(100)
    pixel = new Uint8ClampedArray([16, 32, 48, 255])
    document.documentElement.setAttribute("data-theme", "dark")
    await vi.advanceTimersByTimeAsync(101)
    expect(mocks.sync).toHaveBeenLastCalledWith("#102030")
    expect(mocks.sync).toHaveBeenCalledTimes(2)
  })

  it("retries the same color after a rejected native sync", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    mocks.sync.mockRejectedValueOnce(new Error("bridge unavailable"))
    dispose = observeAndroidNavigationSurface()
    await resize()
    await resize()
    expect(mocks.sync.mock.calls).toEqual([["#8080ff"], ["#8080ff"]])
  })

  it("does not let a late failed color invalidate a newer successful color", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    let reject!: (error: Error) => void
    mocks.sync.mockImplementationOnce(
      () =>
        new Promise<void>((_, fail) => {
          reject = fail
        })
    )
    dispose = observeAndroidNavigationSurface()
    await resize()
    pixel = new Uint8ClampedArray([16, 32, 48, 255])
    await resize()
    reject(new Error("old sync failed"))
    await resize()
    expect(mocks.sync.mock.calls).toEqual([["#8080ff"], ["#102030"]])
  })

  it("cancels scheduled work and event listeners on disposal", async () => {
    dispose = observeAndroidNavigationSurface()
    dispose()
    await resize()
    expect(mocks.sync).not.toHaveBeenCalled()
    expect(document.elementsFromPoint).not.toHaveBeenCalled()
  })

  it.each(["ios", "web"])("does not observe %s surfaces", async (platform) => {
    mocks.platform.mockReturnValue(platform)
    dispose = observeAndroidNavigationSurface()
    await resize()
    expect(mocks.sync).not.toHaveBeenCalled()
    expect(HTMLCanvasElement.prototype.getContext).not.toHaveBeenCalled()
  })
})
