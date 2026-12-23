import type { FileSort } from "@/components/files/filesState"
import type { FileLayout } from "@/lib/filePreferences"

/**
 * Library view settings that belong to the DEVICE, not the account: a phone
 * and a desktop reasonably want different views of the same library. Stars
 * stay in the per-account, per-graph file preferences.
 */
export interface LibraryPreferences {
  /** Undefined until the person picks one; callers fall back to the legacy per-graph layout. */
  layout?: FileLayout
  /** Undefined until the person picks one; callers default to "date". */
  sort?: FileSort
  showHidden: boolean
}

function isFileSort(value: unknown): value is FileSort {
  return value === "name" || value === "date" || value === "size"
}

type PreferenceStorage = Pick<Storage, "getItem" | "setItem">

export const LIBRARY_PREFERENCES_KEY = "ditto.v2.library.v1"

function browserStorage(): PreferenceStorage | null {
  return typeof localStorage === "undefined" ? null : localStorage
}

export function readLibraryPreferences(
  storage: PreferenceStorage | null = browserStorage()
): LibraryPreferences {
  const empty: LibraryPreferences = { showHidden: false }
  if (!storage) return empty
  try {
    const raw: unknown = JSON.parse(
      storage.getItem(LIBRARY_PREFERENCES_KEY) || "null"
    )
    if (!raw || typeof raw !== "object") return empty
    const data = raw as Partial<LibraryPreferences>
    return {
      layout:
        data.layout === "grid" || data.layout === "list"
          ? data.layout
          : undefined,
      sort: isFileSort(data.sort) ? data.sort : undefined,
      showHidden: data.showHidden === true,
    }
  } catch {
    return empty
  }
}

export function writeLibraryPreferences(
  preferences: LibraryPreferences,
  storage: PreferenceStorage | null = browserStorage()
): boolean {
  if (!storage) return false
  try {
    storage.setItem(LIBRARY_PREFERENCES_KEY, JSON.stringify(preferences))
    return true
  } catch {
    return false
  }
}
