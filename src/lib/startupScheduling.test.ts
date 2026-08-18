import { afterEach, describe, expect, it, vi } from "vitest"
import { schedulePostInteractiveWork } from "./startupScheduling"

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("schedulePostInteractiveWork", () => {
  it("uses and cancels requestIdleCallback when the runtime provides it", () => {
    const work = vi.fn()
    const requestIdleCallback = vi.fn(() => 42)
    const cancelIdleCallback = vi.fn()
    vi.stubGlobal("requestIdleCallback", requestIdleCallback)
    vi.stubGlobal("cancelIdleCallback", cancelIdleCallback)

    const cancel = schedulePostInteractiveWork(work, { timeoutMs: 500 })

    expect(requestIdleCallback).toHaveBeenCalledWith(work, { timeout: 500 })
    cancel()
    expect(cancelIdleCallback).toHaveBeenCalledWith(42)
  })

  it("waits for the fallback delay when requestIdleCallback is unavailable", () => {
    vi.useFakeTimers()
    vi.stubGlobal("requestIdleCallback", undefined)
    vi.stubGlobal("cancelIdleCallback", undefined)
    const work = vi.fn()

    schedulePostInteractiveWork(work, { fallbackDelayMs: 1_200 })
    vi.advanceTimersByTime(1_199)
    expect(work).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(work).toHaveBeenCalledOnce()
  })
})
