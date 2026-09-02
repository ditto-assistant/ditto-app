import { type MainSurface, settingsReturnSurface } from "@/hooks/useHomeScreen"
import type { PrimarySurfaceDestination } from "@/hooks/useSurfaceCoordinator"

export type V2PrimaryDestination = PrimarySurfaceDestination

// Keep every V2 responsive branch aligned with Tailwind's `lg` breakpoint.
// A shared query prevents the shell and its nested surfaces from disagreeing
// about whether a 960-1023px tablet is in desktop mode.
export const V2_DESKTOP_MEDIA_QUERY = "(min-width: 1024px)"

export interface V2DestinationDefinition {
  id: V2PrimaryDestination
  label: string
  path: "/" | "/friends" | "/files" | "/search"
}

// Keep route ids stable while presenting the approved navigation language.
// "Storage" remains reserved for provider, connection, quota, and Settings
// terminology.
export const V2_DOCK_DESTINATIONS: readonly V2DestinationDefinition[] = [
  { id: "chats", label: "Chats", path: "/" },
  { id: "files", label: "Folders", path: "/files" },
  { id: "friends", label: "Social", path: "/friends" },
]

export const V2_SEARCH_DESTINATION: V2DestinationDefinition = {
  id: "search",
  label: "Search",
  path: "/search",
}

export const V2_PRIMARY_DESTINATIONS: readonly V2DestinationDefinition[] = [
  ...V2_DOCK_DESTINATIONS,
  V2_SEARCH_DESTINATION,
]

export function v2DestinationForSurface(
  surface: MainSurface
): V2PrimaryDestination | null {
  switch (surface) {
    case "new-chat":
    case "chat":
      return "chats"
    case "friends":
      return "friends"
    case "files":
    case "memories":
      return "files"
    case "search":
      return "search"
    case "settings":
      return v2DestinationForSurface(settingsReturnSurface()) ?? "chats"
    default:
      return null
  }
}

export function shouldShowV2Dock(_surface: MainSurface): boolean {
  return true
}

/**
 * The composer belongs to active chats, Search, and the desktop chat home.
 *
 * Narrow Chats home is the conversation directory, so that list owns the
 * available space above the persistent dock. Once a thread is active, the
 * composer returns. Desktop Chats home keeps the composer because the thread
 * directory already lives in the sidebar.
 *
 * Search keeps it because the two inputs do different jobs: the search field
 * filters instantly and asks Ditto about the query, while the composer starts
 * an ordinary chat. Hiding it made Search a dead end — you could find
 * something and then had to navigate away to say anything about it.
 *
 * Every other surface keeps its full height for browsing and editing;
 * generated interactions render in Gen UI cards rather than borrowing the
 * composer.
 */
export function shouldShowV2Composer(
  surface: MainSurface,
  _filesView: "list" | "create" | "editor" = "list",
  isDesktop = true
): boolean {
  switch (surface) {
    case "new-chat":
      return isDesktop
    case "chat":
    case "search":
      return true
    case "files":
    case "settings":
    case "friends":
    case "memories":
    case "agent-tasks":
      return false
  }
}

// The V2 shell is the only shell. The `?shell=` selector, its `ditto.appShell`
// localStorage pin, and the legacy Mobile/Desktop layouts it used to gate are
// gone — `?shell=v2` and `?shell=legacy` are now inert query params that every
// surface ignores, so links reviewers have already pasted around keep working
// and land in the same place a bare URL does.
export const LEGACY_APP_SHELL_STORAGE_KEY = "ditto.appShell"

/**
 * Drop the pin the old `?shell=` selector left behind. Anyone who previously
 * opened `?shell=legacy` has `legacy` written to localStorage; nothing reads it
 * anymore, so this is only housekeeping — it keeps a stale key from looking
 * load-bearing to the next person who opens devtools.
 */
export function clearLegacyAppShellPreference(): void {
  if (typeof window === "undefined") return
  try {
    window.localStorage.removeItem(LEGACY_APP_SHELL_STORAGE_KEY)
  } catch {
    // A blocked localStorage just leaves an inert key behind.
  }
}
