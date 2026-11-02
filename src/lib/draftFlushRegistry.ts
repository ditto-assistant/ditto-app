/**
 * A dependency-free seam between the composer-draft store and anything that
 * needs to get drafts written before the page goes away.
 *
 * `updateService` must be able to flush drafts before it activates an update,
 * but it must NOT import the draft store: that would pull the whole API client
 * chain (fetch, auth, device id) into the module that registers the service
 * worker, which runs before any of it is needed. The store registers itself
 * here instead, and nothing in this file imports anything.
 */

type Flusher = () => Promise<void>
type PendingCheck = () => boolean

let flusher: Flusher | null = null
let pendingCheck: PendingCheck | null = null

export const registerDraftFlush = (
  flush: Flusher,
  hasPending: PendingCheck
): void => {
  flusher = flush
  pendingCheck = hasPending
}

/** True when a keystroke is still waiting to become a network write. */
export const hasUnflushedDrafts = (): boolean => pendingCheck?.() ?? false

/** Resolves once every pending draft write has been issued (or immediately). */
export const flushRegisteredDrafts = (): Promise<void> =>
  flusher?.() ?? Promise.resolve()
