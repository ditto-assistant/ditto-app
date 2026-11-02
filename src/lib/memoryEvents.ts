/**
 * Type-safe memory event system
 *
 * Provides constants and typed functions for dispatching and listening to memory-related events.
 * This ensures type safety and makes it easy to add new memory events in the future.
 */

// Event name constants
const MEMORY_UPDATED = "memoryUpdated" as const

// Event payload types
export interface MemoryUpdatedEventDetail {
  memoryId?: string
  action?: "deleted" | "created" | "updated"
  /** Exact graph containing the memory; "" is the personal-main sentinel. */
  kgID?: string
}

// Type-safe event names
type MemoryEventName = typeof MEMORY_UPDATED

// Type mapping for event details
type MemoryEventDetailMap = {
  [MEMORY_UPDATED]: MemoryUpdatedEventDetail
}

/**
 * Dispatch a memory-related event with type safety
 */
function dispatchMemoryEvent<T extends MemoryEventName>(
  eventName: T,
  detail?: MemoryEventDetailMap[T]
): void {
  const event = new CustomEvent(eventName, {
    detail: detail || {},
  })
  window.dispatchEvent(event)
}

/**
 * Type-safe event listener for memory events
 */
function onMemoryEvent<T extends MemoryEventName>(
  eventName: T,
  handler: (event: CustomEvent<MemoryEventDetailMap[T]>) => void
): () => void {
  const typedHandler = handler as EventListener
  window.addEventListener(eventName, typedHandler)
  return () => {
    window.removeEventListener(eventName, typedHandler)
  }
}

/**
 * Convenience function for memory updated event
 */
export function dispatchMemoryUpdated(detail?: MemoryUpdatedEventDetail): void {
  dispatchMemoryEvent(MEMORY_UPDATED, detail)
}

/**
 * Convenience function for listening to memory updated event
 */
export function onMemoryUpdated(
  handler: (event: CustomEvent<MemoryUpdatedEventDetail>) => void
): () => void {
  return onMemoryEvent(MEMORY_UPDATED, handler)
}
