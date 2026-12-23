import { afterEach, describe, expect, it } from "vitest"
import {
  clampFloatingOffset,
  FLOATING_CHAT_OFFSET_KEY,
  keyboardFloatingOffset,
  loadFloatingOffset,
  parseFloatingOffset,
  passedDragThreshold,
  saveFloatingOffset,
} from "./floatingChatPosition"

const viewport = { left: 0, top: 0, right: 1200, bottom: 800 }
// A 540x380 window at its default bottom-right spot.
const base = { left: 644, top: 410, right: 1184, bottom: 790 }

describe("clampFloatingOffset", () => {
  it("keeps an offset that stays on screen", () => {
    expect(clampFloatingOffset({ x: -300, y: -200 }, base, viewport)).toEqual({
      x: -300,
      y: -200,
    })
  })

  it("stops the window at the screen edges with a margin", () => {
    expect(
      clampFloatingOffset({ x: -5000, y: -5000 }, base, viewport, 8)
    ).toEqual({ x: -636, y: -402 })
    expect(
      clampFloatingOffset({ x: 5000, y: 5000 }, base, viewport, 8)
    ).toEqual({ x: 8, y: 2 })
  })

  it("always allows the default spot, even inside the margin", () => {
    const tight = { left: 6, top: 300, right: 394, bottom: 794 }
    const phone = { left: 0, top: 0, right: 400, bottom: 800 }
    expect(clampFloatingOffset({ x: 0, y: 0 }, tight, phone, 8)).toEqual({
      x: 0,
      y: 0,
    })
    // Wider than the screen allows: horizontal moves are refused.
    expect(clampFloatingOffset({ x: 120, y: -40 }, tight, phone, 8)).toEqual({
      x: 0,
      y: -40,
    })
  })
})

describe("keyboardFloatingOffset", () => {
  it("moves by a step per arrow and further with shift", () => {
    expect(keyboardFloatingOffset({ x: 0, y: 0 }, "ArrowLeft", false)).toEqual({
      x: -24,
      y: 0,
    })
    expect(keyboardFloatingOffset({ x: 10, y: 0 }, "ArrowUp", true)).toEqual({
      x: 10,
      y: -96,
    })
  })

  it("resets with Home and ignores other keys", () => {
    expect(keyboardFloatingOffset({ x: 40, y: 9 }, "Home", false)).toEqual({
      x: 0,
      y: 0,
    })
    expect(keyboardFloatingOffset({ x: 40, y: 9 }, "Enter", false)).toBeNull()
  })
})

describe("stored offset", () => {
  afterEach(() => localStorage.clear())

  it("round-trips and clears the default spot", () => {
    saveFloatingOffset({ x: -120, y: -48 })
    expect(loadFloatingOffset()).toEqual({ x: -120, y: -48 })
    saveFloatingOffset({ x: 0, y: 0 })
    expect(localStorage.getItem(FLOATING_CHAT_OFFSET_KEY)).toBeNull()
  })

  it("falls back to the default spot for bad values", () => {
    expect(parseFloatingOffset("not json")).toEqual({ x: 0, y: 0 })
    expect(parseFloatingOffset('{"x":"1","y":2}')).toEqual({ x: 0, y: 0 })
    expect(parseFloatingOffset('{"x":null,"y":2}')).toEqual({ x: 0, y: 0 })
    expect(parseFloatingOffset(null)).toEqual({ x: 0, y: 0 })
  })
})

describe("passedDragThreshold", () => {
  it("treats a small wobble as a click", () => {
    expect(passedDragThreshold(2, 2)).toBe(false)
    expect(passedDragThreshold(4, 0)).toBe(true)
  })
})
