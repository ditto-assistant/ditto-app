import { afterEach, describe, expect, it, vi } from "vitest"
import { waitFor } from "@solidjs/testing-library"
import { getTopDrawerPortalRoot, observeTopDrawerGeometry } from "./topDrawer"

describe("observeTopDrawerGeometry", () => {
  afterEach(() => {
    document.body.innerHTML = ""
    vi.unstubAllGlobals()
  })

  it("ignores feed edits while closed and remeasures when a portal opens", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    const app = document.createElement("div")
    app.id = "root"
    const header = document.createElement("div")
    header.className = "shell-header"
    app.append(header)
    document.body.append(app)
    const measure = vi.spyOn(header, "getBoundingClientRect")
    const stop = observeTopDrawerGeometry()
    try {
      measure.mockClear()
      app.append(document.createElement("article"))
      await new Promise((resolve) => requestAnimationFrame(resolve))
      await new Promise((resolve) => requestAnimationFrame(resolve))
      expect(measure).not.toHaveBeenCalled()
      const dialog = document.createElement("div")
      dialog.setAttribute("role", "dialog")
      dialog.setAttribute("inert", "")
      dialog.setAttribute("aria-hidden", "true")
      getTopDrawerPortalRoot().append(dialog)
      app.append(document.createElement("article"))
      await new Promise((resolve) => requestAnimationFrame(resolve))
      await new Promise((resolve) => requestAnimationFrame(resolve))
      expect(measure).not.toHaveBeenCalled()
      dialog.removeAttribute("inert")
      dialog.removeAttribute("aria-hidden")
      await new Promise((resolve) => requestAnimationFrame(resolve))
      await new Promise((resolve) => requestAnimationFrame(resolve))
      expect(measure).toHaveBeenCalled()
    } finally {
      stop()
    }
  })

  it("marks the page while a peek or a visible dialog is open", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    const open = () => "topDrawerOpen" in document.documentElement.dataset
    const stop = observeTopDrawerGeometry()
    try {
      expect(open()).toBe(false)
      const dialog = document.createElement("div")
      dialog.className = "top-drawer-dialog"
      getTopDrawerPortalRoot().append(dialog)
      await Promise.resolve()
      expect(open()).toBe(true)
      dialog.className = ""
      await Promise.resolve()
      expect(open()).toBe(false)
      dialog.className = "top-drawer-dialog"
      await Promise.resolve()
      expect(open()).toBe(true)
      dialog.hidden = true
      await Promise.resolve()
      expect(open()).toBe(false)
      dialog.className = "top-drawer-peek"
      dialog.hidden = false
      await Promise.resolve()
      expect(open()).toBe(true)
    } finally {
      stop()
    }
    expect(open()).toBe(false)
  })

  it.each([
    ["desktop", "0px", "window"],
    ["mobile", "55px", "header"],
  ])("starts %s drawers at %s", (device, top, edge) => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    const header = document.createElement("header")
    header.className = "shell-header"
    header.dataset.device = device
    header.getBoundingClientRect = () =>
      ({ left: 0, top: 0, bottom: 56, width: 800, height: 56 }) as DOMRect
    document.body.append(header)
    const stop = observeTopDrawerGeometry()
    try {
      const root = getTopDrawerPortalRoot()
      expect(root.style.getPropertyValue("--drawer-top")).toBe(top)
      expect(root.dataset.edge).toBe(edge)
    } finally {
      stop()
    }
  })

  it("clamps --drawer-available-height above a bottom-docked composer", async () => {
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
      // A form that blocks the page may cover the composer: 420 - 16 - 59.
      expect(root.style.getPropertyValue("--drawer-form-height")).toBe("345px")
      expect(root.dataset.short).toBe("true")

      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        value: 800,
      })
      window.dispatchEvent(new Event("resize"))
      await waitFor(() => expect(root.dataset.short).toBe("false"))
    } finally {
      stop()
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        value: originalInnerHeight,
      })
    }
  })

  it("clamps below 120px and accounts for visualViewport.offsetTop when composer is tight", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    const originalVisualViewport = window.visualViewport
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: Object.assign(new EventTarget(), { height: 240, offsetTop: 80 }),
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
        top: 140,
        right: 374,
        bottom: 310,
        width: 358,
        height: 170,
      }) as DOMRect

    document.body.append(header, composer)
    const stop = observeTopDrawerGeometry()
    try {
      const root = getTopDrawerPortalRoot()
      // Header bottom 60 -> drawer top 59; composer top 140 less 12px -> 128; 128 - 59 = 69px.
      expect(root.style.getPropertyValue("--drawer-available-height")).toBe(
        "69px"
      )
    } finally {
      stop()
      Object.defineProperty(window, "visualViewport", {
        configurable: true,
        value: originalVisualViewport,
      })
    }
  })
})
