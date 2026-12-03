/// <reference lib="dom" />
import { cleanup, render } from "@solidjs/testing-library"
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  fetchDittoAPIOrThrow: vi.fn<() => Promise<unknown>>(),
  listAgentJobEvents: vi.fn<() => Promise<unknown>>(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
  useActiveGraphState: () => () => ({ kgID: "", ready: true }),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: mocks.fetchDittoAPIOrThrow,
}))

vi.mock("@/api/agentJobs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/agentJobs")>()
  return {
    ...actual,
    listAgentJobEvents: mocks.listAgentJobEvents,
  }
})

import { useAgentJobDetail, useAgentJobEvents } from "./useAgentJobs"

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

describe("useAgentJobs terminal error polling guards", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
  })

  afterEach(() => {
    focusManager.setFocused(undefined)
    vi.useRealTimers()
    cleanup()
    queryClient.clear()
  })

  it("stops useAgentJobDetail polling and focus refetches after a 404", async () => {
    vi.useFakeTimers()
    mocks.fetchDittoAPIOrThrow.mockRejectedValue(
      new DittoHTTPError(404, "HTTP 404: job not found")
    )

    renderHook(() => useAgentJobDetail(() => "deleted-job"))

    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(30_000)
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
  })

  it("stops useAgentJobEvents polling after a 404 even while isRunning stays true", async () => {
    vi.useFakeTimers()
    mocks.listAgentJobEvents.mockRejectedValue(
      new DittoHTTPError(404, "HTTP 404: job not found")
    )

    renderHook(() =>
      useAgentJobEvents(
        () => "deleted-job",
        () => "",
        () => true
      )
    )

    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.listAgentJobEvents).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(20_000)
    expect(mocks.listAgentJobEvents).toHaveBeenCalledTimes(1)
  })

  it("does not loop fetchNextPage when draining a full page hits a terminal 404", async () => {
    vi.useFakeTimers()
    const fullPage = Array.from({ length: 100 }, (_, index) => ({
      id: index + 1,
      jobId: "job-drain-404",
      kind: "log",
      message: `line-${index + 1}`,
      createdAt: "2026-12-01T00:00:00Z",
    }))
    mocks.listAgentJobEvents
      .mockResolvedValueOnce({ events: fullPage })
      .mockRejectedValue(new DittoHTTPError(404, "HTTP 404: job not found"))

    renderHook(() =>
      useAgentJobEvents(
        () => "job-drain-404",
        () => "",
        () => true
      )
    )

    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(20_000)
    // Page 1 (100 rows) + one next-page attempt that 404s, then stopped.
    expect(mocks.listAgentJobEvents).toHaveBeenCalledTimes(2)
  })
})
