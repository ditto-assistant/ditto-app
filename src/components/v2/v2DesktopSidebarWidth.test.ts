import { beforeEach, describe, expect, it } from "vitest"
import {
  clampDesktopSidebarWidth,
  desktopSidebarMaxWidth,
  loadDesktopSidebarWidth,
  persistDesktopSidebarWidth,
  V2_DESKTOP_SIDEBAR_MAX_WIDTH,
  V2_DESKTOP_SIDEBAR_MIN_WIDTH,
  V2_DESKTOP_SIDEBAR_WIDTH_STORAGE_KEY,
} from "@/components/v2/v2DesktopSidebarWidth"

describe("v2 desktop sidebar width", () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it("keeps the drag inside the panel's usable range", () => {
    expect(clampDesktopSidebarWidth(400, 1440)).toBe(400)
    expect(clampDesktopSidebarWidth(40, 1440)).toBe(
      V2_DESKTOP_SIDEBAR_MIN_WIDTH
    )
    expect(clampDesktopSidebarWidth(4000, 4000)).toBe(
      V2_DESKTOP_SIDEBAR_MAX_WIDTH
    )
    expect(clampDesktopSidebarWidth(301.6, 1440)).toBe(302)
    expect(clampDesktopSidebarWidth(Number.NaN, 1440)).toBe(
      V2_DESKTOP_SIDEBAR_MIN_WIDTH
    )
  })

  it("leaves room for the chat stage on narrow desktops", () => {
    expect(desktopSidebarMaxWidth(1440)).toBe(V2_DESKTOP_SIDEBAR_MAX_WIDTH)
    expect(desktopSidebarMaxWidth(1024)).toBe(544)
    expect(clampDesktopSidebarWidth(560, 1024)).toBe(544)
    // Never invert the range, however cramped the viewport gets.
    expect(desktopSidebarMaxWidth(300)).toBe(V2_DESKTOP_SIDEBAR_MIN_WIDTH)
  })

  it("round-trips the preference through localStorage", () => {
    expect(loadDesktopSidebarWidth()).toBeNull()
    persistDesktopSidebarWidth(348.4)
    expect(
      window.localStorage.getItem(V2_DESKTOP_SIDEBAR_WIDTH_STORAGE_KEY)
    ).toBe("348")
    expect(loadDesktopSidebarWidth()).toBe(348)
  })

  it("clears the preference so the responsive default returns", () => {
    persistDesktopSidebarWidth(420)
    persistDesktopSidebarWidth(null)
    expect(loadDesktopSidebarWidth()).toBeNull()
  })

  it("ignores a corrupt stored value", () => {
    window.localStorage.setItem(V2_DESKTOP_SIDEBAR_WIDTH_STORAGE_KEY, "wide")
    expect(loadDesktopSidebarWidth()).toBeNull()
  })
})
