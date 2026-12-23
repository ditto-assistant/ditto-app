import { flush } from "solid-js"
import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import { useInsightReport } from "./useInsightReport"

const mocks = vi.hoisted(() => {
  const queryState = {
    data: undefined as unknown,
    isLoading: false,
    isPending: true,
    isFetching: false,
    error: null as Error | null,
    throwOnDataRead: false,
  }

  return {
    queryState,
    query: {
      get data() {
        if (queryState.throwOnDataRead) {
          throw new Error("pending data read")
        }
        return queryState.data
      },
      get isLoading() {
        return queryState.isLoading
      },
      get isPending() {
        return queryState.isPending
      },
      get isFetching() {
        return queryState.isFetching
      },
      get error() {
        return queryState.error
      },
      refetch: vi.fn(),
    },
    queryClient: {
      getQueryData: vi.fn(),
      setQueryData: vi.fn(),
      invalidateQueries: vi.fn(),
    },
    generateInsight: vi.fn(),
    getInsight: vi.fn(),
    getLatestInsight: vi.fn(),
    notify: vi.fn(),
  }
})

vi.mock("@/lib/notify", () => ({
  notify: mocks.notify,
}))

vi.mock("@tanstack/solid-query", () => ({
  useQuery: () => mocks.query,
  useQueryClient: () => mocks.queryClient,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "kg-1",
}))

vi.mock("@/api/insights", () => ({
  DAILY_ON_DEMAND_INSIGHT_LIMIT: 3,
  generateInsight: mocks.generateInsight,
  getInsight: mocks.getInsight,
  getLatestInsight: mocks.getLatestInsight,
}))

describe("useInsightReport", () => {
  beforeEach(() => {
    mocks.queryState.data = undefined
    mocks.queryState.isLoading = false
    mocks.queryState.isPending = true
    mocks.queryState.isFetching = false
    mocks.queryState.error = null
    mocks.queryState.throwOnDataRead = false
    mocks.query.refetch.mockReset()
    mocks.queryClient.setQueryData.mockReset()
    mocks.queryClient.getQueryData.mockReset()
    mocks.queryClient.invalidateQueries.mockReset()
    mocks.generateInsight.mockReset()
    mocks.getInsight.mockReset()
    mocks.notify.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  function renderReport() {
    let report!: ReturnType<typeof useInsightReport>

    const Harness = () => {
      report = useInsightReport()
      return null
    }

    render(() => <Harness />)

    return () => report
  }

  it("returns null without reading idle-pending report data", () => {
    mocks.queryState.throwOnDataRead = true

    const report = renderReport()

    flush()
    expect(report().report()).toBeNull()
    flush()
    expect(report().isLoading()).toBe(true)
  })

  it("stops polling on terminal error during generate and clears the pending cache stub without restoring a pending prior report", async () => {
    vi.useFakeTimers()
    const pendingImportReport = { id: "rep-import", status: "pending" }
    const pendingReport = { id: "rep-1", status: "pending" }
    let cached: unknown = pendingImportReport
    mocks.queryClient.getQueryData.mockImplementation(() => cached)
    mocks.queryClient.setQueryData.mockImplementation(
      (_key: unknown, value: unknown) => {
        cached = value
      }
    )
    mocks.generateInsight.mockResolvedValue({ ok: pendingReport })
    mocks.getInsight.mockResolvedValue({
      err: new DittoHTTPError(403, "HTTP 403: Forbidden"),
    })

    const report = renderReport()
    const promise = report().generate()
    await vi.advanceTimersByTimeAsync(2_500)
    const outcome = await promise

    expect(outcome).toBeNull()
    expect(mocks.getInsight).toHaveBeenCalledTimes(1)
    expect(cached).toBeNull()
    expect(mocks.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "insight:rep-1:failed",
        severity: "critical",
        title: "Couldn't generate insights",
      })
    )
  })

  it("reports slow generation on timeout and keeps the pending report", async () => {
    vi.useFakeTimers()
    const pendingReport = { id: "rep-slow", status: "pending" }
    let cached: unknown = null
    mocks.queryClient.getQueryData.mockImplementation(() => cached)
    mocks.queryClient.setQueryData.mockImplementation(
      (_key: unknown, value: unknown) => {
        cached = value
      }
    )
    mocks.generateInsight.mockResolvedValue({ ok: pendingReport })
    mocks.getInsight.mockResolvedValue({ ok: pendingReport })

    const report = renderReport()
    const promise = report().generate()
    await vi.advanceTimersByTimeAsync(6 * 60 * 1000)
    const outcome = await promise

    expect(outcome).toEqual(pendingReport)
    expect(cached).toEqual(pendingReport)
    expect(mocks.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "insight:rep-slow:slow",
        severity: "warning",
      })
    )
  })
})
