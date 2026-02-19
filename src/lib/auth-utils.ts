/**
 * Shared auth utilities for logout cleanup.
 *
 * Why this exists: logout handlers in SettingsSidebarContent and Settings.tsx
 * both need to clear localStorage while preserving certain keys. A single
 * source of truth prevents drift when new keys are added.
 */

/**
 * Keys that should survive logout.
 *
 * Decision matrix (see #833):
 * - "hasSeenTOS"           — local-only flag, must persist to avoid re-prompting
 * - "ditto:goals"          — goals set before signing in survive the flow
 * - "ditto-ui-theme"       — device pref (dark/light), not tied to account
 * - "fontSizePreference"   — device pref, not tied to account
 * - "ditto_camera_group"   — camera hardware selection, device-level
 * - "ditto_camera_back_lens" — camera lens selection, device-level
 * - "ditto_camera_preference" — legacy camera pref, device-level
 * - "ditto_device_id"      — identifies the device for push notifications
 */
export const LOGOUT_PRESERVED_KEYS = [
  "hasSeenTOS",
  "ditto:goals",
  "ditto-ui-theme",
  "fontSizePreference",
  "ditto_camera_group",
  "ditto_camera_back_lens",
  "ditto_camera_preference",
  "ditto_device_id",
] as const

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
