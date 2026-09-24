import { createRoot } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  millisecondsUntilNextWelcomePeriod,
  useWelcomeSuggestions,
  welcomePeriodForDate,
} from "./useWelcomeSuggestions"

const timeMocks = vi.hoisted(() => ({ timezoneOffset: 240 }))

vi.mock("@/lib/time", () => ({
  getUserTimezoneOffset: () => timeMocks.timezoneOffset,
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: vi.fn((options) => options),
}))

afterEach(() => {
  vi.useRealTimers()
  timeMocks.timezoneOffset = 240
})

describe("welcome suggestion time buckets", () => {
  it("calculates the next local period boundary", () => {
    const beforeNoon = new Date(2026, 8, 24, 11, 59, 59, 500)
    expect(welcomePeriodForDate(beforeNoon)).toBe("morning")
    expect(millisecondsUntilNextWelcomePeriod(beforeNoon)).toBe(500)

    const lateNight = new Date(2026, 8, 24, 23, 0, 0, 0)
    expect(welcomePeriodForDate(lateNight)).toBe("night")
    expect(millisecondsUntilNextWelcomePeriod(lateNight)).toBe(
      6 * 60 * 60 * 1000
    )
  })

  it("rotates the reactive query key at the boundary", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 8, 24, 11, 59, 59, 500))

    let dispose: (() => void) | undefined
    const options = createRoot((rootDispose) => {
      dispose = rootDispose
      return useWelcomeSuggestions() as unknown as {
        queryKey: () => readonly unknown[]
      }
    })

    expect(options.queryKey()).toEqual([
      "welcome-suggestions",
      "useful-v2",
      240,
      "morning",
    ])
    timeMocks.timezoneOffset = 300
    vi.advanceTimersByTime(500)
    expect(options.queryKey()).toEqual([
      "welcome-suggestions",
      "useful-v2",
      300,
      "afternoon",
    ])
    dispose?.()
  })
})
