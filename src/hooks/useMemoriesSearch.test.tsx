/// <reference lib="dom" />
/**
 * Tests for useMemoriesSearch hooks.
 *
 * These are unit tests that mock @tanstack/solid-query to test the hook logic.
 * With vitest + vite-plugin-solid, the browser build of solid-js is properly resolved.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

// ============================================================================
// Mock Data
// ============================================================================

const mockUser = {
  uid: "test-user-123",
  email: "test@example.com",
}

// Full response format with Memory objects and details
const mockFullResponse = {
  memories: [
    {
      id: "pair-1",
      input: [{ type: "text" as const, content: "User question" }],
      output: [{ type: "text" as const, content: "Assistant response" }],
      timestamp: new Date("2024-01-01"),
      children: [],
      score: 1,
      vector_distance: 0,
      depth: 1,
    },
  ],
  details: {
    "pair-1": {
      id: "pair-1",
      firestorePairId: "pair-1",
      title: "Test Memory",
      description: "A test memory",
      timestamp: "2024-01-01T00:00:00Z",
      subjects: [
        {
          id: "subj-1",
          subjectText: "React",
          pairCount: 1,
          isKeySubject: true,
        },
      ],
    },
  },
}

// ============================================================================
// Hoisted mocks - vi.hoisted runs before vi.mock hoisting
// ============================================================================

const { mocks, queryState } = vi.hoisted(() => {
  const mocks = {
    searchMemoriesWithDetails: vi.fn(() =>
      Promise.resolve({
        ok: {
          memories: [] as Array<{
            id: string
            input: Array<{ type: "text"; content: string }>
            output: Array<{ type: "text"; content: string }>
            timestamp: Date
            children: unknown[]
            score: number
            vector_distance: number
            depth: number
          }>,
          details: {} as Record<
            string,
            {
              id: string
              firestorePairId?: string
              title?: string | null
              description?: string | null
              timestamp: string | null
              subjects: Array<{
                id: string
                subjectText: string
                pairCount: number
                isKeySubject: boolean
              }>
            }
          >,
        },
      })
    ),
    useAuth: vi.fn(
      (): { user: () => { uid: string; email: string } | null } => ({
        user: () => ({ uid: "test-user-123", email: "test@example.com" }),
      })
    ),
  }

  const queryState = {
    lastConfig: null as {
      queryKey: unknown[]
      queryFn: () => Promise<unknown>
      enabled: boolean
      staleTime: number
      gcTime: number
    } | null,
    data: null as unknown,
    loading: false,
    error: null as Error | null,
  }

  return { mocks, queryState }
})

vi.mock("@/api/memories", () => ({
  searchMemoriesWithDetails: mocks.searchMemoriesWithDetails,
}))

vi.mock("./useAuth", () => ({
  useAuth: mocks.useAuth,
}))

// Mock solid-query
vi.mock("@tanstack/solid-query", () => ({
  useQuery: (
    configFn: () => {
      queryKey: unknown[]
      queryFn: () => Promise<unknown>
      enabled: boolean
      staleTime: number
      gcTime: number
    }
  ) => {
    const config = configFn()
    queryState.lastConfig = config

    if (config.enabled) {
      config
        .queryFn()
        .then((data) => {
          queryState.data = data
          queryState.loading = false
        })
        .catch((err) => {
          queryState.error = err
          queryState.loading = false
        })
    }

    return {
      get data() {
        return queryState.data
      },
      get isLoading() {
        return queryState.loading
      },
      get isError() {
        return queryState.error !== null
      },
      get isFetching() {
        return queryState.loading
      },
      get error() {
        return queryState.error
      },
      refetch: vi.fn(() => {
        if (queryState.lastConfig) {
          return queryState.lastConfig.queryFn()
        }
        return Promise.resolve(null)
      }),
    }
  },
  QueryClient: class {
    defaultOptions = {}
  },
  QueryClientProvider: ({ children }: { children: unknown }) => children,
}))

// ============================================================================
// Imports (after mocks are registered)
// ============================================================================

import { memoriesKeys, useSearchMemoriesWithDetails } from "./useMemoriesSearch"

// ============================================================================
// Tests
// ============================================================================

describe("memoriesKeys", () => {
  it("generates correct search key", () => {
    const key = memoriesKeys.search("user-123", ["query1", "query2"])
    expect(key).toEqual(["memories", "search", "user-123", "query1|query2"])
  })

  it("sorts queries for consistent keys", () => {
    const key1 = memoriesKeys.search("user", ["b", "a"])
    const key2 = memoriesKeys.search("user", ["a", "b"])
    expect(key1).toEqual(key2)
  })
})

describe("useSearchMemoriesWithDetails", () => {
  beforeEach(() => {
    mocks.searchMemoriesWithDetails.mockClear()
    mocks.useAuth.mockReturnValue({ user: () => mockUser })
    queryState.lastConfig = null
    queryState.data = null
    queryState.loading = false
    queryState.error = null
  })

  it("configures query with default queries", () => {
    useSearchMemoriesWithDetails(["test"])

    expect(queryState.lastConfig).not.toBeNull()
    expect(queryState.lastConfig!.enabled).toBe(true)
  })

  it("disables query when no queries provided", () => {
    useSearchMemoriesWithDetails()

    expect(queryState.lastConfig).not.toBeNull()
    expect(queryState.lastConfig!.enabled).toBe(false)
  })

  it("disables query when user is not authenticated", () => {
    mocks.useAuth.mockReturnValue({ user: () => null })

    useSearchMemoriesWithDetails(["test"])

    expect(queryState.lastConfig).not.toBeNull()
    expect(queryState.lastConfig!.enabled).toBe(false)
  })

  it("calls searchMemoriesWithDetails with correct parameters", async () => {
    mocks.searchMemoriesWithDetails.mockResolvedValueOnce({
      ok: mockFullResponse,
    })

    useSearchMemoriesWithDetails(["react"])

    await queryState.lastConfig!.queryFn()

    expect(mocks.searchMemoriesWithDetails).toHaveBeenCalledWith(
      "test-user-123",
      ["react"]
    )
  })

  it("provides search and reset functions", () => {
    const result = useSearchMemoriesWithDetails()

    expect(typeof result.search).toBe("function")
    expect(typeof result.reset).toBe("function")
    expect(result.searchTerm).toBe("")
  })

  it("sets correct staleTime and gcTime", () => {
    useSearchMemoriesWithDetails(["test"])

    expect(queryState.lastConfig!.staleTime).toBe(1000 * 60 * 60) // 1 hour
    expect(queryState.lastConfig!.gcTime).toBe(1000 * 60 * 60) // 1 hour
  })
})
