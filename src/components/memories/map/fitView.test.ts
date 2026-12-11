import { describe, expect, it } from "vitest"

import { fitToSafeArea, type FitPoint } from "./fitView"

const insets = { top: 60, right: 12, bottom: 140, left: 12 }

// Where a point lands once the fit is applied.
function place(
  p: FitPoint,
  fit: NonNullable<ReturnType<typeof fitToSafeArea>>
) {
  return {
    x: fit.target.x + fit.scale * (p.x - fit.center.x),
    y: fit.target.y + fit.scale * (p.y - fit.center.y),
  }
}

describe("fitToSafeArea", () => {
  it("keeps every drawn extent inside the area the controls leave free", () => {
    // A cluster drawn right up to the top edge (as Sigma's own fit leaves it)
    // plus a stray node near the bottom.
    const points: FitPoint[] = [
      { x: 150, y: 20, rx: 12, ry: 12 },
      { x: 260, y: 120, rx: 12, ry: 12 },
      { x: 90, y: 300, rx: 2, ry: 2 },
      { x: 380, y: 590, rx: 70, ry: 18 },
    ]
    const width = 400
    const height = 620
    const fit = fitToSafeArea(points, width, height, insets)!
    expect(fit).not.toBeNull()
    expect(fit.scale).toBeLessThan(1)
    for (const p of points) {
      const at = place(p, fit)
      expect(at.x - p.rx).toBeGreaterThanOrEqual(insets.left - 1e-9)
      expect(at.x + p.rx).toBeLessThanOrEqual(width - insets.right + 1e-9)
      expect(at.y - p.ry).toBeGreaterThanOrEqual(insets.top - 1e-9)
      expect(at.y + p.ry).toBeLessThanOrEqual(height - insets.bottom + 1e-9)
    }
  })

  it("does not zoom in past the reference view for a sparse map", () => {
    const fit = fitToSafeArea(
      [
        { x: 190, y: 300, rx: 10, ry: 10 },
        { x: 210, y: 310, rx: 10, ry: 10 },
      ],
      400,
      620,
      insets
    )!
    expect(fit.scale).toBe(1)
    expect(fit.target).toEqual({ x: 200, y: 60 + (620 - 200) / 2 })
  })

  it("returns null when there is nothing to fit or no room", () => {
    expect(fitToSafeArea([], 400, 620, insets)).toBeNull()
    expect(
      fitToSafeArea([{ x: 1, y: 1, rx: 1, ry: 1 }], 400, 100, insets)
    ).toBeNull()
  })
})
