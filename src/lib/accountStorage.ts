/** localStorage entries kept for one account: the prefix, then its uid. */
export const LAST_EVENTS_STORAGE_PREFIX = "ditto:chat-socket:last-events:"
export const PENDING_DELETES_STORAGE_PREFIX = "ditto:pending-message-deletes:"

const PREFIXES = [LAST_EVENTS_STORAGE_PREFIX, PENDING_DELETES_STORAGE_PREFIX]

/** Whether `key` holds such an entry for one of these accounts. */
export function isStoredForAccount(key: string, uids: string[]): boolean {
  return uids.some((uid) => PREFIXES.some((prefix) => key === prefix + uid))
}

/** Delete them for an account that was signed out or removed here. */
export function forgetAccountStorage(uid: string): void {
  if (!uid) return
  for (const prefix of PREFIXES) {
    try {
      localStorage.removeItem(prefix + uid)
    } catch {
      // Storage may be blocked; then nothing was stored either.
    }
  }
}
