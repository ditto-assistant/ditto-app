import { afterEach, describe, expect, it, vi } from "vitest"
import { getTopDrawerPortalRoot, observeTopDrawerGeometry } from "./topDrawer"

describe("observeTopDrawerGeometry", () => {
  afterEach(() => {
    document.body.innerHTML = ""
    vi.unstubAllGlobals()
  })

  it("clamps --drawer-available-height above a bottom-docked composer", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    const originalInnerHeight = window.innerHeight
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: 420,
    })

    const header = document.createElement("header")
    header.className = "shell-header"
    header.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 390,
        bottom: 60,
        width: 390,
        height: 60,
      }) as DOMRect

    const composer = document.createElement("div")
    composer.className = "composer-shell-root"
    composer.getBoundingClientRect = () =>
      ({
        left: 16,
        top: 360,
        right: 374,
        bottom: 412,
        width: 358,
        height: 52,
      }) as DOMRect

    document.body.append(header, composer)
    const stop = observeTopDrawerGeometry()
    try {
      const root = getTopDrawerPortalRoot()
      // Header bottom 60 -> drawer top 59; composer top 360 less 12px gap -> 348; 348 - 59 = 289px.
      expect(root.style.getPropertyValue("--drawer-available-height")).toBe(
        "289px"
      )
    } finally {
      stop()
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        value: originalInnerHeight,
      })
    }
  })
})
