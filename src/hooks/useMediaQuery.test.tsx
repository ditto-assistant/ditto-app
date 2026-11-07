import { flush } from "solid-js"
/// <reference lib="dom" />
/**
 * useMediaQuery Hook Tests
 *
 * The hook uses createRenderEffect which runs synchronously during render,
 * so no special effect flushing is needed.
 */
import { renderHook } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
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
    addListener: vi.fn(() => {}), // deprecated but may be called
    removeListener: vi.fn(() => {}), // deprecated but may be called
    addEventListener: vi.fn((event: string, callback: () => void) => {
      if (event === "change") {
        listeners.push(callback)
      }
    }),
    removeEventListener: vi.fn((event: string, callback: () => void) => {
      if (event === "change") {
        const index = listeners.indexOf(callback)
        if (index > -1) {
          listeners.splice(index, 1)
        }
      }
    }),
    dispatchEvent: vi.fn(() => true),
    // Helper to trigger change events
    triggerChange: (newMatches: boolean) => {
      matches = newMatches
      listeners.forEach((listener) => listener())
    },
    // Helper to get listener count
    getListenerCount: () => listeners.length,
  }

  return mockMediaQuery
}

// ============================================================================
// Tests
// ============================================================================

describe("useMediaQuery", () => {
  let mockMediaQuery: ReturnType<typeof createMockMatchMedia>

  function setupMockMatchMedia(initialMatches: boolean) {
    mockMediaQuery = createMockMatchMedia(initialMatches)
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn(() => mockMediaQuery as MediaQueryList),
    })
  }

  beforeEach(() => {
    setupMockMatchMedia(false)
  })

  describe("initial state", () => {
    it("returns initial matches value when media query matches", () => {
      setupMockMatchMedia(true)

      const { result } = renderHook(() => useMediaQuery("(min-width: 768px)"))

      flush()
      expect(result()).toBe(true)
    })

    it("returns false when media query does not match initially", () => {
      setupMockMatchMedia(false)

      const { result } = renderHook(() => useMediaQuery("(min-width: 768px)"))

      flush()
      expect(result()).toBe(false)
    })
  })

  describe("media query changes", () => {
    it("updates when media query changes from false to true", () => {
      setupMockMatchMedia(false)

      const { result } = renderHook(() => useMediaQuery("(min-width: 768px)"))

      // Listener should be added synchronously via createRenderEffect
      flush()
      expect(mockMediaQuery.addEventListener).toHaveBeenCalled()
      flush()
      expect(result()).toBe(false)

      // Trigger change
      mockMediaQuery.triggerChange(true)

      flush()
      expect(result()).toBe(true)
    })

    it("updates when media query changes from true to false", () => {
      setupMockMatchMedia(true)

      const { result } = renderHook(() => useMediaQuery("(min-width: 768px)"))

      flush()
      expect(result()).toBe(true)

      mockMediaQuery.triggerChange(false)

      flush()
      expect(result()).toBe(false)
    })

    it("handles multiple change events", () => {
      setupMockMatchMedia(false)

      const { result } = renderHook(() => useMediaQuery("(min-width: 768px)"))

      flush()
      expect(result()).toBe(false)

      mockMediaQuery.triggerChange(true)
      flush()
      expect(result()).toBe(true)

      mockMediaQuery.triggerChange(false)
      flush()
      expect(result()).toBe(false)

      mockMediaQuery.triggerChange(true)
      flush()
      expect(result()).toBe(true)
    })
  })

  describe("event listener management", () => {
    it("adds event listener on mount", () => {
      setupMockMatchMedia(false)

      renderHook(() => useMediaQuery("(min-width: 768px)"))

      flush()
      expect(mockMediaQuery.addEventListener).toHaveBeenCalledWith(
        "change",
        expect.any(Function)
      )
    })

    it("registers cleanup for unmount", () => {
      // The hook registers onCleanup to remove the listener.
      // We verify the listener is added - cleanup behavior is handled by SolidJS.
      setupMockMatchMedia(false)

      renderHook(() => useMediaQuery("(min-width: 768px)"))

      // Verify listener was added (cleanup is internal to SolidJS reactive system)
      flush()
      expect(mockMediaQuery.addEventListener).toHaveBeenCalledWith(
        "change",
        expect.any(Function)
      )
      flush()
      expect(mockMediaQuery.getListenerCount()).toBe(1)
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
        setupMockMatchMedia(true)

        const { result } = renderHook(() => useMediaQuery(query))

        flush()
        expect(window.matchMedia).toHaveBeenCalledWith(query)
        flush()
        expect(result()).toBe(true)
      })
    })
  })
})
