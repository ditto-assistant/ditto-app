import { flush } from "solid-js"
import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useInsightRateLimit } from "./useInsightRateLimit"

const mocks = vi.hoisted(() => {
  const queryState = {
    data: undefined as unknown,
    isLoading: false,
    isPending: true,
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
    },
    listInsights: vi.fn(),
  }
})

vi.mock("@tanstack/solid-query", () => ({
  useQuery: () => mocks.query,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
  }),
}))

vi.mock("@/api/insights", () => ({
  DAILY_ON_DEMAND_INSIGHT_LIMIT: 3,
  insightRateLimitStatus: vi.fn(),
  listInsights: mocks.listInsights,
}))

describe("useInsightRateLimit", () => {
  beforeEach(() => {
    mocks.queryState.data = undefined
    mocks.queryState.isLoading = false
    mocks.queryState.isPending = true
    mocks.queryState.throwOnDataRead = false
    mocks.listInsights.mockReset()
  })

  afterEach(() => {
    cleanup()
  })

  function renderRateLimit() {
    let rateLimit!: ReturnType<typeof useInsightRateLimit>

    const Harness = () => {
      rateLimit = useInsightRateLimit()
      return null
    }

    render(() => <Harness />)

    return () => rateLimit
  }

  it("returns the empty status without reading idle-pending query data", () => {
    mocks.queryState.throwOnDataRead = true

    const rateLimit = renderRateLimit()

    flush()
    expect(rateLimit().status()).toEqual({
      used: 0,
      remaining: 3,
      limited: false,
    })
    flush()
    expect(rateLimit().isLoading()).toBe(true)
  })
})
