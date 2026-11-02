import { flush } from "solid-js"
/// <reference lib="dom" />
/**
 * useScrollPreservation Hook Tests
 *
 * Tests scroll position preservation during pagination operations.
 * The hook captures scroll state before fetching, then restores viewport
 * position after content loads (accounting for new content height).
 */
import { renderHook } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useScrollPreservation } from "./useScrollPreservation"

// ============================================================================
// Test Utilities
// ============================================================================

function createMockScrollContainer() {
  const container = document.createElement("div")
  container.classList.add("test-scroll-container")

  // Mock scroll properties
  Object.defineProperty(container, "scrollHeight", {
    writable: true,
    value: 1000,
  })
  Object.defineProperty(container, "scrollTop", {
    writable: true,
    value: 0,
  })

  return container
}

// ============================================================================
// Tests
// ============================================================================

describe("useScrollPreservation", () => {
  let container: HTMLElement

  beforeEach(() => {
    container = createMockScrollContainer()
    document.body.appendChild(container)

    // Mock requestAnimationFrame to run synchronously in tests
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(
      (cb: FrameRequestCallback) => {
        cb(0)
        return 0
      }
    )
  })

  afterEach(() => {
    document.body.removeChild(container)
    vi.restoreAllMocks()
  })

  describe("initial setup", () => {
    it("returns preserveScrollPosition function", () => {
      const [isFetching] = createSignal(false)

      const { result } = renderHook(() =>
        useScrollPreservation({
          containerSelector: ".test-scroll-container",
          isFetching,
        })
      )

      flush()
      expect(result.preserveScrollPosition).toBeDefined()
      flush()
      expect(typeof result.preserveScrollPosition).toBe("function")
    })

    it("does not modify scroll position on mount", () => {
      const [isFetching] = createSignal(false)
      container.scrollTop = 100

      renderHook(() =>
        useScrollPreservation({
          containerSelector: ".test-scroll-container",
          isFetching,
        })
      )

      flush()
      expect(container.scrollTop).toBe(100)
    })
  })

  describe("scroll position preservation", () => {
    it("captures scroll position when preserveScrollPosition is called", () => {
      const [isFetching] = createSignal(false)
      container.scrollTop = 200
      ;(container as { scrollHeight: number }).scrollHeight = 1000

      const { result } = renderHook(() =>
        useScrollPreservation({
          containerSelector: ".test-scroll-container",
          isFetching,
        })
      )

      // Capture scroll state
      result.preserveScrollPosition()

      // Verify scroll state was captured (we can't directly access the internal state,
      // but we can verify by triggering restoration)
      flush()
      expect(container.scrollTop).toBe(200)
    })

    it("restores scroll position after content loads (isFetching: true -> false)", async () => {
      const [isFetching, setIsFetching] = createSignal(false)

      const { result } = renderHook(() =>
        useScrollPreservation({
          containerSelector: ".test-scroll-container",
          isFetching,
        })
      )

      // Initial state: scrolled down, scrollHeight = 1000
      container.scrollTop = 300
      ;(container as { scrollHeight: number }).scrollHeight = 1000

      // Capture scroll position before fetching
      result.preserveScrollPosition()

      // Start fetching
      setIsFetching(true)

      // Simulate new content being added (scrollHeight increases)
      flush()
      ;(container as { scrollHeight: number }).scrollHeight = 1500

      // Stop fetching - this should trigger restoration
      setIsFetching(false)
      flush()

      // Allow effects to run
      await Promise.resolve()

      // Expected: scrollTop should be adjusted by heightDelta (500)
      // New scrollTop = old scrollTop (300) + heightDelta (1500 - 1000)
      flush()
      expect(container.scrollTop).toBe(800)
    })

    it("handles multiple pagination cycles correctly", async () => {
      const [isFetching, setIsFetching] = createSignal(false)

      const { result } = renderHook(() =>
        useScrollPreservation({
          containerSelector: ".test-scroll-container",
          isFetching,
        })
      )

      // First pagination cycle
      container.scrollTop = 200
      ;(container as { scrollHeight: number }).scrollHeight = 1000
      result.preserveScrollPosition()
      setIsFetching(true)
      flush()
      ;(container as { scrollHeight: number }).scrollHeight = 1400
      setIsFetching(false)
      flush()
      await Promise.resolve()
      flush()
      expect(container.scrollTop).toBe(600) // 200 + (1400 - 1000)

      // Second pagination cycle
      container.scrollTop = 600
      ;(container as { scrollHeight: number }).scrollHeight = 1400
      result.preserveScrollPosition()
      setIsFetching(true)
      flush()
      ;(container as { scrollHeight: number }).scrollHeight = 1900
      setIsFetching(false)
      flush()
      await Promise.resolve()
      flush()
      expect(container.scrollTop).toBe(1100) // 600 + (1900 - 1400)
    })

    it("does not restore scroll if preserveScrollPosition was not called", async () => {
      const [isFetching, setIsFetching] = createSignal(false)

      renderHook(() =>
        useScrollPreservation({
          containerSelector: ".test-scroll-container",
          isFetching,
        })
      )

      container.scrollTop = 300
      ;(container as { scrollHeight: number }).scrollHeight = 1000

      // Start fetching WITHOUT calling preserveScrollPosition
      setIsFetching(true)
      flush()
      ;(container as { scrollHeight: number }).scrollHeight = 1500
      setIsFetching(false)
      flush()
      await Promise.resolve()

      // Scroll position should remain unchanged
      flush()
      expect(container.scrollTop).toBe(300)
    })
  })

  describe("edge cases", () => {
    it("handles missing container gracefully", () => {
      const [isFetching] = createSignal(false)

      const { result } = renderHook(() =>
        useScrollPreservation({
          containerSelector: ".nonexistent-container",
          isFetching,
        })
      )

      // Should not throw when calling preserveScrollPosition with missing container
      flush()
      expect(() => result.preserveScrollPosition()).not.toThrow()
    })

    it("handles isFetching changing from false to true without restoration", async () => {
      const [isFetching, setIsFetching] = createSignal(false)

      const { result } = renderHook(() =>
        useScrollPreservation({
          containerSelector: ".test-scroll-container",
          isFetching,
        })
      )

      container.scrollTop = 200
      result.preserveScrollPosition()

      // Change from false to true (start fetching)
      setIsFetching(true)
      flush()
      await Promise.resolve()

      // Scroll should not be restored yet
      flush()
      expect(container.scrollTop).toBe(200)
    })

    it("handles no height change during pagination", async () => {
      const [isFetching, setIsFetching] = createSignal(false)

      const { result } = renderHook(() =>
        useScrollPreservation({
          containerSelector: ".test-scroll-container",
          isFetching,
        })
      )

      container.scrollTop = 300
      ;(container as { scrollHeight: number }).scrollHeight = 1000

      result.preserveScrollPosition()
      setIsFetching(true)

      // No height change
      flush()
      ;(container as { scrollHeight: number }).scrollHeight = 1000

      setIsFetching(false)
      flush()
      await Promise.resolve()

      // Scroll position should remain the same (heightDelta = 0)
      flush()
      expect(container.scrollTop).toBe(300)
    })

    it("clears preservation data after restoration", async () => {
      const [isFetching, setIsFetching] = createSignal(false)

      const { result } = renderHook(() =>
        useScrollPreservation({
          containerSelector: ".test-scroll-container",
          isFetching,
        })
      )

      // First cycle
      container.scrollTop = 200
      ;(container as { scrollHeight: number }).scrollHeight = 1000
      result.preserveScrollPosition()
      setIsFetching(true)
      flush()
      ;(container as { scrollHeight: number }).scrollHeight = 1400
      setIsFetching(false)
      flush()
      await Promise.resolve()
      flush()
      expect(container.scrollTop).toBe(600)

      // Second cycle WITHOUT calling preserveScrollPosition again
      container.scrollTop = 700 // Manually scroll
      setIsFetching(true)
      flush()
      ;(container as { scrollHeight: number }).scrollHeight = 1800
      setIsFetching(false)
      flush()
      await Promise.resolve()

      // Scroll should not be adjusted because preservation data was cleared
      flush()
      expect(container.scrollTop).toBe(700)
    })
  })

  describe("DOM interaction", () => {
    it("uses requestAnimationFrame for scroll restoration", async () => {
      const [isFetching, setIsFetching] = createSignal(false)
      const rafSpy = vi.spyOn(window, "requestAnimationFrame")

      const { result } = renderHook(() =>
        useScrollPreservation({
          containerSelector: ".test-scroll-container",
          isFetching,
        })
      )

      container.scrollTop = 200
      ;(container as { scrollHeight: number }).scrollHeight = 1000
      result.preserveScrollPosition()
      setIsFetching(true)
      flush()
      ;(container as { scrollHeight: number }).scrollHeight = 1400
      setIsFetching(false)
      flush()
      await Promise.resolve()

      flush()
      expect(rafSpy).toHaveBeenCalled()
    })

    it("queries DOM using provided selector", () => {
      const [isFetching] = createSignal(false)
      const querySelectorSpy = vi.spyOn(document, "querySelector")

      const { result } = renderHook(() =>
        useScrollPreservation({
          containerSelector: ".test-scroll-container",
          isFetching,
        })
      )

      result.preserveScrollPosition()

      flush()
      expect(querySelectorSpy).toHaveBeenCalledWith(".test-scroll-container")
    })
  })

  describe("TypeScript types", () => {
    it("accepts valid ScrollPreservationOptions", () => {
      const [isFetching] = createSignal(false)

      const options = {
        containerSelector: ".test-scroll-container",
        isFetching,
      }

      const { result } = renderHook(() => useScrollPreservation(options))

      flush()
      expect(result.preserveScrollPosition).toBeDefined()
    })

    it("returns ScrollPreservationReturn with preserveScrollPosition", () => {
      const [isFetching] = createSignal(false)

      const { result } = renderHook(() =>
        useScrollPreservation({
          containerSelector: ".test-scroll-container",
          isFetching,
        })
      )

      // Verify return type structure
      flush()
      expect(result).toHaveProperty("preserveScrollPosition")
      flush()
      expect(typeof result.preserveScrollPosition).toBe("function")
    })
  })
})
