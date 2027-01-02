import { describe, expect, it } from "vitest"
import {
  layoutTopics,
  NAME_HEIGHT,
  placeGroups,
  visibleLinks,
} from "./topicMap"

const ids = Array.from({ length: 12 }, (_, index) => `t${index}`)
const star = ids.slice(1).map((b) => ({ a: "t0", b, count: 2 }))

describe("placeGroups", () => {
  it.each([
    [300, 380],
    [360, 560],
    [432, 550],
    [760, 420],
    [1040, 640],
  ])("fits every bubble and its name in %ix%i", (width, height) => {
    for (const counts of [
      [9],
      [9, 2],
      [9, 8, 7],
      [9, 8, 7, 6],
      [9, 8, 7, 6, 5],
      [5, 40, 4, 1, 1],
    ]) {
      const bubbles = placeGroups(counts, width, height)
      expect(bubbles).toHaveLength(counts.length)
      bubbles.forEach((a, index) => {
        expect(a.x - a.r).toBeGreaterThanOrEqual(0)
        expect(a.y - a.r).toBeGreaterThanOrEqual(0)
        expect(a.x + a.r).toBeLessThanOrEqual(width)
        expect(a.y + a.r + NAME_HEIGHT).toBeLessThanOrEqual(height)
        for (const b of bubbles.slice(index + 1))
          expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r)
        for (const b of bubbles) {
          if (b === a) continue
          // The nearest spot of a's name, under its bubble, to b's centre.
          const top = a.y + a.r
          const x = Math.max(a.x - a.r, Math.min(b.x, a.x + a.r))
          const y = Math.max(top, Math.min(b.y, top + NAME_HEIGHT))
          expect(Math.hypot(x - b.x, y - b.y)).toBeGreaterThan(b.r)
        }
      })
    }
  })

  it("keeps two groups at full size in the narrow panel", () => {
    const [big, small] = placeGroups([9, 9], 432, 550)
    expect(big.r).toBeCloseTo(432 * 0.22)
    expect(small.r).toBeCloseTo(550 * 0.145)
  })

  it("draws nothing without groups or room", () => {
    expect(placeGroups([], 300, 300)).toEqual([])
    expect(placeGroups([3], 0, 0)).toEqual([])
  })
})

describe("visibleLinks", () => {
  it("thins a knot but keeps every topic connected", () => {
    const all = ids.flatMap((a, i) =>
      ids.slice(i + 1).map((b, j) => ({ a, b, count: 2 + ((i + j) % 5) }))
    )
    const shown = visibleLinks(ids, all)
    expect(shown).toHaveLength(11 + 4)
    const reached = new Set(["t0"])
    for (let turn = 0; turn < ids.length; turn++)
      for (const { a, b } of shown)
        if (reached.has(a) || reached.has(b)) reached.add(a).add(b)
    expect(reached.size).toBe(ids.length)
  })

  it("leaves out links to topics that are not drawn", () => {
    expect(visibleLinks(["t0", "t1"], star)).toEqual([star[0]])
  })
})

describe("layoutTopics", () => {
  const cell = { width: 88, height: 56 }

  it("gives every label its own space, inside the box", () => {
    const box = { width: 328, height: 340, cell }
    const points = [...layoutTopics(ids, star, box).values()]
    expect(points).toHaveLength(ids.length)
    points.forEach((p, index) => {
      expect(p.x).toBeGreaterThanOrEqual(44)
      expect(p.x).toBeLessThanOrEqual(328 - 44)
      expect(p.y).toBeGreaterThan(0)
      expect(p.y).toBeLessThan(340)
      for (const q of points.slice(index + 1))
        expect(
          Math.abs(p.x - q.x) > cell.width * 0.7 ||
            Math.abs(p.y - q.y) > cell.height * 0.7
        ).toBe(true)
    })
  })

  it("stays inside the circle and always draws the same picture", () => {
    const box = {
      width: 200,
      height: 200,
      cell: { width: 36, height: 36 },
      round: true,
    }
    const first = layoutTopics(ids, star, box)
    for (const p of first.values())
      expect(Math.hypot(p.x - 100, p.y - 100)).toBeLessThanOrEqual(82.001)
    expect([...layoutTopics(ids, star, box)]).toEqual([...first])
  })
})
