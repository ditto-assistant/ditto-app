import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const track = vi.fn()
vi.mock("@/lib/analytics", () => ({
  track: (...args: unknown[]) => track(...args),
}))

import {
  notePixelCompanionShown,
  PIXEL_COMPANION_STORAGE_KEY,
  pixelCompanionEnabled,
  pixelCompanionOnScreen,
  resetPixelCompanionPreferenceForTests,
  setPixelCompanionEnabled,
} from "./pixelCompanionPreference"

describe("pixelCompanionPreference", () => {
  beforeEach(() => {
    localStorage.clear()
    track.mockClear()
    resetPixelCompanionPreferenceForTests()
    flush()
  })

  afterEach(() => {
    localStorage.clear()
  })

  it("shows Pixel by default", () => {
    expect(pixelCompanionEnabled()).toBe(true)
  })

  it("saves a dismissal on this device and records it as an analytics event", () => {
    window.innerWidth = 390
    setPixelCompanionEnabled(false, "composer")
    flush()

    expect(pixelCompanionEnabled()).toBe(false)
    expect(localStorage.getItem(PIXEL_COMPANION_STORAGE_KEY)).toBe("hidden")
    expect(track).toHaveBeenCalledExactlyOnceWith("pixel", {
      action: "dismiss",
      source: "composer",
      platform: "mobile",
    })
  })

  it("restores from settings, clears storage and records the restore", () => {
    window.innerWidth = 1280
    setPixelCompanionEnabled(false, "composer")
    flush()
    track.mockClear()

    setPixelCompanionEnabled(true, "settings")
    flush()

    expect(pixelCompanionEnabled()).toBe(true)
    expect(localStorage.getItem(PIXEL_COMPANION_STORAGE_KEY)).toBeNull()
    expect(track).toHaveBeenCalledExactlyOnceWith("pixel", {
      action: "restore",
      source: "settings",
      platform: "desktop",
    })
  })

  it("reads a saved dismissal on load", () => {
    localStorage.setItem(PIXEL_COMPANION_STORAGE_KEY, "hidden")
    resetPixelCompanionPreferenceForTests()
    flush()
    expect(pixelCompanionEnabled()).toBe(false)
  })

  it("follows a change made in another tab without recording it again", () => {
    localStorage.setItem(PIXEL_COMPANION_STORAGE_KEY, "hidden")
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: PIXEL_COMPANION_STORAGE_KEY,
        newValue: "hidden",
      })
    )
    flush()
    expect(pixelCompanionEnabled()).toBe(false)
    expect(track).not.toHaveBeenCalled()
  })

  it("records Pixel being shown once per page load", () => {
    window.innerWidth = 1280
    notePixelCompanionShown()
    notePixelCompanionShown()
    expect(track).toHaveBeenCalledExactlyOnceWith("pixel", {
      action: "shown",
      platform: "desktop",
    })
  })

  it("does not count Pixel as seen while hidden, faded or under an inert ancestor", () => {
    const stage = document.createElement("div")
    const pixel = document.createElement("div")
    stage.append(pixel)
    document.body.append(stage)
    pixel.getClientRects = () =>
      [new DOMRect(0, 0, 84, 117)] as unknown as DOMRectList
    expect(pixelCompanionOnScreen(pixel)).toBe(true)

    stage.setAttribute("aria-hidden", "true")
    expect(pixelCompanionOnScreen(pixel)).toBe(false)
    stage.removeAttribute("aria-hidden")
    stage.setAttribute("inert", "")
    expect(pixelCompanionOnScreen(pixel)).toBe(false)
    stage.removeAttribute("inert")

    // Tucked away by the composer: still laid out, but faded or hidden.
    stage.style.opacity = "0"
    expect(pixelCompanionOnScreen(pixel)).toBe(false)
    stage.style.opacity = ""
    stage.style.visibility = "hidden"
    expect(pixelCompanionOnScreen(pixel)).toBe(false)
    stage.style.visibility = ""
    expect(pixelCompanionOnScreen(pixel)).toBe(true)

    pixel.getClientRects = () => [] as unknown as DOMRectList
    expect(pixelCompanionOnScreen(pixel)).toBe(false)
    stage.remove()
  })
})
