import { describe, expect, it } from "vitest"
import { PIXEL_PROPS } from "@/components/shell/PixelAvatar"
import { type HeadFit, makeOutfit } from "./outfits"

/** Heads as round as a ball, from low and wide to tall and thin. */
const heads: [string, HeadFit][] = [
  [30, 50],
  [44, 44],
  [38, 49],
].map(([wide, half]) => [
  `${wide} by ${half}`,
  {
    ground: 106,
    crown: 6 + half * 2,
    at: (y) => ({
      x: 0,
      r: wide * Math.sqrt(Math.max(0, 1 - ((y - 6 - half) / half) ** 2)),
    }),
  },
])

describe("makeOutfit", () => {
  it("has nothing to put on for no prop", () => {
    expect(makeOutfit("none", heads[0][1])).toBeUndefined()
  })

  // A prop with no 3D version would leave that agent undressed.
  it.each(PIXEL_PROPS.filter((prop) => prop !== "none"))(
    "makes a %s that fits every head",
    (prop) => {
      for (const [name, fit] of heads) {
        const outfit = makeOutfit(prop, fit)
        expect(outfit?.garments.length, name).toBeGreaterThan(0)
        expect(outfit!.top, name).toBeLessThan(145)
        for (const { geometry } of outfit!.garments) {
          const points = [...geometry.getAttribute("position").array]
          expect(points.every(Number.isFinite), name).toBe(true)
        }
      }
    }
  )
})
