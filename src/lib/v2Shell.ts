import { type MainSurface, settingsReturnSurface } from "@/hooks/useHomeScreen"
import type { PrimarySurfaceDestination } from "@/hooks/useSurfaceCoordinator"

export type V2PrimaryDestination = PrimarySurfaceDestination

export interface V2DestinationDefinition {
  id: V2PrimaryDestination
  label: string
  path: "/" | "/friends" | "/files" | "/search"
}

// Product-language invariant: the primary destination is Files. "Storage" is
// reserved for provider, connection, quota, and Settings terminology.
export const V2_DOCK_DESTINATIONS: readonly V2DestinationDefinition[] = [
  { id: "chats", label: "Chats", path: "/" },
  { id: "files", label: "Files", path: "/files" },
  { id: "friends", label: "Friends", path: "/friends" },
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

/**
 * Only surfaces with a genuine master-detail relationship earn the full
 * desktop sidebar. Browser-style surfaces already own their directory and
 * controls in the main pane, so they use the compact global rail instead.
 */
export function shouldShowV2MasterSidebar(surface: MainSurface): boolean {
  switch (surface) {
    case "new-chat":
    case "chat":
    case "friends":
    case "settings":
      return true
    case "files":
    case "memories":
    case "search":
    case "agent-tasks":
      return false
  }
}

export function shouldShowV2Dock(_surface: MainSurface): boolean {
  return true
}

/**
 * The command composer is part of the persistent V2 shell. Ditto remains
 * available without making the user leave the current primary surface.
 */
export function shouldShowV2Composer(_surface: MainSurface): boolean {
  return true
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
