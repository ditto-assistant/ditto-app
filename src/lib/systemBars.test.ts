import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => true),
  getPlatform: vi.fn(() => "android"),
  setStyle: vi.fn(() => Promise.resolve()),
  setTheme: vi.fn(() => Promise.resolve()),
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: mocks.isNativePlatform,
    getPlatform: mocks.getPlatform,
  },
  SystemBars: { setStyle: mocks.setStyle },
  SystemBarsStyle: { Dark: "DARK", Light: "LIGHT" },
  registerPlugin: () => ({ setTheme: mocks.setTheme }),
}))

import { syncNativeSystemBars } from "./systemBars"

describe("syncNativeSystemBars", () => {
  beforeEach(() => {
    mocks.isNativePlatform.mockReset().mockReturnValue(true)
    mocks.getPlatform.mockReset().mockReturnValue("android")
    mocks.setStyle.mockReset().mockResolvedValue(undefined)
    mocks.setTheme.mockReset().mockResolvedValue(undefined)
  })

  it("matches Android system chrome to a dark Ditto theme", async () => {
    await syncNativeSystemBars("dark", "#161618")

    expect(mocks.setStyle).toHaveBeenCalledWith({ style: "DARK" })
    expect(mocks.setTheme).toHaveBeenCalledWith({
      backgroundColor: "#161618",
      darkIcons: false,
    })
  })

  it("uses dark system icons on a light Ditto theme", async () => {
    await syncNativeSystemBars("light", "#f7f7f8")

    expect(mocks.setStyle).toHaveBeenCalledWith({ style: "LIGHT" })
    expect(mocks.setTheme).toHaveBeenCalledWith({
      backgroundColor: "#f7f7f8",
      darkIcons: true,
    })
  })

  it("uses light icons for a dark custom background", async () => {
    await syncNativeSystemBars("light", "#102030")

    expect(mocks.setStyle).toHaveBeenCalledWith({ style: "DARK" })
    expect(mocks.setTheme).toHaveBeenCalledWith({
      backgroundColor: "#102030",
      darkIcons: false,
    })
  })

  it("uses dark icons for a light custom background", async () => {
    await syncNativeSystemBars("light", "#f0e6d2")

    expect(mocks.setStyle).toHaveBeenCalledWith({ style: "LIGHT" })
    expect(mocks.setTheme).toHaveBeenCalledWith({
      backgroundColor: "#f0e6d2",
      darkIcons: true,
    })
  })

  it("does nothing in the web app", async () => {
    mocks.isNativePlatform.mockReturnValue(false)

    await syncNativeSystemBars("dark", "#161618")

    expect(mocks.setStyle).not.toHaveBeenCalled()
    expect(mocks.setTheme).not.toHaveBeenCalled()
  })

  it("uses the bundled style API without calling the Android bridge on iOS", async () => {
    mocks.getPlatform.mockReturnValue("ios")

    await syncNativeSystemBars("dark", "#161618")

    expect(mocks.setStyle).toHaveBeenCalledWith({ style: "DARK" })
    expect(mocks.setTheme).not.toHaveBeenCalled()
  })
})
