import { flush } from "solid-js"
import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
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
  }
})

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
    mocks.queryClient.invalidateQueries.mockReset()
  })

  afterEach(() => {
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
})
