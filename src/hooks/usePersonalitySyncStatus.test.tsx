/// <reference lib="dom" />
import { cleanup, render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  fetchDittoAPIOrThrow: vi.fn<() => Promise<unknown>>(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: mocks.fetchDittoAPIOrThrow,
}))

import { DittoHTTPError } from "@/types/errors"
import {
  usePersonalityJobStatus,
  usePersonalityLastSync,
} from "./usePersonalitySyncStatus"

let queryClient: QueryClient

function renderHook<T>(hook: () => T): T {
  let result!: T
  const Harness = () => {
    result = hook()
    return null
  }
  render(() => (
    <QueryClientProvider client={queryClient}>
      <Harness />
    </QueryClientProvider>
  ))
  return result
}

describe("usePersonalitySyncStatus polling", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    cleanup()
    queryClient.clear()
  })

  it("polls job status at 5s while processing and backs off to 60s once completed", async () => {
    vi.useFakeTimers()
    mocks.fetchDittoAPIOrThrow
      .mockResolvedValueOnce({
        status: { userId: "user-1", status: "processing" },
      })
      .mockResolvedValue({
        status: { userId: "user-1", status: "completed" },
      })

    renderHook(() => usePersonalityJobStatus())

    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(5_000)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(30_000)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(30_000)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(3)
  })

  it("does not poll job status when idle or after a 404 error", async () => {
    vi.useFakeTimers()
    mocks.fetchDittoAPIOrThrow.mockRejectedValueOnce(
      new DittoHTTPError(404, "HTTP 404: Not Found")
    )

    renderHook(() => usePersonalityJobStatus())

    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(30_000)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
  })

  it("polls rate limit only while rate-limited and stops once canRun is true", async () => {
    vi.useFakeTimers()
    mocks.fetchDittoAPIOrThrow
      .mockResolvedValueOnce({
        rateLimit: { canRun: false, hoursRemaining: 1 },
      })
      .mockResolvedValueOnce({
        rateLimit: { canRun: true, hoursRemaining: 0 },
      })

    renderHook(() => usePersonalityLastSync())

    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(30_000)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(90_000)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(2)
  })

  it("recovers job status and rate limit polling after an initial transient 503", async () => {
    vi.useFakeTimers()
    mocks.fetchDittoAPIOrThrow
      .mockRejectedValueOnce(new DittoHTTPError(503, "HTTP 503: Unavailable"))
      .mockResolvedValueOnce({
        status: { userId: "user-1", status: "completed" },
      })

    renderHook(() => usePersonalityJobStatus())

    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(5_000)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(20_000)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(2)

    cleanup()
    mocks.fetchDittoAPIOrThrow.mockReset()
    mocks.fetchDittoAPIOrThrow
      .mockRejectedValueOnce(new DittoHTTPError(503, "HTTP 503: Unavailable"))
      .mockResolvedValueOnce({
        rateLimit: { canRun: true, hoursRemaining: 0 },
      })

    renderHook(() => usePersonalityLastSync())

    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(30_000)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(90_000)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(2)
  })
})
