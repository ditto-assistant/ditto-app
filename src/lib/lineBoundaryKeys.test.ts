/// <reference lib="dom" />
import { describe, expect, it, vi } from "vitest"

const mockPlatformInfo = {
  isMac: true,
  isIOS: false,
}

vi.mock("@/lib/platform", () => ({
  getPlatformInfo: () => mockPlatformInfo,
}))

import {
  handleLineBoundaryKeyDown,
  resolveLineBoundarySelection,
  shouldInterceptLineBoundaryKeys,
} from "./lineBoundaryKeys"

const resolve = (
  key: string,
  value: string,
  selectionStart: number,
  selectionEnd = selectionStart,
  modifiers: {
    shiftKey?: boolean
    metaKey?: boolean
    ctrlKey?: boolean
    altKey?: boolean
    selectionDirection?: "forward" | "backward" | "none"
  } = {}
) =>
  resolveLineBoundarySelection({
    key,
    value,
    selectionStart,
    selectionEnd,
    ...modifiers,
  })

describe("resolveLineBoundarySelection", () => {
  it("ignores keys and modifiers it does not own", () => {
    expect(resolve("ArrowLeft", "abc", 1)).toBeNull()
    expect(resolve("Home", "abc", 1, 1, { altKey: true })).toBeNull()
    expect(resolve("End", "abc", 1, 1, { altKey: true })).toBeNull()
  })

  it("moves the caret to the start of the current line", () => {
    expect(resolve("Home", "first\nsecond line", 10)).toEqual({
      start: 6,
      end: 6,
      direction: "none",
    })
  })

  it("moves the caret to the end of the current line", () => {
    expect(resolve("End", "first\nsecond line", 7)).toEqual({
      start: 17,
      end: 17,
      direction: "none",
    })
  })

  it("stays put when the caret already sits on the boundary", () => {
    expect(resolve("Home", "first\nsecond", 6)).toEqual({
      start: 6,
      end: 6,
      direction: "none",
    })
    expect(resolve("End", "first\nsecond", 5)).toEqual({
      start: 5,
      end: 5,
      direction: "none",
    })
  })

  it("treats an empty line as its own boundary", () => {
    expect(resolve("Home", "a\n\nb", 2)).toEqual({
      start: 2,
      end: 2,
      direction: "none",
    })
    expect(resolve("End", "a\n\nb", 2)).toEqual({
      start: 2,
      end: 2,
      direction: "none",
    })
  })

  it("collapses an existing selection onto the requested side", () => {
    expect(resolve("Home", "first\nsecond line", 8, 12)).toEqual({
      start: 6,
      end: 6,
      direction: "none",
    })
    expect(resolve("End", "first line\nsecond", 2, 4)).toEqual({
      start: 10,
      end: 10,
      direction: "none",
    })
  })

  it("jumps to the whole value with Cmd or Ctrl", () => {
    const value = "first\nsecond\nthird"
    expect(resolve("Home", value, 9, 9, { metaKey: true })).toEqual({
      start: 0,
      end: 0,
      direction: "none",
    })
    expect(resolve("End", value, 9, 9, { ctrlKey: true })).toEqual({
      start: value.length,
      end: value.length,
      direction: "none",
    })
  })

  it("extends the selection backward with Shift+Home", () => {
    expect(
      resolve("Home", "first\nsecond line", 10, 10, { shiftKey: true })
    ).toEqual({ start: 6, end: 10, direction: "backward" })
  })

  it("extends the selection forward with Shift+End", () => {
    expect(
      resolve("End", "first\nsecond line", 8, 8, { shiftKey: true })
    ).toEqual({ start: 8, end: 17, direction: "forward" })
  })

  it("extends an existing selection from its moving edge", () => {
    const value = "first line\nsecond line"
    // Anchor 14, focus 18 (forward): Shift+Home pulls the focus back past the
    // anchor to the line start, flipping the direction.
    expect(
      resolve("Home", value, 14, 18, {
        shiftKey: true,
        selectionDirection: "forward",
      })
    ).toEqual({ start: 11, end: 14, direction: "backward" })
    // Anchor 18, focus 14 (backward): Shift+End pushes the focus to the line
    // end while the anchor stays.
    expect(
      resolve("End", value, 14, 18, {
        shiftKey: true,
        selectionDirection: "backward",
      })
    ).toEqual({ start: 18, end: 22, direction: "forward" })
  })

  it("collapses a Shift extension that lands on the anchor", () => {
    expect(
      resolve("Home", "first\nsecond", 6, 9, {
        shiftKey: true,
        selectionDirection: "forward",
      })
    ).toEqual({ start: 6, end: 6, direction: "none" })
  })

  it("clamps selection offsets past the end of the value", () => {
    expect(resolve("End", "abc", 99)).toEqual({
      start: 3,
      end: 3,
      direction: "none",
    })
  })
})

describe("shouldInterceptLineBoundaryKeys", () => {
  it("intercepts on Apple platforms only", () => {
    mockPlatformInfo.isMac = true
    mockPlatformInfo.isIOS = false
    expect(shouldInterceptLineBoundaryKeys()).toBe(true)

    mockPlatformInfo.isMac = false
    mockPlatformInfo.isIOS = true
    expect(shouldInterceptLineBoundaryKeys()).toBe(true)

    mockPlatformInfo.isIOS = false
    expect(shouldInterceptLineBoundaryKeys()).toBe(false)

    mockPlatformInfo.isMac = true
  })
})

describe("handleLineBoundaryKeyDown", () => {
  const setup = (
    value: string,
    selectionStart: number,
    selectionEnd = selectionStart
  ) => {
    const textarea = document.createElement("textarea")
    textarea.value = value
    document.body.append(textarea)
    textarea.setSelectionRange(selectionStart, selectionEnd)
    return textarea
  }

  const press = (
    field: HTMLTextAreaElement,
    key: string,
    init: KeyboardEventInit = {}
  ) => {
    const event = new KeyboardEvent("keydown", {
      key,
      cancelable: true,
      ...init,
    })
    Object.defineProperty(event, "currentTarget", {
      value: field,
      configurable: true,
    })
    const handled = handleLineBoundaryKeyDown(event)
    return { handled, defaultPrevented: event.defaultPrevented }
  }

  it("moves the caret and swallows the native scroll", () => {
    mockPlatformInfo.isMac = true
    const textarea = setup("first\nsecond line", 10)

    expect(press(textarea, "Home")).toEqual({
      handled: true,
      defaultPrevented: true,
    })
    expect(textarea.selectionStart).toBe(6)
    expect(textarea.selectionEnd).toBe(6)

    expect(press(textarea, "End")).toEqual({
      handled: true,
      defaultPrevented: true,
    })
    expect(textarea.selectionStart).toBe(17)
  })

  it("still swallows the scroll when the caret cannot move", () => {
    mockPlatformInfo.isMac = true
    const textarea = setup("only line", 0)

    expect(press(textarea, "Home")).toEqual({
      handled: true,
      defaultPrevented: true,
    })
    expect(textarea.selectionStart).toBe(0)
  })

  it("extends the selection with Shift", () => {
    mockPlatformInfo.isMac = true
    const textarea = setup("first\nsecond line", 8)

    press(textarea, "End", { shiftKey: true })

    expect(textarea.selectionStart).toBe(8)
    expect(textarea.selectionEnd).toBe(17)
    expect(textarea.selectionDirection).toBe("forward")
  })

  it("leaves other platforms to the browser", () => {
    mockPlatformInfo.isMac = false
    mockPlatformInfo.isIOS = false
    const textarea = setup("first\nsecond line", 10)

    expect(press(textarea, "Home")).toEqual({
      handled: false,
      defaultPrevented: false,
    })
    expect(textarea.selectionStart).toBe(10)

    mockPlatformInfo.isMac = true
  })

  it("ignores non-text targets and other keys", () => {
    mockPlatformInfo.isMac = true
    const textarea = setup("first\nsecond line", 10)

    expect(press(textarea, "ArrowLeft").handled).toBe(false)

    const div = document.createElement("div")
    const event = new KeyboardEvent("keydown", {
      key: "Home",
      cancelable: true,
    })
    Object.defineProperty(event, "currentTarget", {
      value: div,
      configurable: true,
    })
    expect(handleLineBoundaryKeyDown(event)).toBe(false)
    expect(event.defaultPrevented).toBe(false)
  })
})
