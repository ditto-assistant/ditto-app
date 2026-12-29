import { afterEach, describe, expect, it, vi } from "vitest"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { getErrorCode } from "@/types/errors"
import { timeoutSignal, transcribeDictationSession } from "./dictationSessions"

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

it("keeps the code of a reached daily limit", async () => {
  vi.mocked(fetchWithDittoHeaders).mockResolvedValue(
    new Response(
      JSON.stringify({
        status: 429,
        message: "internal text",
        code: "daily_limit_reached",
      }),
      { status: 429, headers: { "content-type": "application/json" } }
    )
  )
  const { err } = await transcribeDictationSession("s", 1)
  expect(getErrorCode(err)).toBe("daily_limit_reached")
})
