import * as THREE from "three"
import { describe, expect, it } from "vitest"
import { COMPANION_HEAD_SHAPES } from "@/components/chat/pixelEngine"
import {
  PIXEL_AUTO_SHAPES,
  PIXEL_SHAPES,
} from "@/components/shell/pixelAvatarCustomization"
import { extrasFor, riding } from "./heads"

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

  it("keeps what makes a shape itself under a hat", () => {
    // Something of it always shows: on the hat, beside it or below it.
    for (const shape of added)
      expect(
        extrasFor(pathOf(shape)).some((e) => e.when?.hat !== "hide"),
        shape
      ).toBe(true)
    // These grow on top, so they go on top of the hat.
    for (const shape of ["alien", "sprout", "pineapple", "unicorn"] as const)
      expect(riding(pathOf(shape)), shape).toBeGreaterThan(0)
    expect(riding(pathOf("bunny"))).toBe(0)
  })

  it("moves ears out from under a hat, the same on both sides", () => {
    const farOut = (shape: (typeof added)[number], hat: boolean) => {
      const box = new THREE.Box3()
      for (const { geo, when } of extrasFor(pathOf(shape))) {
        const shift = hat && when?.hat
        if (typeof shift === "string") continue
        const g = shift ? geo.clone().applyMatrix4(shift) : geo
        g.computeBoundingBox()
        box.union(g.boundingBox!)
      }
      return box
    }
    for (const shape of ["bunny", "bear", "deer"] as const) {
      const { min, max } = farOut(shape, true)
      expect(max.x, shape).toBeCloseTo(-min.x, 0)
      expect(max.x, shape).toBeGreaterThan(farOut(shape, false).max.x)
    }
  })
})
