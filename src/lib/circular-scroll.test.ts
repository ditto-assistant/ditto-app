import { describe, expect, it } from "vitest"
import {
  advanceCriticallyDampedCarousel,
  assignCircularLoopLayers,
  centeredCircularScrollLeft,
  circularLoopPosition,
  nearestCircularSnapOffset,
  nonOvershootingSettleProgress,
  projectedCarouselTarget,
  smoothCircularOrbitPosition,
  wrapCircularScrollLeft,
} from "./circular-scroll"

describe("centeredCircularScrollLeft", () => {
  it("centers the active folder within the canonical cycle", () => {
    expect(centeredCircularScrollLeft(500, 170, 4)).toBe(1180)
  })

  it("falls back to the cycle start when the active folder is unavailable", () => {
    expect(centeredCircularScrollLeft(500, 170, -1)).toBe(500)
  })
})

describe("wrapCircularScrollLeft", () => {
  it("keeps positions inside the canonical cycle unchanged", () => {
    expect(wrapCircularScrollLeft(500, 500, 300)).toBeNull()
    expect(wrapCircularScrollLeft(799, 500, 300)).toBeNull()
  })

  it("wraps either neighboring cycle into the canonical cycle", () => {
    expect(wrapCircularScrollLeft(499, 500, 300)).toBe(799)
    expect(wrapCircularScrollLeft(800, 500, 300)).toBe(500)
    expect(wrapCircularScrollLeft(860, 500, 300)).toBe(560)
  })

  it("normalizes larger jumps without exposing an end stop", () => {
    expect(wrapCircularScrollLeft(-130, 500, 300)).toBe(770)
    expect(wrapCircularScrollLeft(1430, 500, 300)).toBe(530)
  })

  it("ignores an unmeasurable cycle", () => {
    expect(wrapCircularScrollLeft(0, 0, 0)).toBeNull()
    expect(wrapCircularScrollLeft(0, 0, Number.NaN)).toBeNull()
  })
})

describe("manual circular settling", () => {
  it("targets the nearest fixed-axis folder center after hard swipes", () => {
    expect(nearestCircularSnapOffset(200, 30, 170)).toBe(0)
    expect(nearestCircularSnapOffset(3284, 30, 170)).toBe(-24)
    expect(nearestCircularSnapOffset(-3024, 30, 170)).toBe(-6)
  })

  it("keeps the correction inside half a folder stride in both directions", () => {
    for (let scrollLeft = -5000; scrollLeft <= 5000; scrollLeft += 37) {
      const offset = nearestCircularSnapOffset(scrollLeft, 30, 170)
      expect(offset).not.toBeNull()
      expect(Math.abs(offset ?? 0)).toBeLessThanOrEqual(85)
    }

    expect(nearestCircularSnapOffset(200, 30, 0)).toBeNull()
  })

  it("settles monotonically without overshoot", () => {
    const samples = Array.from({ length: 21 }, (_, index) =>
      nonOvershootingSettleProgress(index / 20)
    )

    expect(samples[0]).toBe(0)
    expect(samples.at(-1)).toBe(1)
    samples.slice(1).forEach((sample, index) => {
      expect(sample).toBeGreaterThanOrEqual(samples[index])
      expect(sample).toBeLessThanOrEqual(1)
    })
  })
})

describe("circularLoopPosition", () => {
  it("keeps three adjacent folders on the full-size front plane", () => {
    expect(circularLoopPosition(-1, "front")).toMatchObject({
      layer: "front",
      opacity: 1,
    })
    expect(circularLoopPosition(0, "front")).toMatchObject({
      layer: "front",
      scale: 1,
      opacity: 1,
      x: 0,
      z: 0,
    })
    expect(circularLoopPosition(1, "front")).toMatchObject({
      layer: "front",
      opacity: 1,
    })
  })

  it("wraps the next folders onto a smaller rear arc", () => {
    const left = circularLoopPosition(-2, "rear", 170)
    const right = circularLoopPosition(2, "rear", 170)

    expect(left.layer).toBe("rear")
    expect(right.layer).toBe("rear")
    expect(left.x).toBe(-right.x)
    expect(left.rotationY).toBe(-right.rotationY)
    expect(left.z).toBeLessThan(0)
    expect(left.scale).toBeLessThan(1)
    expect(left.opacity).toBeGreaterThan(0)
  })

  it("keeps the orbit continuous when a folder crosses the front edge", () => {
    const before = circularLoopPosition(1.49, "front", 170)
    const after = circularLoopPosition(1.51, "rear", 170)

    expect(before.opacity).toBe(1)
    expect(Math.abs(after.x - before.x)).toBeLessThan(8)
    expect(Math.abs(after.y - before.y)).toBeLessThan(2)
    expect(Math.abs(after.z - before.z)).toBeLessThan(8)
    expect(Math.abs(after.scale - before.scale)).toBeLessThan(0.04)
    expect(Math.abs(after.opacity - before.opacity)).toBeLessThan(0.04)
  })

  it("turns onto the rear arc without reversing velocity abruptly", () => {
    const screenX = (distance: number, layer: "front" | "rear") =>
      distance * 170 + circularLoopPosition(distance, layer, 170).x
    const before = screenX(1.49, "front")
    const edge = screenX(1.5, "front")
    const after = screenX(1.51, "rear")

    expect(Math.abs(edge - before - (after - edge))).toBeLessThan(0.5)
  })

  it("carries the opposite folder behind the center of the loop", () => {
    const opposite = circularLoopPosition(3, "rear", 170)

    expect(opposite.x).toBe(-510)
    expect(opposite.rotationY).toBe(0)
    expect(opposite.z).toBeLessThan(-200)
    expect(opposite.opacity).toBeGreaterThan(0)
    expect(opposite.opacity).toBeLessThan(0.35)
  })

  it("keeps duplicate copies outside the active loop hidden", () => {
    expect(circularLoopPosition(3, "hidden")).toMatchObject({
      layer: "hidden",
      opacity: 0,
    })
  })
})

describe("smoothCircularOrbitPosition", () => {
  it("keeps velocity continuous as folders cross every orbit boundary", () => {
    const epsilon = 0.001
    const derivative = (
      key: "xPercent" | "z" | "scale" | "opacity",
      boundary: number,
      side: "before" | "after"
    ): number => {
      const edge = smoothCircularOrbitPosition(boundary)[key]
      return side === "before"
        ? (edge - smoothCircularOrbitPosition(boundary - epsilon)[key]) /
            epsilon
        : (smoothCircularOrbitPosition(boundary + epsilon)[key] - edge) /
            epsilon
    }

    for (const boundary of [-2, -1, 0, 1, 2]) {
      for (const key of ["xPercent", "z", "scale", "opacity"] as const) {
        expect(
          Math.abs(
            derivative(key, boundary, "before") -
              derivative(key, boundary, "after")
          )
        ).toBeLessThan(0.5)
      }
    }
  })

  it("keeps the three front folders stable while the rear arc fades", () => {
    expect(smoothCircularOrbitPosition(0)).toMatchObject({
      xPercent: 0,
      z: 0,
      scale: 1,
      opacity: 1,
    })
    expect(smoothCircularOrbitPosition(1)).toMatchObject({
      xPercent: 110,
      z: 0,
      scale: 1,
      opacity: 1,
    })

    const rear = smoothCircularOrbitPosition(2)
    expect(rear.xPercent).toBeCloseTo(53)
    expect(rear.z).toBeLessThan(0)
    expect(rear.scale).toBeLessThan(1)
    expect(rear.opacity).toBeLessThan(0.1)
    expect(rear.labelOpacity).toBe(0)
    expect(rear.rotationY).toBe(0)

    const enteringRear = smoothCircularOrbitPosition(1.5)
    expect(enteringRear.labelOpacity).toBeLessThan(0.15)
  })

  it("moves around the orbit without overshooting or reversing near the sides", () => {
    const outgoing = Array.from(
      { length: 21 },
      (_, index) => smoothCircularOrbitPosition(index / 20).xPercent
    )
    const receding = Array.from(
      { length: 41 },
      (_, index) => smoothCircularOrbitPosition(1 + index / 20).xPercent
    )

    outgoing.slice(1).forEach((position, index) => {
      expect(position).toBeGreaterThanOrEqual(outgoing[index])
      expect(position).toBeLessThanOrEqual(110)
    })
    receding.slice(1).forEach((position, index) => {
      expect(position).toBeLessThanOrEqual(receding[index])
      expect(position).toBeGreaterThanOrEqual(0)
    })
  })
})

describe("carousel release motion", () => {
  it("projects a hard fling forward by multiple folders", () => {
    expect(projectedCarouselTarget(1.25, 0.011)).toBe(4)
    expect(projectedCarouselTarget(4.75, -0.011)).toBe(2)
  })

  it("preserves release velocity while converging smoothly", () => {
    const target = projectedCarouselTarget(1.25, 0.011)
    let position = 1.25
    let velocity = 11
    const samples = [position]

    for (let frame = 0; frame < 90; frame += 1) {
      const next = advanceCriticallyDampedCarousel(
        position,
        velocity,
        target,
        1000 / 60
      )
      position = next.position
      velocity = next.velocity
      samples.push(position)
    }

    const firstFrameVelocity = (samples[1] - samples[0]) * 60
    expect(firstFrameVelocity).toBeGreaterThan(8)
    samples.slice(1).forEach((sample, index) => {
      expect(sample).toBeGreaterThanOrEqual(samples[index])
      expect(sample).toBeLessThanOrEqual(target)
    })
    expect(position).toBeCloseTo(target, 4)
    expect(Math.abs(velocity)).toBeLessThan(0.01)
  })
})

describe("assignCircularLoopLayers", () => {
  it("keeps an initially active Docs folder on the opaque front plane", () => {
    const folderKeys = [
      "recents",
      "memories",
      "images",
      "audio",
      "docs",
      "projects",
    ]
    const activeIndex = folderKeys.indexOf("docs")
    const centeredScroll = centeredCircularScrollLeft(500, 170, activeIndex)
    const centeredIndex = (centeredScroll - 500) / 170
    const items = [-1, 0, 1].flatMap((copy) =>
      folderKeys.map((key, index) => ({
        key,
        distance: copy * folderKeys.length + index - centeredIndex,
      }))
    )
    const layers = assignCircularLoopLayers(items, 3, 3)
    const frontKeys = items
      .filter((_, index) => layers[index] === "front")
      .map((item) => item.key)

    expect(frontKeys).toEqual(["audio", "docs", "projects"])
  })

  it("keeps exactly three folders in front and wraps every other folder behind", () => {
    const items = [-1, 0, 1].flatMap((copy) =>
      ["recents", "memories", "images", "audio", "docs", "projects"].map(
        (key, index) => ({
          key,
          distance: copy * 6 + index - 2,
        })
      )
    )
    const layers = assignCircularLoopLayers(items, 3, 3)

    expect(layers.filter((layer) => layer === "front")).toHaveLength(3)
    expect(layers.filter((layer) => layer === "rear")).toHaveLength(3)
    expect(layers.filter((layer) => layer === "hidden")).toHaveLength(12)

    const visibleKeys = items
      .filter((_, index) => layers[index] !== "hidden")
      .map((item) => item.key)
    expect(new Set(visibleKeys).size).toBe(6)
  })
})
