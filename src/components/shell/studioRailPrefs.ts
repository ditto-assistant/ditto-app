/**
 * How the desktop/mobile studio rail lays out its chats, kept on this device.
 *
 *   view    — conversations grouped by the app they live in, or one list
 *   sort    — last activity, or unread first ("priority")
 *   collapsedSections — section headers the user folded (Pinned, Recents, …)
 *
 * Unlike the rail's organization, a folded section is pure presentation, so
 * nothing here is worth a round-trip to the account.
 */
export type StudioRailView = "apps" | "recent"
export type StudioRailSort = "updated" | "priority"

export interface StudioRailPrefs {
  view: StudioRailView
  sort: StudioRailSort
  collapsedSections: string[]
}

export const STUDIO_RAIL_PREFS_KEY = "ditto.v2.studioRail"

export const STUDIO_RAIL_DEFAULTS: StudioRailPrefs = {
  view: "apps",
  sort: "updated",
  collapsedSections: [],
}

/** Keeps only values this build understands; a newer one degrades, never throws. */
export function parseStudioRailPrefs(value: unknown): StudioRailPrefs {
  if (!value || typeof value !== "object") return { ...STUDIO_RAIL_DEFAULTS }
  const record = value as Record<string, unknown>
  return {
    view:
      record.view === "recent" || record.view === "apps"
        ? record.view
        : STUDIO_RAIL_DEFAULTS.view,
    sort:
      record.sort === "priority" || record.sort === "updated"
        ? record.sort
        : STUDIO_RAIL_DEFAULTS.sort,
    collapsedSections: Array.isArray(record.collapsedSections)
      ? record.collapsedSections.filter(
          (id): id is string => typeof id === "string"
        )
      : [],
  }
}

export function loadStudioRailPrefs(): StudioRailPrefs {
  try {
    const raw = localStorage.getItem(STUDIO_RAIL_PREFS_KEY)
    return parseStudioRailPrefs(raw ? JSON.parse(raw) : null)
  } catch {
    /* private mode or corrupt JSON — the defaults are a fine first paint */
    return { ...STUDIO_RAIL_DEFAULTS }
  }
}

export function persistStudioRailPrefs(prefs: StudioRailPrefs): void {
  try {
    localStorage.setItem(STUDIO_RAIL_PREFS_KEY, JSON.stringify(prefs))
  } catch {
    /* private mode / quota — the choice just won't survive a reload */
  }
}
