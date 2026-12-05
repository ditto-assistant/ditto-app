import { describe, expect, it } from "vitest"
import { installDeterminism } from "./determinism"

describe("installDeterminism", () => {
  it("restores seeded randomness when the clock fails to install", () => {
    const random = () => 0.5
    const randomUUID = () => "real-uuid"
    const target = {
      Math: { random },
      crypto: { randomUUID },
      Date,
      performance: { now: () => 1 },
    } as unknown as typeof globalThis
    expect(() =>
      installDeterminism({ seed: "s", clock: "not a date", target })
    ).toThrow(RangeError)
    expect(target.Math.random).toBe(random)
    expect(target.crypto.randomUUID).toBe(randomUUID)
    expect(target.Date).toBe(Date)
  })

  it("uninstalls everything it installed", () => {
    const random = () => 0.5
    const target = {
      Math: { random },
      Date,
      performance: { now: () => 1 },
    } as unknown as typeof globalThis
    const det = installDeterminism({ seed: 1, clock: 0, rate: 0, target })
    expect(target.Math.random).not.toBe(random)
    expect(target.Date.now()).toBe(0)
    det.uninstall()
    expect(target.Math.random).toBe(random)
    expect(target.Date).toBe(Date)
  })
})
