import { afterEach, describe, expect, it } from "vitest"
import { createRng, installSeededRandom } from "./rng"

const take = <T>(next: () => T, count: number): T[] =>
  Array.from({ length: count }, () => next())

describe("createRng", () => {
  it("gives the same sequence for the same seed", () => {
    const a = createRng(118)
    const b = createRng("118")
    expect(take(a.next, 50)).toEqual(take(b.next, 50))
  })

  it("gives different sequences for different seeds", () => {
    expect(take(createRng(1).next, 10)).not.toEqual(take(createRng(2).next, 10))
  })

  it("stays in [0, 1) and spreads over the range", () => {
    const values = take(createRng("spread").next, 2000)
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...values)).toBeLessThan(1)
    const low = values.filter((v) => v < 0.5).length
    expect(low).toBeGreaterThan(900)
    expect(low).toBeLessThan(1100)
  })

  it("draws inclusive integers and picks", () => {
    const rng = createRng("ints")
    const ints = take(() => rng.int(1, 3), 200)
    expect(new Set(ints)).toEqual(new Set([1, 2, 3]))
    expect(["a", "b"]).toContain(rng.pick(["a", "b"]))
    expect(() => rng.int(3, 1)).toThrow(RangeError)
    expect(() => rng.pick([])).toThrow(RangeError)
  })

  it("makes deterministic v4 UUIDs", () => {
    const a = createRng("ids")
    const b = createRng("ids")
    const ids = take(a.uuid, 20)
    expect(ids).toEqual(take(b.uuid, 20))
    for (const id of ids)
      expect(id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
      )
    expect(new Set(ids).size).toBe(ids.length)
  })

  it("forks independent, reproducible streams", () => {
    const fork1 = createRng("root").fork("a")
    const fork2 = createRng("root").fork("a")
    expect(take(fork1.next, 5)).toEqual(take(fork2.next, 5))
    expect(take(createRng("root").fork("b").next, 5)).not.toEqual(
      take(createRng("root").fork("a").next, 5)
    )
  })
})

describe("installSeededRandom", () => {
  let restore: (() => void) | undefined
  afterEach(() => {
    restore?.()
    restore = undefined
  })

  it("seeds Math.random and crypto.randomUUID, then restores them", () => {
    const originalRandom = Math.random
    const originalUUID = crypto.randomUUID
    restore = installSeededRandom(createRng(7))
    const first = [Math.random(), Math.random(), crypto.randomUUID()]
    restore()
    restore = installSeededRandom(createRng(7))
    expect([Math.random(), Math.random(), crypto.randomUUID()]).toEqual(first)
    restore()
    restore = undefined
    expect(Math.random).toBe(originalRandom)
    expect(crypto.randomUUID).toBe(originalUUID)
  })

  it("keeps Math.random independent of UUID draws", () => {
    restore = installSeededRandom(createRng("indep"))
    const plain = [Math.random(), Math.random()]
    restore()
    restore = installSeededRandom(createRng("indep"))
    crypto.randomUUID()
    expect([Math.random(), Math.random()]).toEqual(plain)
  })
})
