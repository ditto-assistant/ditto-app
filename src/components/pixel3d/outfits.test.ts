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

  // Otherwise the band stands out to the sides of a drop's pointed head.
  it("keeps a headphone band close to a pointed head", () => {
    const pointed: HeadFit = {
      ground: 106,
      crown: 94,
      at: (y) => ({ x: 0, r: y > 50 ? Math.max(0, 94 - y) : 44 }),
    }
    const band = makeOutfit("cansmax", pointed)!.garments[0].geometry
    const at = band.getAttribute("position")
    let gap = 0
    for (let i = 0; i < at.count; i++)
      if (at.getY(i) > 75 && at.getY(i) < 85)
        gap = Math.max(gap, Math.abs(at.getX(i)) - pointed.at(at.getY(i)).r)
    expect(gap).toBeLessThan(20)
  })

  // Cloth that follows the round underside faces the floor, out of sight.
  it("hangs the apron and the collar in front of the body", () => {
    for (const prop of ["toque", "tie"])
      for (const [name, fit] of heads) {
        const { garments } = makeOutfit(prop, fit)!
        const low = Math.max(
          ...garments.flatMap(({ geometry }) => {
            const at = geometry.getAttribute("position")
            return Array.from({ length: at.count }, (_, i) =>
              at.getY(i) < 16 ? at.getZ(i) : 0
            )
          })
        )
        expect(low, `${prop} ${name}`).toBeGreaterThan(fit.at(12).r)
      }
  })
})
