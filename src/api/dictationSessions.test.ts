import { afterEach, describe, expect, it, vi } from "vitest"
import { timeoutSignal } from "./dictationSessions"

vi.mock("@/lib/fetch", () => ({ fetchWithDittoHeaders: vi.fn() }))

describe("timeoutSignal", () => {
  const original = AbortSignal.timeout

  afterEach(() => {
    Object.defineProperty(AbortSignal, "timeout", {
      configurable: true,
      writable: true,
      value: original,
    })
    vi.useRealTimers()
  })

  it("works in a WebView without AbortSignal.timeout", () => {
    vi.useFakeTimers()
    Object.defineProperty(AbortSignal, "timeout", {
      configurable: true,
      writable: true,
      value: undefined,
    })
    const signal = timeoutSignal(1_000)
    expect(signal.aborted).toBe(false)
    vi.advanceTimersByTime(1_000)
    expect(signal.aborted).toBe(true)
  })
})
