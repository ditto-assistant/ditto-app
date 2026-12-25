import { describe, expect, it } from "vitest"
import { COMPANION_HEAD_SHAPES } from "@/components/chat/pixelEngine"
import {
  PIXEL_AUTO_SHAPES,
  PIXEL_SHAPES,
} from "@/components/shell/pixelAvatarCustomization"
import { extrasFor, reachOf } from "./heads"

const added = PIXEL_SHAPES.slice(PIXEL_AUTO_SHAPES.length)
const pathOf = (shape: (typeof PIXEL_SHAPES)[number]) =>
  COMPANION_HEAD_SHAPES[shape].outer

describe("Pixel heads", () => {
  it("gives every shape an outline of its own", () => {
    // Bodies and extras are looked up by outline.
    expect(new Set(PIXEL_SHAPES.map(pathOf)).size).toBe(PIXEL_SHAPES.length)
  })

  it("gives every added shape something in 3D and when flat", () => {
    for (const shape of added) {
      expect(extrasFor(pathOf(shape)).length, shape).toBeGreaterThan(0)
      expect(COMPANION_HEAD_SHAPES[shape].extras, shape).toBeTruthy()
    }
    for (const shape of PIXEL_AUTO_SHAPES)
      expect(extrasFor(pathOf(shape)), shape).toEqual([])
  })

  it("makes way for hats without losing a shape's ears", () => {
    // These have nothing else that would clash with a hat.
    for (const shape of ["alien", "mushroom", "sprout", "pineapple"] as const)
      expect(extrasFor(pathOf(shape)).every((e) => e.crown)).toBe(true)
    for (const shape of ["bunny", "bear"] as const)
      expect(extrasFor(pathOf(shape)).every((e) => e.aside)).toBe(true)
  })

  it("moves ears out from under a hat, the same on both sides", () => {
    for (const shape of ["bunny", "bear", "dragon"] as const) {
      const bare = reachOf(pathOf(shape), 24)
      const [left, right] = reachOf(pathOf(shape), 24, true)
      expect(left, shape).toBeCloseTo(right, 0)
      expect(left, shape).toBeGreaterThan(bare[0])
    }
  })

  it("knows how far a head sticks out on each side", () => {
    // Antennae lean out to both sides, near the top.
    const [left, right] = reachOf(pathOf("alien"), 4)
    expect(left).toBeCloseTo(right, 0)
    expect(left).toBeGreaterThan(30)
    expect(reachOf(pathOf("round"), 4)).toEqual([0, 0])
  })
})
