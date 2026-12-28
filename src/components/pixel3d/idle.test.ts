import { expect, it } from "vitest"
import { atEase, STANCES } from "./idle"

it("gives a list of Pixels a good mix of positions", () => {
  const seen = new Map<string, number>()
  for (let i = 0; i < 200; i++) {
    const pose = JSON.stringify(atEase(i / 10))
    seen.set(pose, (seen.get(pose) ?? 0) + 1)
  }
  expect(seen.size).toBe(STANCES.length * 2)
  expect(Math.max(...seen.values())).toBeLessThan(75)
})
