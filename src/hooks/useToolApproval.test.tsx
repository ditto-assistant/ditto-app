/// <reference lib="dom" />
import { cleanup, render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  fetchDittoAPIOrThrow: vi.fn<() => Promise<unknown>>(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: mocks.fetchDittoAPIOrThrow,
}))

vi.mock("@/lib/chatCardState", () => ({
  hydratedCardState: () => undefined,
  toolApprovalCardKey: (id: string) => `tool-approval:${id}`,
}))

import { useToolApproval } from "./useToolApproval"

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

describe("useToolApproval polling and focus guards", () => {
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

  it("stops applying recovery polling and window-focus refetches after a 404", async () => {
    vi.useFakeTimers()
    mocks.fetchDittoAPIOrThrow
      .mockResolvedValueOnce({ id: "ap-1", status: "applying" })
      .mockRejectedValue(new DittoHTTPError(404, "HTTP 404: Not Found"))

    renderHook(() => useToolApproval(() => "ap-1"))

    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(2_000)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(20_000)
    window.dispatchEvent(new Event("focus"))
    await vi.advanceTimersByTimeAsync(5_000)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(2)
  })
})
