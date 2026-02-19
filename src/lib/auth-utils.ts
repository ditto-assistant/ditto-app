/**
 * Shared logout utilities.
 *
 * Centralizes the list of localStorage keys that should survive a logout so
 * that every call-site (sidebar, Settings modal, …) stays in sync. Fixes #819.
 */

/**
 * Keys that must be re-applied to localStorage after clearing on logout.
 *
 * Add new keys here — they will automatically be preserved by every logout
 * path that calls `clearStoragePreservingKeys`.
 */
export const LOGOUT_PRESERVED_KEYS = ["hasSeenTOS", "ditto:goals"] as const

/**
 * Clears localStorage while preserving the values for the specified keys.
 *
 * Keys with no stored value are silently skipped.
 */
export function clearStoragePreservingKeys(
  keys: readonly string[] = LOGOUT_PRESERVED_KEYS
): void {
  const preserved: Record<string, string> = {}
  for (const key of keys) {
    const value = localStorage.getItem(key)
    if (value !== null) preserved[key] = value
  }
  localStorage.clear()
  for (const [key, value] of Object.entries(preserved)) {
    localStorage.setItem(key, value)
  }
}
