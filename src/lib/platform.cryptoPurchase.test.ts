import { describe, expect, it, vi } from "vitest"

const capacitor = vi.hoisted(() => ({
  native: false,
  platform: "web" as "android" | "ios" | "web",
}))
vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => capacitor.native,
    getPlatform: () => capacitor.platform,
  },
}))

const { isCryptoPurchaseSurface } = await import("./platform")

describe("isCryptoPurchaseSurface", () => {
  it("allows the web, the PWA and the desktop app", () => {
    capacitor.native = false
    capacitor.platform = "web"
    expect(isCryptoPurchaseSurface()).toBe(true)
    window.dittoDesktop = {
      platform: "electron",
    } as unknown as NonNullable<Window["dittoDesktop"]>
    expect(isCryptoPurchaseSurface()).toBe(true)
    delete window.dittoDesktop
  })

  it("never allows the native iOS or Android builds", () => {
    capacitor.native = true
    capacitor.platform = "ios"
    expect(isCryptoPurchaseSurface()).toBe(false)
    capacitor.platform = "android"
    expect(isCryptoPurchaseSurface()).toBe(false)
  })
})
