import { describe, expect, it } from "vitest"
import { packBubbles } from "./packBubbles"

const COUNTS = [23, 17, 14, 11, 9, 8, 6, 5, 4, 4, 3, 1]

describe("packBubbles", () => {
  it.each([
    [300, 380],
    [360, 560],
    [640, 420],
    [900, 640],
  ])("fits every bubble in %ix%i without overlap", (width, height) => {
    const bubbles = packBubbles(COUNTS, width, height)
    expect(bubbles).toHaveLength(COUNTS.length)
    bubbles.forEach((a, index) => {
      expect(a.x - a.r).toBeGreaterThanOrEqual(0)
      expect(a.y - a.r).toBeGreaterThanOrEqual(0)
      expect(a.x + a.r).toBeLessThanOrEqual(width)
      expect(a.y + a.r).toBeLessThanOrEqual(height)
      for (const b of bubbles.slice(index + 1)) {
        expect(b.r).toBeLessThanOrEqual(a.r)
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r)
      }
    })
  })

  it("draws nothing without topics or room", () => {
    expect(packBubbles([], 300, 300)).toEqual([])
    expect(packBubbles(COUNTS, 0, 0)).toEqual([])
  })
})
