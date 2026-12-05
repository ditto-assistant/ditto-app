import { describe, expect, it } from "vitest"
import { type ClockTarget, createClock } from "./clock"
import { determinismFromURL, installDeterminism } from "./determinism"

function fakeReal() {
  let now = 1000
  return {
    realNow: () => now,
    tick: (ms: number) => {
      now += ms
    },
  }
}

describe("createClock", () => {
  it("starts at the given time and runs at the given rate", () => {
    const real = fakeReal()
    const clock = createClock({
      start: "2026-03-10T14:30:00.000Z",
      rate: 2,
      realNow: real.realNow,
    })
    expect(clock.now()).toBe("2026-03-10T14:30:00.000Z")
    real.tick(500)
    expect(clock.now()).toBe("2026-03-10T14:30:01.000Z")
  })

  it("freezes at rate 0 and moves only on advance", () => {
    const real = fakeReal()
    const clock = createClock({ start: 0, rate: 0, realNow: real.realNow })
    real.tick(10_000)
    expect(clock.ms()).toBe(0)
    clock.advance(1500)
    expect(clock.ms()).toBe(1500)
    expect(() => clock.advance(-1)).toThrow(RangeError)
  })

  it("re-anchors on rate changes without jumping", () => {
    const real = fakeReal()
    const clock = createClock({ start: 0, realNow: real.realNow })
    real.tick(100)
    clock.rate(10)
    expect(clock.ms()).toBe(100)
    real.tick(100)
    expect(clock.ms()).toBe(1100)
    expect(clock.currentRate()).toBe(10)
  })

  it("set() moves wall time but never runs performance.now backwards", () => {
    const real = fakeReal()
    const clock = createClock({ start: 50_000, realNow: real.realNow })
    const before = clock.perfNow()
    clock.set(0)
    expect(clock.ms()).toBe(0)
    expect(clock.perfNow()).toBe(before)
    clock.advance(20)
    expect(clock.perfNow()).toBe(before + 20)
    expect(() => clock.set("not a date")).toThrow(RangeError)
  })

  it("patches Date and performance.now on a target and restores them", () => {
    const real = fakeReal()
    const clock = createClock({
      start: "2026-01-01T00:00:00.000Z",
      rate: 0,
      realNow: real.realNow,
    })
    const perf = { now: () => 42 }
    const target: ClockTarget = { Date, performance: perf }
    const restore = clock.install(target)
    expect(clock.install(target)).toBe(restore)
    const SimDate = target.Date
    expect(new SimDate().toISOString()).toBe("2026-01-01T00:00:00.000Z")
    expect(SimDate.now()).toBe(Date.parse("2026-01-01T00:00:00.000Z"))
    expect(new SimDate(0).getTime()).toBe(0)
    expect(new SimDate(2020, 0, 2).getFullYear()).toBe(2020)
    expect(new SimDate() instanceof Date).toBe(true)
    expect(typeof (SimDate as unknown as () => string)()).toBe("string")
    expect(SimDate.UTC(2020, 0, 1)).toBe(Date.UTC(2020, 0, 1))
    expect(target.performance!.now()).toBe(clock.perfNow())
    clock.advance(1000)
    expect(new SimDate().toISOString()).toBe("2026-01-01T00:00:01.000Z")
    restore()
    expect(target.Date).toBe(Date)
    expect(perf.now()).toBe(42)
    expect(clock.installed()).toBe(false)
  })
})

describe("installDeterminism", () => {
  it("renders the same values twice from the same seed and clock", () => {
    const run = () => {
      const d = installDeterminism({
        seed: "demo",
        clock: "2026-03-10T09:30:00.000Z",
        rate: 0,
      })
      try {
        return {
          random: [Math.random(), Math.random()],
          id: crypto.randomUUID(),
          now: new Date().toISOString(),
          dateNow: Date.now(),
        }
      } finally {
        d.uninstall()
      }
    }
    const first = run()
    expect(run()).toEqual(first)
    expect(first.now).toBe("2026-03-10T09:30:00.000Z")
    expect(new Date().getFullYear()).not.toBe(1970)
  })
})

describe("overlapping installs", () => {
  const makeTarget = () => {
    const realNow = () => 42
    const perf = { now: realNow }
    return { target: { Date, performance: perf } as ClockTarget, realNow }
  }

  it("restores the real Date and performance.now when restored out of order", () => {
    const { target, realNow } = makeTarget()
    const a = createClock({ start: 1_000, rate: 0 })
    const b = createClock({ start: 2_000, rate: 0 })
    const restoreA = a.install(target)
    const restoreB = b.install(target)
    expect(target.Date.now()).toBe(2_000)
    restoreA()
    // B is still on top and keeps working.
    expect(target.Date.now()).toBe(2_000)
    expect(new target.Date(5).getTime()).toBe(5)
    expect(a.installed()).toBe(false)
    restoreB()
    expect(target.Date).toBe(Date)
    expect(target.performance!.now).toBe(realNow)
  })

  it("still unwinds in order", () => {
    const { target, realNow } = makeTarget()
    const a = createClock({ start: 1_000, rate: 0 })
    const b = createClock({ start: 2_000, rate: 0 })
    const restoreA = a.install(target)
    const restoreB = b.install(target)
    restoreB()
    expect(target.Date.now()).toBe(1_000)
    restoreA()
    expect(target.Date).toBe(Date)
    expect(target.performance!.now).toBe(realNow)
  })
})

describe("install/restore failures", () => {
  it("rolls back the Date patch when performance.now cannot be patched", () => {
    const realNow = () => 42
    const perf = {} as { now(): number }
    Object.defineProperty(perf, "now", {
      value: realNow,
      configurable: false,
      writable: false,
    })
    const target = { Date, performance: perf } as ClockTarget
    const clock = createClock({ start: 1_000, rate: 0 })
    expect(() => clock.install(target)).toThrow(TypeError)
    expect(target.Date).toBe(Date)
    expect(perf.now).toBe(realNow)
    expect(clock.installed()).toBe(false)
    // A later clock still installs and restores cleanly on the same target.
    const other = { Date, performance: { now: realNow } } as ClockTarget
    const restore = createClock({ start: 5, rate: 0 }).install(other)
    restore()
    expect(other.Date).toBe(Date)
  })

  it("keeps restore bookkeeping when unwinding throws, so it can retry", () => {
    const realNow = () => 42
    let refuseDelete = true
    const perf = new Proxy({ now: realNow } as { now(): number }, {
      deleteProperty(obj, key) {
        if (refuseDelete) return false
        return Reflect.deleteProperty(obj, key)
      },
    })
    const target = { Date, performance: perf } as ClockTarget
    const clock = createClock({ start: 1_000, rate: 0 })
    const restore = clock.install(target)
    expect(() => restore()).toThrow(TypeError)
    expect(clock.installed()).toBe(true)
    refuseDelete = false
    restore()
    expect(clock.installed()).toBe(false)
    expect(target.Date).toBe(Date)
    expect(perf.now).toBe(realNow)
    expect(clock.install(target)).toBeTypeOf("function")
  })
})

describe("determinismFromURL", () => {
  it("treats a blank simClockRate as the default rate, not frozen", () => {
    expect(determinismFromURL("?simClock=0&simClockRate=")).toEqual({
      clock: 0,
    })
    expect(determinismFromURL("?simClock=0&simClockRate=%20")).toEqual({
      clock: 0,
    })
    expect(determinismFromURL("?simClock=0&simClockRate=0")).toEqual({
      clock: 0,
      rate: 0,
    })
    expect(determinismFromURL("?simClockRate=abc")).toEqual({})
  })
})
