import { createRoot, createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { confirmRunClock, runClockTime, useRunClock } from "./runClock"

describe("confirmRunClock", () => {
  it("starts at the moment the first answer was asked for", () => {
    const c = confirmRunClock(null, 1_000, 1_300)
    expect(runClockTime(c, 1_300)).toBe(1_000)
    expect(runClockTime(c, 9_000)).toBe(1_000)
  })

  it("plays up to each confirmed moment, never past it or back", () => {
    let c = confirmRunClock(null, 0, 100)
    c = confirmRunClock(c, 4_000, 4_100)
    expect(runClockTime(c, 4_100)).toBe(0)
    expect(runClockTime(c, 6_100)).toBe(2_000)
    expect(runClockTime(c, 60_000)).toBe(4_000)
  })

  it("does not fall minutes behind after the tab was away", () => {
    let c = confirmRunClock(null, 0, 100)
    c = confirmRunClock(c, 600_000, 600_100)
    expect(runClockTime(c, 600_100)).toBe(596_000)
  })
})

describe("useRunClock", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
  })
  afterEach(() => vi.useRealTimers())

  const setup = () =>
    createRoot((dispose) => {
      const [id, setId] = createSignal("a")
      const [active, setActive] = createSignal(true)
      const [q, setQ] = createSignal({ isFetching: true, dataUpdatedAt: 0 })
      const time = useRunClock(
        id,
        {
          get isFetching() {
            return q().isFetching
          },
          get dataUpdatedAt() {
            return q().dataUpdatedAt
          },
        },
        active
      )
      return { dispose, setId, setActive, setQ, time }
    })
  type Clock = ReturnType<typeof setup>
  const ask = (c: Clock) => {
    c.setQ((q) => ({ ...q, isFetching: true }))
    flush()
  }
  const answer = (c: Clock) => {
    c.setQ({ isFetching: false, dataUpdatedAt: Date.now() })
    flush()
  }
  const wait = (ms: number) => {
    vi.advanceTimersByTime(ms)
    flush()
  }

  it("never shows a moment the server has not confirmed", () => {
    const c = setup()
    flush()
    expect(c.time()).toBeNull()
    wait(200)
    answer(c)
    expect(c.time()).toBe(10_000)
    // Nothing heard since: the run may be over, so the clock holds.
    wait(4_000)
    expect(c.time()).toBe(10_000)
    ask(c)
    wait(200)
    answer(c)
    wait(2_000)
    expect(c.time()).toBeGreaterThan(10_000)
    wait(10_000)
    expect(c.time()).toBe(14_200)
    c.dispose()
  })

  it("does not count a failed request as an answer", () => {
    const c = setup()
    flush()
    answer(c)
    wait(4_000)
    ask(c)
    c.setQ((q) => ({ ...q, isFetching: false }))
    flush()
    wait(4_000)
    expect(c.time()).toBe(10_000)
    c.dispose()
  })

  it("starts over for another run", () => {
    const c = setup()
    flush()
    answer(c)
    c.setId("b")
    c.setQ({ isFetching: true, dataUpdatedAt: 0 })
    flush()
    expect(c.time()).toBeNull()
    c.dispose()
  })
})
