/**
 * Open/closed state for the sidebar's connector folders (Telegram, Slack, …).
 *
 * One connector can contribute dozens of conversations, so each connector's
 * threads sit in a folder. Only the user's explicit open/closed choices are
 * stored here; the sidebar decides the default for folders without one.
 */

/**
 * Explicit per-folder open/closed choices persist under this key; anything
 * absent follows the sidebar's default.
 */
export const CONNECTOR_FOLDER_PREFS_KEY = "ditto:sidebar:connector-folder-prefs"

/**
 * The V2 sidebar's original storage: an array of explicitly COLLAPSED keys.
 * Read once for migration into the shared prefs record, never written again.
 */
export const COLLAPSED_CONNECTOR_FOLDERS_KEY =
  "ditto:sidebar:collapsed-connector-folders"

/**
 * Explicit per-folder open/closed choices, persisted across reloads.
 *
 * Only folders the user has actually toggled appear here, so a folder the
 * user deliberately opened or closed stays that way regardless of how it
 * grows. Folds the V2 sidebar's legacy collapsed-keys array in as explicit
 * "closed" choices so an existing collapse survives the model change.
 */
export function loadConnectorFolderPrefs(): Record<string, boolean> {
  try {
    const out: Record<string, boolean> = {}
    // Migration first, so a real pref written under the shared key wins.
    const legacyRaw = localStorage.getItem(COLLAPSED_CONNECTOR_FOLDERS_KEY)
    if (legacyRaw) {
      const legacy: unknown = JSON.parse(legacyRaw)
      if (Array.isArray(legacy)) {
        for (const key of legacy) {
          if (typeof key === "string") out[key] = false
        }
      }
    }
    const raw = localStorage.getItem(CONNECTOR_FOLDER_PREFS_KEY)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(
          parsed as Record<string, unknown>
        )) {
          if (typeof v === "boolean") out[k] = v
        }
      }
    }
    return out
  } catch {
    // Private mode / disabled storage / corrupt value: folder state is a
    // convenience, never a correctness requirement.
    return {}
  }
}

export function persistConnectorFolderPrefs(
  prefs: Record<string, boolean>
): void {
  try {
    localStorage.setItem(CONNECTOR_FOLDER_PREFS_KEY, JSON.stringify(prefs))
  } catch {
    /* private mode / quota — collapse state just won't persist */
  }
}
