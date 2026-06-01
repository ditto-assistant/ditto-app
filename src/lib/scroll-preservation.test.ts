import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { withScrollPreservation } from "./scroll-preservation"

// ============================================================================
// RAF Mock - requestAnimationFrame doesn't work with vi.useFakeTimers()
// We manually collect callbacks and flush them on demand.
// ============================================================================

let rafCallbacks: Array<FrameRequestCallback> = []
let rafIdCounter = 0

function mockRAF(callback: FrameRequestCallback): number {
  rafCallbacks.push(callback)
  return ++rafIdCounter
}

/**
 * Flush one pending requestAnimationFrame callback.
 * Returns true if a callback was flushed.
 */
function flushOneRAF(): boolean {
  const cb = rafCallbacks.shift()
  if (cb) {
    cb(performance.now())
    return true
  }
  return false
}

/**
 * Flush the requestAnimationFrame chain used by withScrollPreservation:
 * 1–2) double-deferred capture before reading scroll metrics + action + queue restore
 * 3–5) three nested RAFs that apply restoration
 */
function flushScrollPreservationRAFs() {
  flushOneRAF()
  flushOneRAF()
  flushOneRAF()
  flushOneRAF()
  flushOneRAF()
}

/**
 * Helper to create a mock scroll container element and attach it to the DOM.
 * jsdom doesn't compute layout, so we use Object.defineProperty to simulate
 * scrollTop, scrollHeight, and clientHeight.
 */
function createScrollContainer(
  selector: string,
  state: {
    scrollTop: number
    scrollHeight: number
    clientHeight: number
  }
) {
  const el = document.createElement("div")
  if (selector.startsWith(".")) {
    el.className = selector.slice(1)
  } else if (selector.startsWith("#")) {
    el.id = selector.slice(1)
  }

  Object.defineProperty(el, "scrollTop", {
    get: () => state.scrollTop,
    set: (v: number) => {
      state.scrollTop = v
    },
    configurable: true,
  })
  Object.defineProperty(el, "scrollHeight", {
    get: () => state.scrollHeight,
    configurable: true,
  })
  Object.defineProperty(el, "clientHeight", {
    get: () => state.clientHeight,
    configurable: true,
  })

  document.body.appendChild(el)
  return { el, state }
}

/**
 * Helper to update scrollHeight on the container element found by selector.
 */
function setScrollHeight(selector: string, value: number) {
  const el = document.querySelector(selector)!
  Object.defineProperty(el, "scrollHeight", {
    get: () => value,
    configurable: true,
  })
}

describe("scroll-preservation", () => {
  let originalRAF: typeof globalThis.requestAnimationFrame

  beforeEach(() => {
    vi.useFakeTimers()
    document.body.innerHTML = ""
    rafCallbacks = []
    rafIdCounter = 0
    originalRAF = globalThis.requestAnimationFrame
    globalThis.requestAnimationFrame = mockRAF
  })

  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ""
    window.__dittoChatStreamReaderSnapshot = null
    globalThis.requestAnimationFrame = originalRAF
  })

  // ========================================================================
  // Basic behavior
  // ========================================================================
  describe("withScrollPreservation", () => {
    it("should execute the action callback", () => {
      const action = vi.fn()
      withScrollPreservation(action)
      expect(action).not.toHaveBeenCalled()
      flushOneRAF()
      expect(action).not.toHaveBeenCalled()
      flushOneRAF()
      expect(action).toHaveBeenCalledOnce()
    })

    it("should execute the action even when no scroll container exists", () => {
      const action = vi.fn()
      withScrollPreservation(action)
      flushOneRAF()
      flushOneRAF()
      expect(action).toHaveBeenCalledOnce()
    })

    it("should use default selector '.messages-scroll-view'", () => {
      const querySpy = vi.spyOn(document, "querySelector")
      withScrollPreservation(() => {})
      expect(querySpy).not.toHaveBeenCalled()
      flushOneRAF()
      expect(querySpy).not.toHaveBeenCalled()
      flushOneRAF()
      expect(querySpy).toHaveBeenCalledWith(".messages-scroll-view")
      querySpy.mockRestore()
    })

    it("should accept a custom scroll selector", () => {
      const querySpy = vi.spyOn(document, "querySelector")
      withScrollPreservation(() => {}, "#my-scroll-container")
      flushOneRAF()
      flushOneRAF()
      expect(querySpy).toHaveBeenCalledWith("#my-scroll-container")
      querySpy.mockRestore()
    })

    it("should query the same selector during both capture and restore", () => {
      const calls: string[] = []
      const origQS = document.querySelector.bind(document)
      vi.spyOn(document, "querySelector").mockImplementation((sel: string) => {
        calls.push(sel)
        return origQS(sel)
      })

      createScrollContainer(".messages-scroll-view", {
        scrollTop: 0,
        scrollHeight: 500,
        clientHeight: 500,
      })

      withScrollPreservation(() => {}, ".messages-scroll-view")
      flushScrollPreservationRAFs()

      // Scroll capture + restore, plus message-height capture + finalize
      expect(calls.filter((s) => s === ".messages-scroll-view").length).toBe(4)
    })

    it("should use an explicit stream reader snapshot when deferred capture has already reset", () => {
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 0,
        scrollHeight: 2200,
        clientHeight: 600,
      })
      window.__dittoChatStreamReaderSnapshot = {
        scrollTop: 500,
        scrollHeight: 2200,
        clientHeight: 600,
        maxScroll: 1600,
        distanceFromBottom: 1100,
        fractionFromTop: 500 / 1600,
        wasAtBottom: false,
        wasAtTop: false,
      }

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 2200)
      })
      flushScrollPreservationRAFs()

      expect(state.scrollTop).toBe(500)
    })
  })

  // ========================================================================
  // Bottom detection
  // ========================================================================
  describe("bottom detection", () => {
    it("should detect when user is at the bottom (distance = 0)", () => {
      // maxScroll = 1000-400 = 600, scrollTop = 600 → distance = 0 < 20 ✓
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 600,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 1200)
      })
      flushScrollPreservationRAFs()

      // Was at bottom → scroll to new bottom: 1200 - 400 = 800
      expect(state.scrollTop).toBe(800)
    })

    it("should detect 'at bottom' within near-bottom gap (150px)", () => {
      // maxScroll = 600, scrollTop = 585 → distance = 15 < 150 ✓
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 585,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 1200)
      })
      flushScrollPreservationRAFs()

      expect(state.scrollTop).toBe(800) // 1200 - 400
    })

    it("should NOT detect 'at bottom' when clearly reading history", () => {
      // maxScroll = 600, scrollTop = 400 → distance = 200 > 150 ✗
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 400,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 1200)
      })
      flushScrollPreservationRAFs()

      // ratio = 400/600, newMaxScroll = 800
      const expected = (400 / 600) * 800
      expect(state.scrollTop).toBe(expected)
    })

    it("should detect at bottom when within 150px of bottom (streaming lag)", () => {
      // maxScroll = 600, scrollTop = 570 → distance = 30 < 150 ✓ (was false with 20px only)
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 570,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 1200)
      })
      flushScrollPreservationRAFs()

      expect(state.scrollTop).toBe(800)
    })

    it("should detect at boundary: distance small (within 150px)", () => {
      // maxScroll = 600, scrollTop = 581 → distance = 19 < 150 ✓
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 581,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 1200)
      })
      flushScrollPreservationRAFs()

      expect(state.scrollTop).toBe(800)
    })

    it("should use ratio path when beyond 150px from bottom", () => {
      // maxScroll = 600, scrollTop = 440 → distance = 160 > 150
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 440,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 1200)
      })
      flushScrollPreservationRAFs()

      const expected = (440 / 600) * 800
      expect(state.scrollTop).toBeCloseTo(expected, 5)
    })

    it("should detect at bottom when content is shorter than viewport", () => {
      // scrollHeight < clientHeight → maxScroll = -100, distance = -100 < 20 ✓
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 0,
        scrollHeight: 300,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 800)
      })
      flushScrollPreservationRAFs()

      // Treated as "at bottom" → scroll to new bottom: 800 - 400 = 400
      expect(state.scrollTop).toBe(400)
    })
  })

  // ========================================================================
  // Scroll ratio preservation
  // ========================================================================
  describe("scroll ratio preservation", () => {
    it("should preserve 50% scroll ratio", () => {
      // maxScroll = 600, scrollTop = 300 → ratio = 0.5
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 300,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 1400)
      })
      flushScrollPreservationRAFs()

      // ratio = 0.5, newMaxScroll = 1400 - 400 = 1000 → 0.5 * 1000 = 500
      expect(state.scrollTop).toBe(500)
    })

    it("should preserve scroll position at the top (ratio = 0)", () => {
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 0,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 1500)
      })
      flushScrollPreservationRAFs()

      expect(state.scrollTop).toBe(0)
    })

    it("should preserve 25% scroll ratio with content doubling", () => {
      // maxScroll = 800, scrollTop = 200 → ratio = 0.25
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 200,
        scrollHeight: 1000,
        clientHeight: 200,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 2000)
      })
      flushScrollPreservationRAFs()

      // ratio = 200/800 = 0.25, newMaxScroll = 2000-200 = 1800 → 0.25*1800 = 450
      expect(state.scrollTop).toBe(450)
    })

    it("should handle maxScroll = 0 (content fits exactly in viewport)", () => {
      // scrollHeight == clientHeight → maxScroll = 0 → ratio stays 0
      // distance = 0 - 0 = 0 < 20 → wasAtBottom = true
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 0,
        scrollHeight: 400,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 800)
      })
      flushScrollPreservationRAFs()

      // Was at bottom → scroll to new bottom: 800-400 = 400
      expect(state.scrollTop).toBe(400)
    })

    it("should keep ratio = 0 when maxScroll is 0 and content shrinks", () => {
      // maxScroll = 0, content shrinks but still fits
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 0,
        scrollHeight: 400,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 300)
      })
      flushScrollPreservationRAFs()

      // wasAtBottom = true; newMaxScroll = max(0, 300 - 400) = 0 → bottom is 0
      expect(state.scrollTop).toBe(0)
    })

    it("should handle small fractional scroll ratios", () => {
      // maxScroll = 9000, scrollTop = 1 → ratio = 1/9000 ≈ 0.000111
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 1,
        scrollHeight: 10000,
        clientHeight: 1000,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 20000)
      })
      flushScrollPreservationRAFs()

      // ratio ≈ 0.000111, newMaxScroll = 19000 → ≈ 2.111
      const expected = (1 / 9000) * 19000
      expect(state.scrollTop).toBeCloseTo(expected, 5)
    })
  })

  // ========================================================================
  // Missing scroll container
  // ========================================================================
  describe("no scroll container", () => {
    it("should not throw when container is missing during capture", () => {
      expect(() => {
        withScrollPreservation(() => {})
      }).not.toThrow()
    })

    it("should not throw when container is removed during action", () => {
      createScrollContainer(".messages-scroll-view", {
        scrollTop: 0,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        document.body.innerHTML = ""
      })

      expect(() => flushScrollPreservationRAFs()).not.toThrow()
    })

    it("should not throw when container appears only after action", () => {
      withScrollPreservation(() => {
        createScrollContainer(".messages-scroll-view", {
          scrollTop: 0,
          scrollHeight: 800,
          clientHeight: 400,
        })
      })

      expect(() => flushScrollPreservationRAFs()).not.toThrow()
    })

    it("should gracefully handle container missing at both capture and restore", () => {
      // No container at all
      withScrollPreservation(() => {})
      expect(() => flushScrollPreservationRAFs()).not.toThrow()
    })

    it("should not force scrollTop to 0 when the container only exists after the action", () => {
      let state: { scrollTop: number }
      withScrollPreservation(() => {
        const created = createScrollContainer(".messages-scroll-view", {
          scrollTop: 120,
          scrollHeight: 2000,
          clientHeight: 400,
        })
        state = created.state
      })
      flushScrollPreservationRAFs()
      expect(state!.scrollTop).toBe(120)
    })
  })

  // ========================================================================
  // Custom selectors
  // ========================================================================
  describe("custom selector", () => {
    it("should work with a custom class selector", () => {
      const { state } = createScrollContainer(".custom-scroll", {
        scrollTop: 500,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        setScrollHeight(".custom-scroll", 1200)
      }, ".custom-scroll")
      flushScrollPreservationRAFs()

      // distance = 600-500 = 100 < 150 → at bottom → pin to new bottom
      expect(state.scrollTop).toBe(800)
    })

    it("should ignore chat stream snapshots for custom selectors", () => {
      const { state } = createScrollContainer(".custom-scroll", {
        scrollTop: 500,
        scrollHeight: 1000,
        clientHeight: 400,
      })
      window.__dittoChatStreamReaderSnapshot = {
        scrollTop: 250,
        scrollHeight: 2200,
        clientHeight: 600,
        maxScroll: 1600,
        distanceFromBottom: 1350,
        fractionFromTop: 250 / 1600,
        wasAtBottom: false,
        wasAtTop: false,
      }

      withScrollPreservation(() => {
        setScrollHeight(".custom-scroll", 1200)
      }, ".custom-scroll")
      flushScrollPreservationRAFs()

      // Custom containers should preserve from their own captured metrics.
      expect(state.scrollTop).toBe(800)
    })

    it("should work with an ID selector", () => {
      const { state } = createScrollContainer("#scroll-area", {
        scrollTop: 600,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        setScrollHeight("#scroll-area", 1200)
      }, "#scroll-area")
      flushScrollPreservationRAFs()

      // At bottom → new bottom: 1200 - 400 = 800
      expect(state.scrollTop).toBe(800)
    })

    it("should not affect containers matching a different selector", () => {
      const { state: otherState } = createScrollContainer(".other-scroll", {
        scrollTop: 100,
        scrollHeight: 1000,
        clientHeight: 400,
      })
      createScrollContainer(".messages-scroll-view", {
        scrollTop: 600,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      // Only affect the default selector
      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 1200)
      })
      flushScrollPreservationRAFs()

      // Other container untouched
      expect(otherState.scrollTop).toBe(100)
    })
  })

  // ========================================================================
  // Transition timeout management
  // ========================================================================
  describe("transition timeout management", () => {
    it("should clear pending transition timeout when called again", () => {
      const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout")

      createScrollContainer(".messages-scroll-view", {
        scrollTop: 600,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      // First call - triggers the restore path which sets a 100ms timeout
      withScrollPreservation(() => {})
      flushScrollPreservationRAFs()

      const callCountBefore = clearTimeoutSpy.mock.calls.length

      // Second call should detect the pending timeout and clear it
      withScrollPreservation(() => {})

      expect(clearTimeoutSpy.mock.calls.length).toBeGreaterThan(callCountBefore)
      clearTimeoutSpy.mockRestore()
    })

    it("should set a 100ms cleanup timeout after scroll restoration", () => {
      const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout")

      createScrollContainer(".messages-scroll-view", {
        scrollTop: 0,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      withScrollPreservation(() => {})
      flushScrollPreservationRAFs()

      const has100msTimeout = setTimeoutSpy.mock.calls.some(
        ([, delay]) => delay === 100
      )
      expect(has100msTimeout).toBe(true)
      setTimeoutSpy.mockRestore()
    })

    it("should nullify timeout reference after 100ms cleanup fires", () => {
      createScrollContainer(".messages-scroll-view", {
        scrollTop: 0,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      withScrollPreservation(() => {})
      flushScrollPreservationRAFs()

      // Let the 100ms cleanup timeout fire
      vi.advanceTimersByTime(100)

      // Now spy on clearTimeout to verify it's NOT called on next invocation
      const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout")
      withScrollPreservation(() => {})

      // transitionTimeoutId should have been nullified, so clearTimeout not called
      expect(clearTimeoutSpy).not.toHaveBeenCalled()
      clearTimeoutSpy.mockRestore()
    })

    it("should not call clearTimeout on first invocation (no pending timeout)", () => {
      const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout")

      // Very first call - no pending timeout
      withScrollPreservation(() => {})

      expect(clearTimeoutSpy).not.toHaveBeenCalled()
      clearTimeoutSpy.mockRestore()
    })
  })

  // ========================================================================
  // requestAnimationFrame chain (deferred capture + triple restore)
  // ========================================================================
  describe("requestAnimationFrame chain", () => {
    it("should not restore scroll before RAFs have flushed", () => {
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 600,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 1200)
      })

      // Before any RAF flush, scrollTop should still be original value
      expect(state.scrollTop).toBe(600)
    })

    it("should not restore scroll after only one RAF", () => {
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 600,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 1200)
      })

      flushOneRAF() // Only first RAF
      expect(state.scrollTop).toBe(600) // Still unchanged
    })

    it("should not restore scroll after only four RAFs", () => {
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 600,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 1200)
      })

      flushOneRAF() // Defer outer
      flushOneRAF() // Capture + action + restore chain start
      flushOneRAF() // Restore RAF 1
      flushOneRAF() // Restore RAF 2
      expect(state.scrollTop).toBe(600) // Still unchanged
    })

    it("should restore scroll after all five RAFs", () => {
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 600,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 1200)
      })

      flushScrollPreservationRAFs()
      expect(state.scrollTop).toBe(800) // New bottom
    })

    it("should register one RAF at a time through the full chain", () => {
      createScrollContainer(".messages-scroll-view", {
        scrollTop: 0,
        scrollHeight: 500,
        clientHeight: 500,
      })

      expect(rafCallbacks.length).toBe(0)
      withScrollPreservation(() => {})
      expect(rafCallbacks.length).toBe(1) // Deferred capture RAF queued

      flushOneRAF()
      expect(rafCallbacks.length).toBe(1) // Second defer + capture RAF

      flushOneRAF()
      expect(rafCallbacks.length).toBe(1) // Restore step 1 queued

      flushOneRAF()
      expect(rafCallbacks.length).toBe(1) // Restore step 2 queued

      flushOneRAF()
      expect(rafCallbacks.length).toBe(1) // Restore step 3 queued

      flushOneRAF()
      expect(rafCallbacks.length).toBe(0) // All done
    })
  })

  // ========================================================================
  // Realistic scenarios
  // ========================================================================
  describe("realistic scenarios", () => {
    it("should handle sidebar toggle (user partway through content)", () => {
      // User reading messages at ~29% scroll
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 400,
        scrollHeight: 2000,
        clientHeight: 600,
      })

      withScrollPreservation(() => {
        // Sidebar opens → text reflows → height increases
        setScrollHeight(".messages-scroll-view", 2400)
      })
      flushScrollPreservationRAFs()

      // ratio = 400/1400 ≈ 0.2857, newMaxScroll = 1800
      const expected = (400 / 1400) * 1800
      expect(state.scrollTop).toBeCloseTo(expected, 5)
    })

    it("should keep user at bottom when new messages arrive", () => {
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 1400,
        scrollHeight: 2000,
        clientHeight: 600,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 2500)
      })
      flushScrollPreservationRAFs()

      // At bottom → new bottom: 2500 - 600 = 1900
      expect(state.scrollTop).toBe(1900)
    })

    it("should handle content shrinking (messages deleted)", () => {
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 300,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 700)
      })
      flushScrollPreservationRAFs()

      // ratio = 300/600 = 0.5, newMaxScroll = 300 → 0.5*300 = 150
      expect(state.scrollTop).toBe(150)
    })

    it("should handle rapid consecutive calls (second overwrites first)", () => {
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 600,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      // First call queues a RAF chain
      withScrollPreservation(() => {})

      // Second call before RAFs flush — queues another RAF chain
      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 1200)
      })

      // Flush all queued RAFs (both chains will run)
      while (flushOneRAF()) {
        // keep flushing
      }
      // Also flush any pending timeouts from the cleanup
      vi.advanceTimersByTime(100)

      // The latest state should be applied — at bottom with new height
      expect(state.scrollTop).toBe(800) // 1200 - 400
    })

    it("should handle content growing from non-scrollable to scrollable", () => {
      // Content initially fits in viewport
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 0,
        scrollHeight: 300,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 800)
      })
      flushScrollPreservationRAFs()

      // maxScroll was negative → distance < 20 → wasAtBottom
      // new bottom: 800 - 400 = 400
      expect(state.scrollTop).toBe(400)
    })

    it("should handle very long content with small viewport", () => {
      // Simulates mobile with small viewport
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 5000,
        scrollHeight: 50000,
        clientHeight: 600,
      })

      withScrollPreservation(() => {
        setScrollHeight(".messages-scroll-view", 55000)
      })
      flushScrollPreservationRAFs()

      // distance = 49400 - 5000 = 44400 > 20 → NOT at bottom
      // ratio = 5000/49400 ≈ 0.1012, newMaxScroll = 54400
      const expected = (5000 / 49400) * 54400
      expect(state.scrollTop).toBeCloseTo(expected, 2)
    })

    it("should handle no height change (same scrollHeight)", () => {
      const { state } = createScrollContainer(".messages-scroll-view", {
        scrollTop: 300,
        scrollHeight: 1000,
        clientHeight: 400,
      })

      withScrollPreservation(() => {
        // No change to scrollHeight
      })
      flushScrollPreservationRAFs()

      // ratio = 300/600 = 0.5, newMaxScroll = 600 → 300 (unchanged)
      expect(state.scrollTop).toBe(300)
    })
  })
})
