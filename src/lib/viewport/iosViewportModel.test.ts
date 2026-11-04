import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest"

import { MOBILE_KEYBOARD_DISMISSED_EVENT } from "@/lib/iosKeyboardState"
import { installIOSViewportModel } from "./iosViewportModel"

class FakeVisualViewport extends EventTarget {
  height = 800
  offsetTop = 0
}

let viewport: FakeVisualViewport
let frames: FrameRequestCallback[] = []
let cleanup: (() => void) | undefined
let setProperty: MockInstance<CSSStyleDeclaration["setProperty"]>

const runFrame = () => {
  const queued = frames
  frames = []
  for (const callback of queued) callback(performance.now())
}

const writesOf = (name: string) =>
  setProperty.mock.calls.filter(([property]) => property === name)

beforeEach(() => {
  viewport = new FakeVisualViewport()
  Object.defineProperty(window, "visualViewport", {
    configurable: true,
    value: viewport,
  })
  frames = []
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    frames.push(callback)
    return frames.length
  })
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {})
  window.__dittoViewportCommits = 0
  setProperty = vi.spyOn(document.documentElement.style, "setProperty")
})

afterEach(() => {
  cleanup?.()
  cleanup = undefined
  document.body.innerHTML = ""
  document.body.className = ""
  vi.restoreAllMocks()
})

const openKeyboard = () => {
  const field = document.createElement("textarea")
  document.body.appendChild(field)
  field.focus()
  return field
}

describe("installIOSViewportModel (Safari)", () => {
  it("writes the first snapshot at install, height and offset together", () => {
    cleanup = installIOSViewportModel("ios-safari")
    expect(writesOf("--ios-visual-viewport-height")).toEqual([
      ["--ios-visual-viewport-height", "800px"],
    ])
    expect(writesOf("--ios-visual-viewport-offset-top")).toEqual([
      ["--ios-visual-viewport-offset-top", "0px"],
    ])
    expect(window.__dittoViewportCommits).toBe(1)
  })

  it("coalesces a burst of viewport events into one commit per frame", () => {
    cleanup = installIOSViewportModel("ios-safari")
    setProperty.mockClear()
    openKeyboard()
    viewport.height = 600
    viewport.dispatchEvent(new Event("resize"))
    viewport.offsetTop = 40
    viewport.dispatchEvent(new Event("scroll"))
    viewport.height = 460
    viewport.dispatchEvent(new Event("resize"))
    // Nothing is written on the events themselves.
    expect(setProperty).not.toHaveBeenCalled()
    expect(frames).toHaveLength(1)
    runFrame()
    expect(writesOf("--ios-visual-viewport-height")).toEqual([
      ["--ios-visual-viewport-height", "460px"],
    ])
    expect(writesOf("--ios-visual-viewport-offset-top")).toEqual([
      ["--ios-visual-viewport-offset-top", "40px"],
    ])
    expect(writesOf("--ios-keyboard-height")).toEqual([
      ["--ios-keyboard-height", "340px"],
    ])
    expect(document.body.classList.contains("ios-keyboard-open")).toBe(true)
    expect(document.body.classList.contains("kb-open")).toBe(true)
    expect(window.__dittoViewportCommits).toBe(2)
  })

  it("writes height and offset together even when only the offset moved", () => {
    cleanup = installIOSViewportModel("ios-safari")
    setProperty.mockClear()
    viewport.offsetTop = 12
    viewport.dispatchEvent(new Event("scroll"))
    runFrame()
    expect(writesOf("--ios-visual-viewport-offset-top")).toHaveLength(1)
    expect(writesOf("--ios-visual-viewport-height")).toHaveLength(1)
    expect(writesOf("--ios-keyboard-height")).toHaveLength(0)
  })

  it("skips a frame whose snapshot did not change", () => {
    cleanup = installIOSViewportModel("ios-safari")
    setProperty.mockClear()
    viewport.dispatchEvent(new Event("resize"))
    runFrame()
    expect(setProperty).not.toHaveBeenCalled()
    expect(window.__dittoViewportCommits).toBe(1)
  })

  it("closes the keyboard state after a dismissal even before the viewport recovers", () => {
    cleanup = installIOSViewportModel("ios-safari")
    openKeyboard()
    viewport.height = 460
    viewport.dispatchEvent(new Event("resize"))
    runFrame()
    expect(document.body.classList.contains("ios-keyboard-open")).toBe(true)
    window.dispatchEvent(new Event(MOBILE_KEYBOARD_DISMISSED_EVENT))
    runFrame()
    expect(document.body.classList.contains("ios-keyboard-open")).toBe(false)
    expect(writesOf("--ios-keyboard-height").at(-1)).toEqual([
      "--ios-keyboard-height",
      "0px",
    ])
  })

  it("removes its variables and classes on cleanup", () => {
    const remove = installIOSViewportModel("ios-safari")
    openKeyboard()
    viewport.height = 460
    viewport.dispatchEvent(new Event("resize"))
    runFrame()
    remove()
    const style = document.documentElement.style
    expect(style.getPropertyValue("--ios-visual-viewport-height")).toBe("")
    expect(style.getPropertyValue("--ios-visual-viewport-offset-top")).toBe("")
    expect(style.getPropertyValue("--ios-keyboard-height")).toBe("")
    expect(document.body.classList.contains("ios-keyboard-open")).toBe(false)
  })
})

describe("installIOSViewportModel (native app)", () => {
  it("commits on the event itself, as the App.tsx handler did", () => {
    cleanup = installIOSViewportModel("ios-native")
    setProperty.mockClear()
    viewport.height = 700
    viewport.dispatchEvent(new Event("resize"))
    expect(writesOf("--ios-visual-viewport-height")).toEqual([
      ["--ios-visual-viewport-height", "700px"],
    ])
  })

  it("writes nothing while the native animator owns the keyboard motion", () => {
    cleanup = installIOSViewportModel("ios-native")
    setProperty.mockClear()
    document.body.classList.add("native-keyboard-motion")
    openKeyboard()
    viewport.height = 460
    viewport.dispatchEvent(new Event("resize"))
    runFrame()
    expect(setProperty).not.toHaveBeenCalled()
  })
})
