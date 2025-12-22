/// <reference lib="dom" />
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test"
import { act, renderHook } from "@testing-library/react"
import { useMediaQuery } from "./useMediaQuery"

// ============================================================================
// Test Utilities
// ============================================================================

function createMockMatchMedia(initialMatches: boolean) {
  const listeners: Array<() => void> = []
  let matches = initialMatches

  const mockMediaQuery = {
    get matches() {
      return matches
    },
    media: "",
    onchange: null,
    addListener: mock(() => {}), // deprecated but may be called
    removeListener: mock(() => {}), // deprecated but may be called
    addEventListener: mock((event: string, callback: () => void) => {
      if (event === "change") {
        listeners.push(callback)
      }
    }),
    removeEventListener: mock((event: string, callback: () => void) => {
      if (event === "change") {
        const index = listeners.indexOf(callback)
        if (index > -1) {
          listeners.splice(index, 1)
        }
      }
    }),
    dispatchEvent: mock(() => true),
    // Helper to trigger change events
    triggerChange: (newMatches: boolean) => {
      matches = newMatches
      listeners.forEach((listener) => listener())
    },
    // Helper to get current matches
    getMatches: () => matches,
  }

  return mockMediaQuery
}

// ============================================================================
// Tests
// ============================================================================

describe("useMediaQuery", () => {
  let mockMediaQuery: ReturnType<typeof createMockMatchMedia>

  beforeEach(() => {
    // Create fresh mock
    mockMediaQuery = createMockMatchMedia(false)

    // Mock window.matchMedia (happy-dom doesn't provide this)
    // Use writable and configurable to allow overwriting
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: mock((query: string) => {
        return mockMediaQuery as MediaQueryList
      }),
    })
  })

  describe("initial state", () => {
    it("returns initial matches value when media query matches", () => {
      mockMediaQuery = createMockMatchMedia(true)
      Object.defineProperty(window, "matchMedia", {
        writable: true,
        configurable: true,
        value: mock(() => mockMediaQuery as MediaQueryList),
      })

      const { result } = renderHook(() => useMediaQuery("(min-width: 768px)"))

      expect(result.current).toBe(true)
    })

    it("returns false when media query does not match initially", () => {
      mockMediaQuery = createMockMatchMedia(false)

      const { result } = renderHook(() => useMediaQuery("(min-width: 768px)"))

      expect(result.current).toBe(false)
    })
  })

  describe("media query changes", () => {
    it("updates when media query changes from false to true", () => {
      mockMediaQuery = createMockMatchMedia(false)

      const { result } = renderHook(() => useMediaQuery("(min-width: 768px)"))

      expect(result.current).toBe(false)

      act(() => {
        mockMediaQuery.triggerChange(true)
      })

      expect(result.current).toBe(true)
    })

    it("updates when media query changes from true to false", () => {
      mockMediaQuery = createMockMatchMedia(true)

      const { result } = renderHook(() => useMediaQuery("(min-width: 768px)"))

      expect(result.current).toBe(true)

      act(() => {
        mockMediaQuery.triggerChange(false)
      })

      expect(result.current).toBe(false)
    })

    it("handles multiple change events", () => {
      mockMediaQuery = createMockMatchMedia(false)

      const { result } = renderHook(() => useMediaQuery("(min-width: 768px)"))

      expect(result.current).toBe(false)

      act(() => {
        mockMediaQuery.triggerChange(true)
      })
      expect(result.current).toBe(true)

      act(() => {
        mockMediaQuery.triggerChange(false)
      })
      expect(result.current).toBe(false)

      act(() => {
        mockMediaQuery.triggerChange(true)
      })
      expect(result.current).toBe(true)
    })
  })

  describe("event listener management", () => {
    it("adds event listener on mount", () => {
      mockMediaQuery = createMockMatchMedia(false)

      renderHook(() => useMediaQuery("(min-width: 768px)"))

      expect(mockMediaQuery.addEventListener).toHaveBeenCalledWith(
        "change",
        expect.any(Function)
      )
    })

    it("removes event listener on unmount", () => {
      mockMediaQuery = createMockMatchMedia(false)

      const { unmount } = renderHook(() => useMediaQuery("(min-width: 768px)"))

      const addCallCount = mockMediaQuery.addEventListener.mock.calls.length

      unmount()

      expect(mockMediaQuery.removeEventListener).toHaveBeenCalledTimes(
        addCallCount
      )
      expect(mockMediaQuery.removeEventListener).toHaveBeenCalledWith(
        "change",
        expect.any(Function)
      )
    })

    it("removes old listener and adds new one when query changes", () => {
      mockMediaQuery = createMockMatchMedia(false)

      const { rerender } = renderHook(({ query }) => useMediaQuery(query), {
        initialProps: { query: "(min-width: 768px)" },
      })

      const initialAddCalls = mockMediaQuery.addEventListener.mock.calls.length

      rerender({ query: "(max-width: 1024px)" })

      // Should have removed old listener and added new one
      expect(mockMediaQuery.removeEventListener).toHaveBeenCalledTimes(
        initialAddCalls
      )
      expect(mockMediaQuery.addEventListener.mock.calls.length).toBeGreaterThan(
        initialAddCalls
      )
    })
  })

  describe("different queries", () => {
    it("handles different media query strings", () => {
      const queries = [
        "(min-width: 768px)",
        "(max-width: 1024px)",
        "(prefers-color-scheme: dark)",
        "(orientation: landscape)",
      ]

      queries.forEach((query) => {
        mockMediaQuery = createMockMatchMedia(true)

        const { result } = renderHook(() => useMediaQuery(query))

        expect(window.matchMedia).toHaveBeenCalledWith(query)
        expect(result.current).toBe(true)
      })
    })
  })
})
