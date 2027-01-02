/** localStorage entries kept for one account: the prefix, then its uid. */
export const LAST_EVENTS_STORAGE_PREFIX = "ditto:chat-socket:last-events:"
export const PENDING_DELETES_STORAGE_PREFIX = "ditto:pending-message-deletes:"

/** Delete them for an account that was signed out or removed here. */
export function forgetAccountStorage(uid: string): void {
  if (!uid) return
  for (const prefix of [
    LAST_EVENTS_STORAGE_PREFIX,
    PENDING_DELETES_STORAGE_PREFIX,
  ]) {
    try {
      localStorage.removeItem(prefix + uid)
    } catch {
      // Storage may be blocked; then nothing was stored either.
    }
  }
}
