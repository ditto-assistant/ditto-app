/// <reference lib="dom" />
import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import NativeEdgeGestures from "./NativeEdgeGestures"

const mocks = vi.hoisted(() => ({
  drawerOpen: false,
  isNative: true,
  mainSurface: "chat",
  returnFromFiles: vi.fn(),
  requestFiles: vi.fn(),
  setMobileDrawerOpen: vi.fn((open: boolean) => {
    mocks.drawerOpen = open
  }),
  track: vi.fn(),
  triggerHaptic: vi.fn(),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => mocks.mainSurface,
  requestFiles: mocks.requestFiles,
  returnFromFiles: mocks.returnFromFiles,
}))

vi.mock("@/hooks/useSettingsSidebar", () => ({
  useSettingsSidebar: () => ({
    mobileDrawerOpen: () => mocks.drawerOpen,
    setMobileDrawerOpen: mocks.setMobileDrawerOpen,
  }),
}))

vi.mock("@/lib/analytics", () => ({
  track: mocks.track,
}))

vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: "light" },
  triggerHaptic: mocks.triggerHaptic,
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.isNative,
}))

function dispatchTouch(
  type: "touchstart" | "touchmove" | "touchend" | "touchcancel",
  point?: { x: number; y: number },
  target: HTMLElement = document.body
) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  const touches = point ? [{ clientX: point.x, clientY: point.y }] : []
  Object.defineProperty(event, "touches", {
    configurable: true,
    value: touches,
  })
  Object.defineProperty(event, "changedTouches", {
    configurable: true,
    value: touches,
  })
  target.dispatchEvent(event)
}

function appendThreadDrawerPanel(right = 330) {
  const drawer = document.createElement("div")
  drawer.setAttribute("data-modal-root", "true")
  drawer.setAttribute("data-thread-drawer-panel", "true")
  drawer.setAttribute("role", "dialog")
  drawer.setAttribute("aria-modal", "true")
  Object.defineProperty(drawer, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      bottom: 844,
      height: 844,
      left: 0,
      right,
      toJSON: () => {},
      top: 0,
      width: right,
      x: 0,
      y: 0,
    }),
  })
  document.body.appendChild(drawer)
  return drawer
}

describe("NativeEdgeGestures", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.drawerOpen = false
    mocks.isNative = true
    mocks.mainSurface = "chat"
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    })
  })

  afterEach(() => {
    cleanup()
    document.body.innerHTML = ""
  })

  it("opens the menu from a left-edge swipe on settings", () => {
    mocks.mainSurface = "settings"
    render(() => <NativeEdgeGestures />)

    dispatchTouch("touchstart", { x: 8, y: 160 })
    dispatchTouch("touchmove", { x: 72, y: 168 })

    expect(mocks.setMobileDrawerOpen).toHaveBeenCalledWith(true)
    expect(mocks.requestFiles).not.toHaveBeenCalled()
  })

  it("opens files from a right-edge swipe on native mobile chat", () => {
    render(() => <NativeEdgeGestures />)

    dispatchTouch("touchstart", { x: 382, y: 160 })
    dispatchTouch("touchmove", { x: 314, y: 166 })

    expect(mocks.requestFiles).toHaveBeenCalledTimes(1)
    expect(mocks.setMobileDrawerOpen).not.toHaveBeenCalled()
  })

  it("returns from files from a left-edge swipe", () => {
    mocks.mainSurface = "files"
    render(() => <NativeEdgeGestures />)

    dispatchTouch("touchstart", { x: 8, y: 160 })
    dispatchTouch("touchmove", { x: 72, y: 168 })

    expect(mocks.returnFromFiles).toHaveBeenCalledTimes(1)
    expect(mocks.setMobileDrawerOpen).not.toHaveBeenCalled()
    expect(mocks.requestFiles).not.toHaveBeenCalled()
  })

  it("closes the open menu from a right-edge leftward swipe", () => {
    mocks.drawerOpen = true
    appendThreadDrawerPanel(330)
    render(() => <NativeEdgeGestures />)

    dispatchTouch("touchstart", { x: 382, y: 160 })
    dispatchTouch("touchmove", { x: 314, y: 168 })

    expect(mocks.setMobileDrawerOpen).toHaveBeenCalledWith(false)
    expect(mocks.requestFiles).not.toHaveBeenCalled()
    expect(mocks.returnFromFiles).not.toHaveBeenCalled()
  })

  it("does not close the menu when a leftward swipe starts away from the right edge", () => {
    mocks.drawerOpen = true
    appendThreadDrawerPanel(330)
    render(() => <NativeEdgeGestures />)

    dispatchTouch("touchstart", { x: 360, y: 160 })
    dispatchTouch("touchmove", { x: 292, y: 168 })

    expect(mocks.setMobileDrawerOpen).not.toHaveBeenCalled()
  })

  it("does not close the menu when a leftward swipe starts inside the drawer", () => {
    mocks.drawerOpen = true
    appendThreadDrawerPanel(330)
    render(() => <NativeEdgeGestures />)

    dispatchTouch("touchstart", { x: 220, y: 160 })
    dispatchTouch("touchmove", { x: 150, y: 168 })

    expect(mocks.setMobileDrawerOpen).not.toHaveBeenCalled()
  })

  it.each(["settings", "ai", "connections"])(
    "does not open files from %s",
    (surface) => {
      mocks.mainSurface = surface
      render(() => <NativeEdgeGestures />)

      dispatchTouch("touchstart", { x: 382, y: 160 })
      dispatchTouch("touchmove", { x: 314, y: 166 })

      expect(mocks.requestFiles).not.toHaveBeenCalled()
    }
  )

  it("ignores mostly vertical movement from an edge", () => {
    render(() => <NativeEdgeGestures />)

    dispatchTouch("touchstart", { x: 8, y: 160 })
    dispatchTouch("touchmove", { x: 24, y: 230 })

    expect(mocks.setMobileDrawerOpen).not.toHaveBeenCalled()
    expect(mocks.requestFiles).not.toHaveBeenCalled()
  })

  it("does not install gestures outside native mobile", () => {
    mocks.isNative = false
    render(() => <NativeEdgeGestures />)

    dispatchTouch("touchstart", { x: 8, y: 160 })
    dispatchTouch("touchmove", { x: 72, y: 168 })

    expect(mocks.setMobileDrawerOpen).not.toHaveBeenCalled()
    expect(mocks.requestFiles).not.toHaveBeenCalled()
  })
})
