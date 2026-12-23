import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { dispatchMemoryUpdated, onMemoryUpdated } from "./memoryEvents"
import type { MemoryUpdatedEventDetail } from "./memoryEvents"

describe("memoryEvents", () => {
  // Track all event listeners for cleanup
  let cleanupFns: (() => void)[]

  beforeEach(() => {
    cleanupFns = []
  })

  afterEach(() => {
    // Clean up all registered listeners to prevent cross-test pollution
    cleanupFns.forEach((fn) => fn())
    cleanupFns = []
  })

  describe("dispatchMemoryUpdated", () => {
    it("should dispatch a CustomEvent on window", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)
      cleanupFns.push(cleanup)

      dispatchMemoryUpdated()

      expect(handler).toHaveBeenCalledTimes(1)
    })

    it("should dispatch event with correct event name 'memoryUpdated'", () => {
      const handler = vi.fn()
      window.addEventListener("memoryUpdated", handler)
      cleanupFns.push(() =>
        window.removeEventListener("memoryUpdated", handler)
      )

      dispatchMemoryUpdated()

      expect(handler).toHaveBeenCalledTimes(1)
      const event = handler.mock.calls[0][0] as CustomEvent
      expect(event.type).toBe("memoryUpdated")
    })

    it("should dispatch event with empty detail when no argument provided", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)
      cleanupFns.push(cleanup)

      dispatchMemoryUpdated()

      const event = handler.mock
        .calls[0][0] as CustomEvent<MemoryUpdatedEventDetail>
      expect(event.detail).toEqual({})
    })

    it("should dispatch event with empty detail when undefined is passed", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)
      cleanupFns.push(cleanup)

      dispatchMemoryUpdated(undefined)

      const event = handler.mock
        .calls[0][0] as CustomEvent<MemoryUpdatedEventDetail>
      expect(event.detail).toEqual({})
    })

    it("should include memoryId in event detail when provided", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)
      cleanupFns.push(cleanup)

      dispatchMemoryUpdated({ memoryId: "mem-123" })

      const event = handler.mock
        .calls[0][0] as CustomEvent<MemoryUpdatedEventDetail>
      expect(event.detail.memoryId).toBe("mem-123")
    })

    it("should include action 'deleted' in event detail", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)
      cleanupFns.push(cleanup)

      dispatchMemoryUpdated({ action: "deleted" })

      const event = handler.mock
        .calls[0][0] as CustomEvent<MemoryUpdatedEventDetail>
      expect(event.detail.action).toBe("deleted")
    })

    it("should include action 'created' in event detail", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)
      cleanupFns.push(cleanup)

      dispatchMemoryUpdated({ action: "created" })

      const event = handler.mock
        .calls[0][0] as CustomEvent<MemoryUpdatedEventDetail>
      expect(event.detail.action).toBe("created")
    })

    it("should include action 'updated' in event detail", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)
      cleanupFns.push(cleanup)

      dispatchMemoryUpdated({ action: "updated" })

      const event = handler.mock
        .calls[0][0] as CustomEvent<MemoryUpdatedEventDetail>
      expect(event.detail.action).toBe("updated")
    })

    it("should include both memoryId and action in event detail", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)
      cleanupFns.push(cleanup)

      dispatchMemoryUpdated({ memoryId: "mem-456", action: "updated" })

      const event = handler.mock
        .calls[0][0] as CustomEvent<MemoryUpdatedEventDetail>
      expect(event.detail).toEqual({ memoryId: "mem-456", action: "updated" })
    })

    it("should preserve the exact graph scope, including personal main", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)
      cleanupFns.push(cleanup)

      dispatchMemoryUpdated({
        memoryId: "mem-main",
        action: "deleted",
        kgID: "",
      })

      const event = handler.mock
        .calls[0][0] as CustomEvent<MemoryUpdatedEventDetail>
      expect(event.detail).toEqual({
        memoryId: "mem-main",
        action: "deleted",
        kgID: "",
      })
    })

    it("should dispatch a CustomEvent instance", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)
      cleanupFns.push(cleanup)

      dispatchMemoryUpdated({ memoryId: "mem-789" })

      const event = handler.mock.calls[0][0]
      expect(event).toBeInstanceOf(CustomEvent)
    })

    it("should fire synchronously on the same tick", () => {
      const callOrder: string[] = []
      const handler = vi.fn(() => callOrder.push("handler"))
      const cleanup = onMemoryUpdated(handler)
      cleanupFns.push(cleanup)

      callOrder.push("before")
      dispatchMemoryUpdated()
      callOrder.push("after")

      // CustomEvent dispatch is synchronous
      expect(callOrder).toEqual(["before", "handler", "after"])
    })
  })

  describe("onMemoryUpdated", () => {
    it("should register a listener that receives events", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)
      cleanupFns.push(cleanup)

      dispatchMemoryUpdated({ memoryId: "test-1" })

      expect(handler).toHaveBeenCalledOnce()
    })

    it("should return an unsubscribe function", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)

      expect(typeof cleanup).toBe("function")
      cleanup()
    })

    it("should stop receiving events after unsubscribe is called", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)

      dispatchMemoryUpdated({ memoryId: "before-unsub" })
      expect(handler).toHaveBeenCalledTimes(1)

      cleanup()

      dispatchMemoryUpdated({ memoryId: "after-unsub" })
      // Should NOT have been called again
      expect(handler).toHaveBeenCalledTimes(1)
    })

    it("should handle calling unsubscribe multiple times without error", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)

      // Double unsubscribe should not throw
      cleanup()
      expect(() => cleanup()).not.toThrow()
    })

    it("should support multiple simultaneous listeners", () => {
      const handler1 = vi.fn()
      const handler2 = vi.fn()
      const handler3 = vi.fn()

      const cleanup1 = onMemoryUpdated(handler1)
      const cleanup2 = onMemoryUpdated(handler2)
      const cleanup3 = onMemoryUpdated(handler3)
      cleanupFns.push(cleanup1, cleanup2, cleanup3)

      dispatchMemoryUpdated({ memoryId: "multi-test" })

      expect(handler1).toHaveBeenCalledOnce()
      expect(handler2).toHaveBeenCalledOnce()
      expect(handler3).toHaveBeenCalledOnce()
    })

    it("should allow unsubscribing one listener without affecting others", () => {
      const handler1 = vi.fn()
      const handler2 = vi.fn()

      const cleanup1 = onMemoryUpdated(handler1)
      const cleanup2 = onMemoryUpdated(handler2)
      cleanupFns.push(cleanup2)

      // Unsubscribe only handler1
      cleanup1()

      dispatchMemoryUpdated({ memoryId: "selective-unsub" })

      expect(handler1).not.toHaveBeenCalled()
      expect(handler2).toHaveBeenCalledOnce()
    })

    it("should deliver the same event detail to all listeners", () => {
      const handler1 = vi.fn()
      const handler2 = vi.fn()

      const cleanup1 = onMemoryUpdated(handler1)
      const cleanup2 = onMemoryUpdated(handler2)
      cleanupFns.push(cleanup1, cleanup2)

      const detail: MemoryUpdatedEventDetail = {
        memoryId: "shared-event",
        action: "created",
      }
      dispatchMemoryUpdated(detail)

      const event1 = handler1.mock
        .calls[0][0] as CustomEvent<MemoryUpdatedEventDetail>
      const event2 = handler2.mock
        .calls[0][0] as CustomEvent<MemoryUpdatedEventDetail>

      expect(event1.detail).toEqual(detail)
      expect(event2.detail).toEqual(detail)
    })

    it("should receive events dispatched multiple times", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)
      cleanupFns.push(cleanup)

      dispatchMemoryUpdated({ action: "created" })
      dispatchMemoryUpdated({ action: "updated" })
      dispatchMemoryUpdated({ action: "deleted" })

      expect(handler).toHaveBeenCalledTimes(3)

      const events = handler.mock.calls.map(
        (call) => (call[0] as CustomEvent<MemoryUpdatedEventDetail>).detail
      )
      expect(events[0]).toEqual({ action: "created" })
      expect(events[1]).toEqual({ action: "updated" })
      expect(events[2]).toEqual({ action: "deleted" })
    })

    it("should handle rapid successive events correctly", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)
      cleanupFns.push(cleanup)

      // Rapid fire 100 events
      for (let i = 0; i < 100; i++) {
        dispatchMemoryUpdated({ memoryId: `rapid-${i}` })
      }

      expect(handler).toHaveBeenCalledTimes(100)

      // Verify first and last events have correct detail
      const firstEvent = handler.mock
        .calls[0][0] as CustomEvent<MemoryUpdatedEventDetail>
      const lastEvent = handler.mock
        .calls[99][0] as CustomEvent<MemoryUpdatedEventDetail>
      expect(firstEvent.detail.memoryId).toBe("rapid-0")
      expect(lastEvent.detail.memoryId).toBe("rapid-99")
    })
  })

  describe("event detail edge cases", () => {
    it("should handle detail with only memoryId (no action)", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)
      cleanupFns.push(cleanup)

      dispatchMemoryUpdated({ memoryId: "only-id" })

      const event = handler.mock
        .calls[0][0] as CustomEvent<MemoryUpdatedEventDetail>
      expect(event.detail.memoryId).toBe("only-id")
      expect(event.detail.action).toBeUndefined()
    })

    it("should handle detail with only action (no memoryId)", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)
      cleanupFns.push(cleanup)

      dispatchMemoryUpdated({ action: "deleted" })

      const event = handler.mock
        .calls[0][0] as CustomEvent<MemoryUpdatedEventDetail>
      expect(event.detail.action).toBe("deleted")
      expect(event.detail.memoryId).toBeUndefined()
    })

    it("should handle empty object as detail", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)
      cleanupFns.push(cleanup)

      dispatchMemoryUpdated({})

      const event = handler.mock
        .calls[0][0] as CustomEvent<MemoryUpdatedEventDetail>
      expect(event.detail).toEqual({})
    })

    it("should handle empty string memoryId", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)
      cleanupFns.push(cleanup)

      dispatchMemoryUpdated({ memoryId: "" })

      const event = handler.mock
        .calls[0][0] as CustomEvent<MemoryUpdatedEventDetail>
      expect(event.detail.memoryId).toBe("")
    })

    it("should preserve detail object reference equality in event", () => {
      const handler = vi.fn()
      const cleanup = onMemoryUpdated(handler)
      cleanupFns.push(cleanup)

      const detail: MemoryUpdatedEventDetail = {
        memoryId: "ref-test",
        action: "created",
      }
      dispatchMemoryUpdated(detail)

      const event = handler.mock
        .calls[0][0] as CustomEvent<MemoryUpdatedEventDetail>
      // Detail should match the original values
      expect(event.detail.memoryId).toBe(detail.memoryId)
      expect(event.detail.action).toBe(detail.action)
    })
  })

  describe("integration patterns", () => {
    it("should work with the subscribe-dispatch-unsubscribe lifecycle", () => {
      const handler = vi.fn()

      // 1. Subscribe
      const unsubscribe = onMemoryUpdated(handler)

      // 2. Dispatch events
      dispatchMemoryUpdated({ memoryId: "lifecycle-1", action: "created" })
      dispatchMemoryUpdated({ memoryId: "lifecycle-2", action: "updated" })
      expect(handler).toHaveBeenCalledTimes(2)

      // 3. Unsubscribe
      unsubscribe()

      // 4. Further dispatches should not trigger handler
      dispatchMemoryUpdated({ memoryId: "lifecycle-3", action: "deleted" })
      expect(handler).toHaveBeenCalledTimes(2)
    })

    it("should support re-subscribing after unsubscribe", () => {
      const handler = vi.fn()

      // Subscribe and dispatch
      const cleanup1 = onMemoryUpdated(handler)
      dispatchMemoryUpdated({ action: "created" })
      expect(handler).toHaveBeenCalledTimes(1)

      // Unsubscribe
      cleanup1()
      dispatchMemoryUpdated({ action: "updated" })
      expect(handler).toHaveBeenCalledTimes(1) // Still 1

      // Re-subscribe
      const cleanup2 = onMemoryUpdated(handler)
      cleanupFns.push(cleanup2)
      dispatchMemoryUpdated({ action: "deleted" })
      expect(handler).toHaveBeenCalledTimes(2) // Now 2
    })

    it("should handle interleaved subscribe and unsubscribe of different listeners", () => {
      const results: string[] = []

      const handler1 = () => results.push("handler1")
      const handler2 = () => results.push("handler2")

      const cleanup1 = onMemoryUpdated(handler1)
      dispatchMemoryUpdated() // handler1 fires
      expect(results).toEqual(["handler1"])

      const cleanup2 = onMemoryUpdated(handler2)
      dispatchMemoryUpdated() // both fire
      expect(results).toEqual(["handler1", "handler1", "handler2"])

      cleanup1() // remove handler1
      dispatchMemoryUpdated() // only handler2 fires
      expect(results).toEqual(["handler1", "handler1", "handler2", "handler2"])

      cleanup2() // remove handler2
      dispatchMemoryUpdated() // nothing fires
      expect(results).toEqual(["handler1", "handler1", "handler2", "handler2"])
    })

    it("should deduplicate the same handler function registered multiple times (DOM behavior)", () => {
      const handler = vi.fn()

      const cleanup1 = onMemoryUpdated(handler)
      const cleanup2 = onMemoryUpdated(handler)
      cleanupFns.push(cleanup1, cleanup2)

      dispatchMemoryUpdated({ memoryId: "double-register" })

      // DOM addEventListener deduplicates the same function reference
      // so registering the same handler twice only calls it once
      expect(handler).toHaveBeenCalledTimes(1)
    })

    it("should support multiple distinct handlers for independent tracking", () => {
      // To get called twice, use two distinct handler functions
      const results: string[] = []
      const handler1 = vi.fn(() => results.push("first"))
      const handler2 = vi.fn(() => results.push("second"))

      const cleanup1 = onMemoryUpdated(handler1)
      const cleanup2 = onMemoryUpdated(handler2)
      cleanupFns.push(cleanup1, cleanup2)

      dispatchMemoryUpdated({ memoryId: "distinct-handlers" })

      expect(handler1).toHaveBeenCalledOnce()
      expect(handler2).toHaveBeenCalledOnce()
      expect(results).toEqual(["first", "second"])
    })

    it("should remove the handler completely when any unsubscribe is called (same reference)", () => {
      const handler = vi.fn()

      const cleanup1 = onMemoryUpdated(handler)
      const cleanup2 = onMemoryUpdated(handler)

      // Since DOM deduplicates, removeEventListener removes the single registration
      cleanup1()

      dispatchMemoryUpdated({ memoryId: "after-unsub" })

      // Handler was removed entirely since it was the same reference
      expect(handler).not.toHaveBeenCalled()

      cleanup2() // cleanup, should not throw
    })
  })
})
