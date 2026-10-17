import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PinchTextScaleOptions } from "@/lib/pinchTextScale"
import PinchTextScale from "./PinchTextScale"

const mocks = vi.hoisted(() => ({
  scale: 1,
  options: undefined as PinchTextScaleOptions | undefined,
  attach: vi.fn(),
  dispose: vi.fn(),
  persist: vi.fn(),
  info: vi.fn(),
  dismiss: vi.fn(),
}))
vi.mock("@/components/appearance-provider", () => ({
  useAppearance: () => ({
    appearance: () => ({ textScale: mocks.scale }),
    setAppearance: mocks.persist,
  }),
}))
vi.mock("@/lib/pinchTextScale", async (original) => ({
  ...(await original<typeof import("@/lib/pinchTextScale")>()),
  attachPinchTextScale: (target: Document, options: PinchTextScaleOptions) => {
    mocks.attach(target)
    mocks.options = options
    return mocks.dispose
  },
}))
vi.mock("@/lib/toast", () => ({
  toast: { info: mocks.info, dismiss: mocks.dismiss },
}))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.scale = 1
  mocks.options = undefined
  vi.spyOn(window, "matchMedia").mockReturnValue({
    matches: true,
  } as MediaQueryList)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  document.documentElement.style.fontSize = ""
})

describe("pinch text-size drawer receipt", () => {
  it("does not attach or publish on an untouched desktop", () => {
    vi.mocked(window.matchMedia).mockReturnValue({
      matches: false,
    } as MediaQueryList)
    render(() => <PinchTextScale />)
    expect(mocks.attach).not.toHaveBeenCalled()
    expect(mocks.info).not.toHaveBeenCalled()
  })

  it("previews the font immediately without a floating readout or repeated announcements", () => {
    const view = render(() => <PinchTextScale />)
    mocks.options!.onPreview(1.2)
    mocks.options!.onPreview(1.3)
    expect(document.documentElement.style.fontSize).toBe("130%")
    expect(mocks.persist).not.toHaveBeenCalled()
    expect(mocks.info).not.toHaveBeenCalled()
    expect(view.container.children).toHaveLength(0)
  })

  it("persists the settled size and publishes one neutral 3-second transient receipt", () => {
    render(() => <PinchTextScale />)
    mocks.options!.onCommit(1.25)
    expect(mocks.persist).toHaveBeenCalledWith({ textScale: 1.25 })
    expect(mocks.info).toHaveBeenCalledWith("Text size", {
      id: "text-size",
      description: "125%",
      duration: 3000,
      retention: "transient",
    })
  })

  it("reuses the receipt ID and reads the current appearance for each gesture", () => {
    render(() => <PinchTextScale />)
    mocks.options!.onCommit(1.2)
    mocks.scale = 1.2
    expect(mocks.options!.getScale()).toBe(1.2)
    mocks.options!.onCommit(1.3)
    expect(mocks.info.mock.calls.map((call) => call[1].id)).toEqual([
      "text-size",
      "text-size",
    ])
  })

  it("disposes the gesture and removes its receipt when unmounted", () => {
    const view = render(() => <PinchTextScale />)
    mocks.options!.onCommit(1.2)
    view.unmount()
    expect(mocks.dispose).toHaveBeenCalledOnce()
    expect(mocks.dismiss).toHaveBeenCalledWith("text-size")
  })
})
