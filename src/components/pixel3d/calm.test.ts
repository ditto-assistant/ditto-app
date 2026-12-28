import { afterEach, beforeEach, expect, it, vi } from "vitest"

let report: (state: string) => void = () => {}
async function open() {
  const calm = await import("./calm")
  calm.watchDevice()
  return calm
}

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  vi.stubGlobal(
    "PressureObserver",
    class {
      constructor(callback: (records: { state: string }[]) => void) {
        report = (state) => callback([{ state }])
      }
      observe = async () => {}
    }
  )
})
afterEach(() => {
  delete document.documentElement.dataset.pixels
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it("holds still while the processor is busy, and a while after", async () => {
  const { isCalm, onCalm } = await open()
  const changed = vi.fn()
  onCalm(changed)
  report("fair")
  expect(isCalm()).toBe(false)
  report("critical")
  expect(isCalm()).toBe(true)
  expect(document.documentElement.dataset.pixels).toBe("still")
  report("nominal")
  vi.advanceTimersByTime(20_000)
  // Busy again, so the wait starts over.
  report("serious")
  report("nominal")
  vi.advanceTimersByTime(29_000)
  expect(isCalm()).toBe(true)
  vi.advanceTimersByTime(1000)
  expect(isCalm()).toBe(false)
  expect(document.documentElement.dataset.pixels).toBeUndefined()
  expect(changed).toHaveBeenCalledTimes(2)
})

it("gives up on moving when drawing keeps coming late", async () => {
  const { isCalm, noteLate } = await open()
  const lateFor = (from: number, seconds: number, share = 1) => {
    for (let t = 0; t <= seconds; t += 0.5) noteLate(share, from + t)
  }
  lateFor(0, 2.5)
  noteLate(0, 3)
  lateFor(3.5, 2.5)
  expect(isCalm()).toBe(false)
  lateFor(10, 3)
  expect(isCalm()).toBe(true)
  vi.advanceTimersByTime(60_000)
  expect(isCalm()).toBe(false)
  // The second time it waits twice as long.
  lateFor(100, 3)
  vi.advanceTimersByTime(119_000)
  expect(isCalm()).toBe(true)
  vi.advanceTimersByTime(1000)
  expect(isCalm()).toBe(false)
})

it("holds still on devices with little memory", async () => {
  vi.stubGlobal("navigator", { deviceMemory: 2 })
  expect((await open()).isCalm()).toBe(true)
})
