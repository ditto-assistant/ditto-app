/**
 * A tiny event bus for server-pushed events. `__dittoSim.emit(event, payload)`
 * publishes here; routes turn subscriptions into SSE streams (`req.sse()`),
 * and app-specific socket stubs can subscribe directly.
 */

export type SimEventListener = (event: string, payload: unknown) => void

export interface SimEventBus {
  /** Listen to one event name, or `"*"` for every event. Returns `off`. */
  on(event: string, listener: SimEventListener): () => void
  emit(event: string, payload?: unknown): void
  /** Every event emitted so far, oldest first (for `state()` and asserts). */
  history(): ReadonlyArray<{ event: string; payload: unknown }>
}

export function createEventBus(
  options: { historyLimit?: number } = {}
): SimEventBus {
  const limit = options.historyLimit ?? 500
  const listeners = new Map<string, Set<SimEventListener>>()
  const log: Array<{ event: string; payload: unknown }> = []
  return {
    on(event, listener) {
      let set = listeners.get(event)
      if (!set) listeners.set(event, (set = new Set()))
      set.add(listener)
      return () => set.delete(listener)
    },
    emit(event, payload) {
      log.push({ event, payload })
      if (log.length > limit) log.splice(0, log.length - limit)
      // A Set, so emitting "*" itself reaches each wildcard listener once.
      for (const key of new Set([event, "*"]))
        for (const listener of [...(listeners.get(key) ?? [])])
          listener(event, payload)
    },
    history: () => log.slice(),
  }
}
