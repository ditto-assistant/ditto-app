import { beforeEach, describe, expect, it, vi } from "vitest"
import { toast } from "@/lib/toast"

const mocks = vi.hoisted(() => ({
  isNative: true,
  open: vi.fn(),
  openNotifications: vi.fn(),
}))

vi.mock("@capacitor/core", () => ({
  registerPlugin: () => ({
    open: mocks.open,
    openNotifications: mocks.openNotifications,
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

describe("openAndroidNotificationSettings", () => {
  beforeEach(() => {
    vi.resetModules()
    mocks.isNative = true
    mocks.open.mockReset().mockResolvedValue({ opened: true })
    mocks.openNotifications.mockReset()
  })

  it("opens the list of notification categories", async () => {
    mocks.openNotifications.mockResolvedValue({ opened: true })
    const { openAndroidNotificationSettings } =
      await import("./nativeAppSettings")
    await openAndroidNotificationSettings()
    expect(mocks.open).not.toHaveBeenCalled()
  })

  it("falls back to the app's settings page", async () => {
    mocks.openNotifications.mockRejectedValue(new Error("not available"))
    const { openAndroidNotificationSettings } =
      await import("./nativeAppSettings")
    await openAndroidNotificationSettings()
    expect(mocks.open).toHaveBeenCalledTimes(1)
  })
})
