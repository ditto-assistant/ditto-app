import { beforeEach, describe, expect, it, vi } from "vitest"
import { toast } from "sonner-solid"

const mocks = vi.hoisted(() => ({
  isNative: true,
  open: vi.fn(),
}))

vi.mock("@capacitor/core", () => ({
  registerPlugin: () => ({
    open: mocks.open,
  }),
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.isNative,
}))

describe("openNativeAppSettings", () => {
  beforeEach(() => {
    vi.resetModules()
    mocks.isNative = true
    mocks.open.mockReset()
  })

  it("does nothing outside native platforms", async () => {
    mocks.isNative = false
    const { openNativeAppSettings } = await import("./nativeAppSettings")

    await expect(openNativeAppSettings()).resolves.toBe(false)
    expect(mocks.open).not.toHaveBeenCalled()
  })

  it("opens native app settings", async () => {
    mocks.open.mockResolvedValue({ opened: true })
    const { openNativeAppSettings } = await import("./nativeAppSettings")

    await expect(openNativeAppSettings()).resolves.toBe(true)
    expect(mocks.open).toHaveBeenCalledTimes(1)
  })

  it("returns false if native settings cannot be opened", async () => {
    mocks.open.mockRejectedValue(new Error("not available"))
    const { openNativeAppSettings } = await import("./nativeAppSettings")

    await expect(openNativeAppSettings()).resolves.toBe(false)
    expect(toast.error).toHaveBeenCalledWith("Unable to open Settings", {
      description:
        "Open Settings → Apps → Ditto to update notification, camera, or microphone access.",
    })
  })
})
