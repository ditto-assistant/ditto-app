import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const studio = vi.hoisted(() => ({
  openStudio: vi.fn(
    async (_onGraphics?: (usable: boolean) => void): Promise<boolean> => true
  ),
}))
vi.mock("./studio", () => studio)

/** Loads the 3D Pixel, and returns what the studio reports back to. */
async function openPixel() {
  const pixel = await import("./pixelState")
  pixel.wantPixel3D()
  await vi.advanceTimersByTimeAsync(1100)
  await vi.waitFor(() => {
    flush()
    expect(pixel.pixelStudio()).toBeDefined()
  })
  return { pixel, onGraphics: studio.openStudio.mock.calls.at(-1)?.[0] }
}

describe("a graphics card that is taken away", () => {
  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
    vi.stubGlobal("WebGL2RenderingContext", function WebGL2() {})
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      getExtension: () => null,
      getParameter: () => "Adreno (TM) 740",
      RENDERER: 1,
    } as unknown as RenderingContext)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("shows the flat Pixel until it comes back", async () => {
    const { pixel, onGraphics } = await openPixel()
    expect(pixel.pixelIsFlat()).toBe(false)

    onGraphics?.(false)
    vi.advanceTimersByTime(600)
    flush()
    expect(pixel.pixelIsFlat()).toBe(true)
    expect(pixel.pixelStudio()).toBeUndefined()

    onGraphics?.(true)
    flush()
    expect(pixel.pixelIsFlat()).toBe(false)
    expect(pixel.pixelStudio()).toBeDefined()
  })

  it("keeps the 3D Pixel through a short loss", async () => {
    const { pixel, onGraphics } = await openPixel()
    onGraphics?.(false)
    vi.advanceTimersByTime(300)
    onGraphics?.(true)
    vi.advanceTimersByTime(5000)
    flush()
    expect(pixel.pixelIsFlat()).toBe(false)
  })
})
