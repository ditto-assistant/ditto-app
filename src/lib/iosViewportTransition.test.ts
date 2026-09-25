import { describe, expect, it } from "vitest"
import { iosViewportTransitionDuration } from "./iosViewportTransition"

const opening = {
  height: 468,
  width: 390,
  previousHeight: 844,
  previousWidth: 390,
  elapsedSinceResize: 1000,
  interacting: false,
  reducedMotion: false,
}

describe("native iOS viewport transition", () => {
  it("smooths a discrete keyboard opening or closing", () => {
    expect(iosViewportTransitionDuration(opening)).toBe(180)
    expect(
      iosViewportTransitionDuration({
        ...opening,
        height: 844,
        previousHeight: 468,
      })
    ).toBe(180)
  })

  it("does not interrupt an animation for duplicate focus or viewport events", () => {
    expect(
      iosViewportTransitionDuration({
        ...opening,
        previousHeight: 468,
        elapsedSinceResize: 10,
      })
    ).toBeNull()
  })

  it("follows small and successive viewport changes without lag", () => {
    expect(
      iosViewportTransitionDuration({ ...opening, previousHeight: 500 })
    ).toBe(0)
    expect(
      iosViewportTransitionDuration({ ...opening, elapsedSinceResize: 16 })
    ).toBe(0)
  })

  it("does not animate rotation", () => {
    expect(iosViewportTransitionDuration({ ...opening, width: 844 })).toBe(0)
  })

  it("yields to interactive gestures, including during an existing animation", () => {
    expect(
      iosViewportTransitionDuration({ ...opening, interacting: true })
    ).toBe(0)
    expect(
      iosViewportTransitionDuration({
        ...opening,
        previousHeight: 468,
        interacting: true,
      })
    ).toBe(0)
  })

  it("honors reduced motion", () => {
    expect(
      iosViewportTransitionDuration({ ...opening, reducedMotion: true })
    ).toBe(0)
  })
})
