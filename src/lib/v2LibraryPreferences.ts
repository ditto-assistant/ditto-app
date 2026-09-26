import type { V2FileLayout } from "@/lib/v2FilePreferences"

/**
 * Library view settings that belong to the DEVICE, not the account: a phone
 * and a desktop reasonably want different views of the same library. Stars
 * stay in the per-account, per-graph file preferences.
 */
export interface V2LibraryPreferences {
  /** Undefined until the person picks one; callers fall back to the legacy per-graph layout. */
  layout?: V2FileLayout
  showHidden: boolean
}

type PreferenceStorage = Pick<Storage, "getItem" | "setItem">

export const V2_LIBRARY_PREFERENCES_KEY = "ditto.v2.library.v1"

function browserStorage(): PreferenceStorage | null {
  return typeof localStorage === "undefined" ? null : localStorage
}

export function readV2LibraryPreferences(
  storage: PreferenceStorage | null = browserStorage()
): V2LibraryPreferences {
  const empty: V2LibraryPreferences = { showHidden: false }
  if (!storage) return empty
  try {
    const raw: unknown = JSON.parse(
      storage.getItem(V2_LIBRARY_PREFERENCES_KEY) || "null"
    )
    if (!raw || typeof raw !== "object") return empty
    const data = raw as Partial<V2LibraryPreferences>
    return {
      layout:
        data.layout === "grid" || data.layout === "list"
          ? data.layout
          : undefined,
      showHidden: data.showHidden === true,
    }
  } catch {
    return empty
  }
}

export function writeV2LibraryPreferences(
  preferences: V2LibraryPreferences,
  storage: PreferenceStorage | null = browserStorage()
): boolean {
  if (!storage) return false
  try {
    storage.setItem(V2_LIBRARY_PREFERENCES_KEY, JSON.stringify(preferences))
    return true
  } catch {
    return false
  }
}
