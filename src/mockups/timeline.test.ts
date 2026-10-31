import { createRoot } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createTimeline, type Timeline, type TimelineStep } from "./timeline"

describe("createTimeline", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const make = (steps: (t: () => Timeline) => TimelineStep[]) => {
    const log: string[] = []
    let timeline!: Timeline
    const dispose = createRoot((d) => {
      timeline = createTimeline({
        reset: () => log.push("reset"),
        steps: steps(() => timeline),
        tail: 0,
      })
      return d
    })
    return { log, timeline, dispose }
  }

  it("runs steps in order and stops at the end", () => {
    const { log, timeline, dispose } = make(() => [
      { at: 50, run: () => log.push("b") },
      { at: 10, run: () => log.push("a") },
    ])
    timeline.play()
    vi.advanceTimersByTime(200)
    expect(log).toEqual(["a", "b"])
    expect(timeline.playing()).toBe(false)
    dispose()
  })

  it("does not keep a clock running after a step pauses", () => {
    const { log, timeline, dispose } = make((t) => [
      { at: 10, run: () => (log.push("pause"), t().pause()) },
      { at: 100, run: () => log.push("late") },
    ])
    timeline.play()
    vi.advanceTimersByTime(500)
    expect(log).toEqual(["pause"])
    expect(timeline.playing()).toBe(false)
    dispose()
  })

  it("leaves exactly one timer chain after a step restarts", () => {
    let restarted = false
    const { log, timeline, dispose } = make((t) => [
      {
        at: 10,
        run: () => {
          log.push("step")
          if (!restarted) {
            restarted = true
            t().restart()
          }
        },
      },
    ])
    timeline.play()
    // First run hits the step at ~16ms and restarts; the second run's
    // first tick lands ~16ms later.
    vi.advanceTimersByTime(80)
    timeline.pause()
    const before = log.length
    vi.advanceTimersByTime(500)
    // One reset from restart, the step ran once per run, nothing after Pause.
    expect(log).toEqual(["step", "reset", "step"])
    expect(log.length).toBe(before)
    dispose()
  })

  it("resets the scenario when a step throws", () => {
    const { log, timeline, dispose } = make(() => [
      { at: 10, run: () => log.push("ok") },
      {
        at: 20,
        run: () => {
          throw new Error("boom")
        },
      },
    ])
    timeline.play()
    expect(() => vi.advanceTimersByTime(50)).toThrow("boom")
    expect(log).toEqual(["ok", "reset"])
    expect(timeline.playing()).toBe(false)
    expect(timeline.elapsed()).toBe(0)
    dispose()
  })
})
