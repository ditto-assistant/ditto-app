import { describe, expect, it } from "vitest"
import { atEase, STANCES } from "./idle"

/** Every tenth of a second of a few changes of position. */
const minutes = (seed: number, spell: number) =>
  Array.from({ length: spell * 40 }, (_, i) => atEase(i / 10, seed, spell))

describe("Pixel at ease", () => {
  it("takes up every position in turn", () => {
    const seen = new Set(minutes(3, 24).map((e) => e.key))
    seen.delete(undefined)
    expect(seen.size).toBeGreaterThanOrEqual(4)
  })

  it("gives a list of Pixels a good mix", () => {
    const list = Array.from({ length: 200 }, (_, i) => atEase(0, i / 10, 80))
    const count = new Map<string | undefined, number>()
    for (const { key } of list) count.set(key, (count.get(key) ?? 0) + 1)
    count.delete(undefined)
    expect(count.size).toBe(STANCES.length * 2)
    expect(Math.max(...count.values())).toBeLessThan(40)
  })

  it("is still nearly all of the time in a list", () => {
    const all = minutes(5, 80)
    const moving = all.filter((e) => !e.key).length
    expect(moving).toBeGreaterThan(0)
    expect(moving / all.length).toBeLessThan(0.08)
  })

  it("never jumps from one moment to the next", () => {
    for (let seed = 0; seed < STANCES.length; seed++) {
      const all = minutes(seed, 24)
      for (let i = 1; i < all.length; i++) {
        const a = all[i - 1].frame
        const b = all[i].frame
        expect(Math.abs(a.lean - b.lean)).toBeLessThan(6)
        expect(Math.abs(a.nod - b.nod)).toBeLessThan(6)
        expect(Math.abs(a.sit - b.sit)).toBeLessThan(0.3)
      }
    }
  })

  it("holds one position for good when posed", () => {
    expect(atEase(0, 7, Infinity)).toEqual(atEase(500, 7, Infinity))
  })

  it("says when it will next move", () => {
    const now = atEase(0, 2, 24)
    if (now.key) expect(atEase(now.next + 0.05, 2, 24).key).toBeUndefined()
  })
})
