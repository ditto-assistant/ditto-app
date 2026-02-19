/**
 * Shared auth utilities for logout cleanup.
 *
 * Why this exists: logout handlers in SettingsSidebarContent and Settings.tsx
 * both need to clear localStorage while preserving certain keys. A single
 * source of truth prevents drift when new keys are added.
 */

/** Keys that should survive logout (user prefs / local-only data) */
export const LOGOUT_PRESERVED_KEYS = ["hasSeenTOS", "ditto:goals"] as const

/**
 * Clears localStorage, preserving the keys in LOGOUT_PRESERVED_KEYS.
 * Add new preserved keys to that constant — one change covers both logout paths.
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
