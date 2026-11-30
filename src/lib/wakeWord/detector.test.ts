import { describe, expect, it } from "vitest"
import { createWakeWordDecider, SampleRing, thresholdFor } from "./detector"

const config = {
  threshold: 0.9,
  hopSeconds: 0.1,
  minConsecutive: 2,
  cooldownSeconds: 2,
}

describe("createWakeWordDecider", () => {
  it("fires only after consecutive hops at or above the threshold", () => {
    const decider = createWakeWordDecider(config)
    expect([0.95, 0.2, 0.95].map((p) => decider.push(p))).toEqual([
      false,
      false,
      false,
    ])
    expect(decider.push(0.9)).toBe(true)
  })

  it("ignores scores for the cooldown after firing", () => {
    const decider = createWakeWordDecider(config)
    decider.push(1)
    expect(decider.push(1)).toBe(true)
    // hop 1 fired; hops 2..20 are inside the 2 s cooldown.
    const during = Array.from({ length: 19 }, () => decider.push(1))
    expect(during.every((fired) => !fired)).toBe(true)
    expect(decider.push(1)).toBe(true)
  })

  it("matches pipeline/streaming.py decide() on a recorded score trace", () => {
    // decide([.1,.95,.96,.97,.99,.2,.95,.95] , 0.9) -> [2] with 2 s cooldown
    const decider = createWakeWordDecider(config)
    const fired = [0.1, 0.95, 0.96, 0.97, 0.99, 0.2, 0.95, 0.95].flatMap(
      (p, i) => (decider.push(p) ? [i] : [])
    )
    expect(fired).toEqual([2])
  })
})

describe("thresholdFor", () => {
  it("keeps presets inside sane bounds", () => {
    expect(thresholdFor(0.9, "default")).toBe(0.9)
    expect(thresholdFor(0.9, "high")).toBeCloseTo(0.8)
    expect(thresholdFor(0.9, "low")).toBeCloseTo(0.95)
    expect(thresholdFor(0.55, "high")).toBe(0.5)
  })
})

describe("SampleRing", () => {
  it("keeps the newest samples, oldest first", () => {
    const ring = new SampleRing(4)
    ring.push(new Float32Array([1, 2, 3]))
    expect(ring.filled).toBe(false)
    ring.push(new Float32Array([4, 5]))
    expect(ring.filled).toBe(true)
    expect(Array.from(ring.snapshot())).toEqual([2, 3, 4, 5])
    ring.push(new Float32Array([6, 7, 8, 9, 10]))
    expect(Array.from(ring.snapshot())).toEqual([7, 8, 9, 10])
    ring.clear()
    expect(ring.filled).toBe(false)
  })
})
