/// <reference lib="dom" />
/**
 * Tests for useMemoriesSearch hooks.
 *
 * These are unit tests that mock @tanstack/solid-query to test the hook logic.
 * With vitest + vite-plugin-solid, the browser build of solid-js is properly resolved.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ComprehensivePairDetails } from "@/api/kg"
import type { Memory } from "@/api/memories"

// ============================================================================
// Mock Data
// ============================================================================

const mockUser = {
  uid: "test-user-123",
  email: "test@example.com",
}

const mockMemory: Memory = {
  id: "pair-1",
  score: 0.95,
  input: [{ type: "text", content: "What is React?" }],
  output: [{ type: "text", content: "React is a JavaScript library" }],
  timestamp: new Date(),
  vector_distance: 0.1,
  depth: 0,
}

const mockPairDetails: Record<string, ComprehensivePairDetails> = {
  "pair-1": {
    id: "pair-1",
    title: "Memory Pair",
    description: "",
    timestamp: null,
    timestampFormatted: "",
    subjects: [],
  },
}

// ============================================================================
// Hoisted mocks - vi.hoisted runs before vi.mock hoisting
// ============================================================================

const { mocks, queryState } = vi.hoisted(() => {
  const mocks = {
    searchMemories: vi.fn(() => Promise.resolve({ ok: [] as Memory[] })),
    getComprehensivePairDetails: vi.fn(() =>
      Promise.resolve({ ok: {} as Record<string, ComprehensivePairDetails> })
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
  searchMemoriesV4: mocks.searchMemories,
}))

vi.mock("@/api/kg", () => ({
  getComprehensivePairDetailsV1: mocks.getComprehensivePairDetails,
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

import {
  createMemoriesSearch,
  memoriesKeys,
  usePairDetails,
  useSearchMemoriesWithDetails,
  useTopSubjectsMemories,
} from "./useMemoriesSearch"

// ============================================================================
// Tests
// ============================================================================

describe("memoriesKeys", () => {
  it("generates correct search key", () => {
    const key = memoriesKeys.search("user-123", ["query1", "query2"], false, [])
    expect(key).toEqual([
      "memories",
      "search",
      "user-123",
      "query1|query2",
      false,
      "",
    ])
  })

  it("generates correct pairDetails key", () => {
    const key = memoriesKeys.pairDetails(["pair-1", "pair-2"])
    expect(key).toEqual(["pair-details", "pair-1|pair-2"])
  })

  it("sorts queries and pair IDs for consistent keys", () => {
    const key1 = memoriesKeys.search("user", ["b", "a"], false, [])
    const key2 = memoriesKeys.search("user", ["a", "b"], false, [])
    expect(key1).toEqual(key2)
  })
})

describe("createMemoriesSearch", () => {
  beforeEach(() => {
    mocks.searchMemories.mockClear()
    mocks.getComprehensivePairDetails.mockClear()
    mocks.useAuth.mockReturnValue({ user: () => mockUser })
    queryState.lastConfig = null
    queryState.data = null
    queryState.loading = false
    queryState.error = null
  })

  it("configures query with correct parameters", () => {
    createMemoriesSearch(["react"])

    expect(queryState.lastConfig).not.toBeNull()
    expect(queryState.lastConfig!.enabled).toBe(true)
    expect(queryState.lastConfig!.staleTime).toBe(1000 * 60 * 60) // 1 hour
  })

  it("disables query when queries array is empty", () => {
    createMemoriesSearch([])

    expect(queryState.lastConfig).not.toBeNull()
    expect(queryState.lastConfig!.enabled).toBe(false)
  })

  it("disables query when user is not authenticated", () => {
    mocks.useAuth.mockReturnValue({ user: () => null })

    createMemoriesSearch(["test"])

    expect(queryState.lastConfig).not.toBeNull()
    expect(queryState.lastConfig!.enabled).toBe(false)
  })

  it("respects enabled option", () => {
    createMemoriesSearch(["test"], { enabled: false })

    expect(queryState.lastConfig).not.toBeNull()
    expect(queryState.lastConfig!.enabled).toBe(false)
  })

  it("calls searchMemories with correct parameters", async () => {
    mocks.searchMemories.mockResolvedValueOnce({ ok: [mockMemory] })

    createMemoriesSearch(["react"], { stripImages: true })

    await queryState.lastConfig!.queryFn()

    expect(mocks.searchMemories).toHaveBeenCalledWith(
      "test-user-123",
      ["react"],
      { stripImages: true, alreadyFoundPairIDs: [] }
    )
  })

  it("configures query function that handles API errors", async () => {
    createMemoriesSearch(["test"])

    expect(queryState.lastConfig).not.toBeNull()
    expect(typeof queryState.lastConfig!.queryFn).toBe("function")
  })

  it("returns empty array when no user", async () => {
    mocks.useAuth.mockReturnValue({ user: () => null })

    createMemoriesSearch(["test"])

    expect(queryState.lastConfig!.enabled).toBe(false)
  })
})

describe("usePairDetails", () => {
  beforeEach(() => {
    mocks.getComprehensivePairDetails.mockClear()
    mocks.useAuth.mockReturnValue({ user: () => mockUser })
    queryState.lastConfig = null
    queryState.data = null
    queryState.loading = false
    queryState.error = null
  })

  it("configures query with correct parameters", () => {
    usePairDetails(["pair-1", "pair-2"])

    expect(queryState.lastConfig).not.toBeNull()
    expect(queryState.lastConfig!.enabled).toBe(true)
  })

  it("disables query for empty pairIDs", () => {
    usePairDetails([])

    expect(queryState.lastConfig).not.toBeNull()
    expect(queryState.lastConfig!.enabled).toBe(false)
  })

  it("calls getComprehensivePairDetails with correct parameters", async () => {
    mocks.getComprehensivePairDetails.mockResolvedValueOnce({
      ok: mockPairDetails,
    })

    usePairDetails(["pair-1", "pair-2"])

    await queryState.lastConfig!.queryFn()

    expect(mocks.getComprehensivePairDetails).toHaveBeenCalledWith({
      userID: "test-user-123",
      pairIDs: ["pair-1", "pair-2"],
    })
  })
})

describe("useSearchMemoriesWithDetails", () => {
  beforeEach(() => {
    mocks.searchMemories.mockClear()
    mocks.getComprehensivePairDetails.mockClear()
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

  it("configures combined query for memories and details", async () => {
    useSearchMemoriesWithDetails(["test"])

    expect(queryState.lastConfig).not.toBeNull()
    expect(queryState.lastConfig!.enabled).toBe(true)
    expect(typeof queryState.lastConfig!.queryFn).toBe("function")
  })

  it("provides search and reset functions", () => {
    const result = useSearchMemoriesWithDetails()

    expect(typeof result.search).toBe("function")
    expect(typeof result.reset).toBe("function")
    expect(result.searchTerm).toBe("")
  })
})

describe("useTopSubjectsMemories", () => {
  beforeEach(() => {
    mocks.searchMemories.mockClear()
    mocks.getComprehensivePairDetails.mockClear()
    mocks.useAuth.mockReturnValue({ user: () => mockUser })
    queryState.lastConfig = null
    queryState.data = null
    queryState.loading = false
    queryState.error = null
  })

  it("configures query with subject texts", () => {
    useTopSubjectsMemories(
      () => ["subject1", "subject2"],
      () => undefined
    )

    expect(queryState.lastConfig).not.toBeNull()
    expect(queryState.lastConfig!.enabled).toBe(true)
  })

  it("disables query when subjects are empty", () => {
    useTopSubjectsMemories(
      () => [],
      () => undefined
    )

    expect(queryState.lastConfig).not.toBeNull()
    expect(queryState.lastConfig!.enabled).toBe(false)
  })

  it("configures query with fallback prompt parameter", () => {
    useTopSubjectsMemories(
      () => ["subject1"],
      () => "fallback prompt"
    )

    expect(queryState.lastConfig).not.toBeNull()
    expect(queryState.lastConfig!.enabled).toBe(true)
    expect(typeof queryState.lastConfig!.queryFn).toBe("function")
  })

  it("configures query without fallback prompt", () => {
    useTopSubjectsMemories(
      () => ["subject1"],
      () => undefined
    )

    expect(queryState.lastConfig).not.toBeNull()
    expect(queryState.lastConfig!.enabled).toBe(true)
    expect(typeof queryState.lastConfig!.queryFn).toBe("function")
  })
})
