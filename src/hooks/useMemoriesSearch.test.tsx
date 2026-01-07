/// <reference lib="dom" />
import { beforeEach, describe, expect, it, mock } from "bun:test"
import type { ComprehensivePairDetails } from "@/api/kg"
import type { Memory } from "@/api/memories"
import type { Result } from "@/types/common"

// ============================================================================
// Test-specific mocks (API and auth)
// Firebase mocks are registered in test-setup.ts via bunfig.toml preload
// ============================================================================

// Create mock functions
const mockSearchMemories = mock<() => Promise<Result<Memory[]>>>(() =>
  Promise.resolve({ ok: [] as Memory[] })
)
const mockGetComprehensivePairDetails = mock(() =>
  Promise.resolve({ ok: {} as Record<string, ComprehensivePairDetails> })
)

const mockUser = {
  uid: "test-user-123",
  email: "test@example.com",
}

const mockUseAuth = mock<() => { user: typeof mockUser | null }>(() => ({
  user: mockUser,
}))

// Mock API modules
mock.module("@/api/memories", () => ({
  searchMemories: mockSearchMemories,
}))

mock.module("@/api/kg", () => ({
  getComprehensivePairDetails: mockGetComprehensivePairDetails,
}))

mock.module("./useAuth", () => ({
  useAuth: mockUseAuth,
}))

// ============================================================================
// Imports (after mocks are registered)
// ============================================================================

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { JSX.Element } from "solid-js"

import {
  createMemoriesSearch,
  usePairDetails,
  useSearchMemoriesWithDetails,
  useTopSubjectsMemories,
} from "./createMemoriesSearch"

// ============================================================================
// Test Utilities
// ============================================================================

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: 0,
      },
    },
  })

  const TestWrapper = ({ children }: { children: JSX.Element }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  return TestWrapper
}

// ============================================================================
// Tests
// ============================================================================

describe("createMemoriesSearch", () => {
  beforeEach(() => {
    mockSearchMemories.mockClear()
    mockGetComprehensivePairDetails.mockClear()
    mockUseAuth.mockReturnValue({ user: mockUser })
  })

  describe("basic functionality", () => {
    it("searches memories with a single query", async () => {
      const mockMemories: Memory[] = [
        {
          id: "pair-1",
          score: 0.95,
          prompt: "What is React?",
          response: "React is a JavaScript library",
          timestamp: new Date(),
          vector_distance: 0.1,
          depth: 0,
        },
      ]

      mockSearchMemories.mockResolvedValueOnce({ ok: mockMemories })

      const { result } = renderHook(() => createMemoriesSearch(["react"]), {
        wrapper: createWrapper(),
      })

      await waitFor(() => expect(result.current.isLoading).toBe(false))

      expect(mockSearchMemories).toHaveBeenCalledTimes(1)
      expect(mockSearchMemories).toHaveBeenCalledWith(
        "test-user-123",
        ["react"],
        { stripImages: false, alreadyFoundPairIDs: [] }
      )
      expect(result.current.memories).toEqual(mockMemories)
      expect(result.current.isError).toBe(false)
    })

    it("handles empty query array", async () => {
      const { result } = renderHook(() => createMemoriesSearch([]), {
        wrapper: createWrapper(),
      })

      await waitFor(() => expect(result.current.isLoading).toBe(false))

      expect(mockSearchMemories).not.toHaveBeenCalled()
      expect(result.current.memories).toEqual([])
    })

    it("does not search when user is not authenticated", async () => {
      mockUseAuth.mockReturnValueOnce({ user: null as null })

      const { result } = renderHook(() => createMemoriesSearch(["test"]), {
        wrapper: createWrapper(),
      })

      await waitFor(() => expect(result.current.isLoading).toBe(false))

      expect(mockSearchMemories).not.toHaveBeenCalled()
      expect(result.current.memories).toEqual([])
    })
  })

  describe("options", () => {
    it("passes stripImages option", async () => {
      mockSearchMemories.mockResolvedValueOnce({ ok: [] })

      const { result } = renderHook(
        () => createMemoriesSearch(["test"], { stripImages: true }),
        { wrapper: createWrapper() }
      )

      await waitFor(() => expect(result.current.isLoading).toBe(false))

      expect(mockSearchMemories).toHaveBeenCalledWith(
        "test-user-123",
        ["test"],
        { stripImages: true, alreadyFoundPairIDs: [] }
      )
    })

    it("passes alreadyFoundPairIDs option", async () => {
      mockSearchMemories.mockResolvedValueOnce({ ok: [] })

      const { result } = renderHook(
        () =>
          createMemoriesSearch(["test"], {
            alreadyFoundPairIDs: ["pair-1", "pair-2"],
          }),
        { wrapper: createWrapper() }
      )

      await waitFor(() => expect(result.current.isLoading).toBe(false))

      expect(mockSearchMemories).toHaveBeenCalledWith(
        "test-user-123",
        ["test"],
        { stripImages: false, alreadyFoundPairIDs: ["pair-1", "pair-2"] }
      )
    })

    it("respects enabled option", async () => {
      const { result } = renderHook(
        () => createMemoriesSearch(["test"], { enabled: false }),
        { wrapper: createWrapper() }
      )

      await waitFor(() => expect(result.current.isLoading).toBe(false))

      expect(mockSearchMemories).not.toHaveBeenCalled()
    })
  })

  describe("error handling", () => {
    it("handles API errors", async () => {
      mockSearchMemories.mockResolvedValueOnce({
        err: "Network error occurred",
      } as { err: string })

      const { result } = renderHook(() => createMemoriesSearch(["test"]), {
        wrapper: createWrapper(),
      })

      await waitFor(() => expect(result.current.isError).toBe(true))

      expect(result.current.error).toBe("Network error occurred")
      expect(result.current.memories).toEqual([])
    })
  })

  describe("refetch", () => {
    it("refetches when refetch is called", async () => {
      mockSearchMemories.mockResolvedValue({ ok: [] })

      const { result } = renderHook(() => createMemoriesSearch(["test"]), {
        wrapper: createWrapper(),
      })

      await waitFor(() => expect(result.current.isLoading).toBe(false))
      expect(mockSearchMemories).toHaveBeenCalledTimes(1)

      act(() => {
        result.current.refetch()
      })

      await waitFor(() => expect(mockSearchMemories).toHaveBeenCalledTimes(2))
    })
  })
})

describe("usePairDetails", () => {
  beforeEach(() => {
    mockGetComprehensivePairDetails.mockClear()
  })

  it("fetches pair details for given IDs", async () => {
    const mockDetails: Record<string, ComprehensivePairDetails> = {
      "pair-1": {
        id: "pair-1",
        title: "Memory Pair",
        description: "",
        timestamp: null,
        timestamp_formatted: "",
        subjects: [],
      },
    }

    mockGetComprehensivePairDetails.mockResolvedValueOnce({ ok: mockDetails })

    const { result } = renderHook(() => usePairDetails(["pair-1", "pair-2"]), {
      wrapper: createWrapper(),
    })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(mockGetComprehensivePairDetails).toHaveBeenCalledWith({
      pairIDs: ["pair-1", "pair-2"],
    })
    expect(result.current.pairDetails).toEqual(mockDetails)
  })

  it("returns empty object for empty pairIDs", async () => {
    const { result } = renderHook(() => usePairDetails([]), {
      wrapper: createWrapper(),
    })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(mockGetComprehensivePairDetails).not.toHaveBeenCalled()
    expect(result.current.pairDetails).toEqual({})
  })
})

describe("useSearchMemoriesWithDetails", () => {
  beforeEach(() => {
    mockSearchMemories.mockClear()
    mockGetComprehensivePairDetails.mockClear()
  })

  it("searches memories and fetches their details", async () => {
    const mockMemories: Memory[] = [
      {
        id: "pair-1",
        score: 0.95,
        prompt: "Test",
        response: "Response",
        timestamp: new Date(),
        vector_distance: 0.1,
        depth: 0,
      },
    ]

    const mockDetails: Record<string, ComprehensivePairDetails> = {
      "pair-1": {
        id: "pair-1",
        title: "Memory Pair",
        description: "",
        timestamp: null,
        timestamp_formatted: "",
        subjects: [],
      },
    }

    mockSearchMemories.mockResolvedValueOnce({ ok: mockMemories })
    mockGetComprehensivePairDetails.mockResolvedValueOnce({ ok: mockDetails })

    const { result } = renderHook(
      () => useSearchMemoriesWithDetails(["test"]),
      { wrapper: createWrapper() }
    )

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.data).toEqual({
      memories: mockMemories,
      pairDetails: mockDetails,
    })
    expect(mockSearchMemories).toHaveBeenCalled()
    expect(mockGetComprehensivePairDetails).toHaveBeenCalledWith({
      pairIDs: ["pair-1"],
    })
  })

  it("allows programmatic search", async () => {
    mockSearchMemories.mockResolvedValue({ ok: [] })

    const { result } = renderHook(() => useSearchMemoriesWithDetails(), {
      wrapper: createWrapper(),
    })

    expect(result.current.searchTerm).toBe("")

    act(() => {
      result.current.search("new query")
    })

    await waitFor(() => expect(result.current.searchTerm).toBe("new query"))
    expect(mockSearchMemories).toHaveBeenCalledWith(
      "test-user-123",
      ["new query"],
      { stripImages: false }
    )
  })

  it("handles nested memory children when collecting pair IDs", async () => {
    const mockMemories: Memory[] = [
      {
        id: "pair-1",
        score: 0.95,
        prompt: "Parent",
        response: "Response",
        timestamp: new Date(),
        vector_distance: 0.1,
        depth: 0,
        children: [
          {
            id: "pair-2",
            score: 0.9,
            prompt: "Child",
            response: "Child Response",
            timestamp: new Date(),
            vector_distance: 0.2,
            depth: 1,
          },
        ],
      },
    ]

    mockSearchMemories.mockResolvedValueOnce({ ok: mockMemories })
    mockGetComprehensivePairDetails.mockResolvedValueOnce({
      ok: {} as Record<string, ComprehensivePairDetails>,
    })

    const { result } = renderHook(
      () => useSearchMemoriesWithDetails(["test"]),
      { wrapper: createWrapper() }
    )

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    // Should collect both parent and child IDs
    expect(mockGetComprehensivePairDetails).toHaveBeenCalledWith({
      pairIDs: expect.arrayContaining(["pair-1", "pair-2"]),
    })
  })
})

describe("useTopSubjectsMemories", () => {
  beforeEach(() => {
    mockSearchMemories.mockClear()
    mockGetComprehensivePairDetails.mockClear()
  })

  it("batches searches for multiple subjects", async () => {
    const mockMemories: Memory[] = [
      {
        id: "pair-1",
        score: 0.95,
        prompt: "Subject 1",
        response: "Response",
        timestamp: new Date(),
        vector_distance: 0.1,
        depth: 0,
      },
    ]

    mockSearchMemories.mockResolvedValueOnce({ ok: mockMemories })
    mockGetComprehensivePairDetails.mockResolvedValueOnce({
      ok: {} as Record<string, ComprehensivePairDetails>,
    })

    const { result } = renderHook(
      () => useTopSubjectsMemories(["subject1", "subject2", "subject3"]),
      { wrapper: createWrapper() }
    )

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(mockSearchMemories).toHaveBeenCalledWith(
      "test-user-123",
      ["subject1", "subject2", "subject3"],
      { stripImages: false }
    )
  })

  it("performs fallback search when results are insufficient", async () => {
    const initialMemories: Memory[] = [
      {
        id: "pair-1",
        score: 0.95,
        prompt: "Test",
        response: "Response",
        timestamp: new Date(),
        vector_distance: 0.1,
        depth: 0,
      },
    ]

    const fallbackMemories: Memory[] = [
      {
        id: "pair-2",
        score: 0.9,
        prompt: "Fallback",
        response: "Fallback Response",
        timestamp: new Date(),
        vector_distance: 0.15,
        depth: 0,
      },
    ]

    mockSearchMemories
      .mockResolvedValueOnce({ ok: initialMemories })
      .mockResolvedValueOnce({ ok: fallbackMemories })

    mockGetComprehensivePairDetails.mockResolvedValueOnce({
      ok: {} as Record<string, ComprehensivePairDetails>,
    })

    const { result } = renderHook(
      () =>
        useTopSubjectsMemories(
          ["subject1"],
          "fallback prompt for more results"
        ),
      { wrapper: createWrapper() }
    )

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    // Should call search twice: initial + fallback
    expect(mockSearchMemories).toHaveBeenCalledTimes(2)
    expect(mockSearchMemories).toHaveBeenNthCalledWith(
      2,
      "test-user-123",
      ["fallback prompt for more results"],
      {
        stripImages: false,
        alreadyFoundPairIDs: ["pair-1"],
      }
    )

    // Should include both initial and fallback memories
    expect(result.current.data?.memories).toHaveLength(2)
  })
})
