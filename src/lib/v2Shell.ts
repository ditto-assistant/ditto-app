import { activeCodeThreadId } from "@/lib/codeThreads"
import { agentTasksView, type MainSurface } from "@/hooks/useHomeScreen"
import { msg } from "@/i18n"
import type { PrimarySurfaceDestination } from "@/hooks/useSurfaceCoordinator"
import { studioPreviewEnabled } from "@/lib/studioPreview"

export type V2PrimaryDestination = PrimarySurfaceDestination

// Keep every V2 responsive branch aligned with Tailwind's `lg` breakpoint.
// A shared query prevents the shell and its nested surfaces from disagreeing
// about whether a 960-1023px tablet is in desktop mode.
export const V2_DESKTOP_MEDIA_QUERY = "(min-width: 1024px)"

export interface V2DestinationDefinition {
  id: V2PrimaryDestination
  label: string
  path:
    | "/"
    | "/code"
    | "/friends"
    | "/files/recents"
    | "/studio"
    | "/ai/agents"
    | "/connections/apps"
    | "/temporary"
}

// Keep route ids stable while presenting the approved navigation language.
// "Storage" remains reserved for provider, connection, quota, and Settings
// terminology.
// Labels are marked with `msg()` for extraction and translated at render time
// by the consuming component — these definitions are module-level constants and
// have no reactive scope of their own.
export const V2_DOCK_DESTINATIONS: readonly V2DestinationDefinition[] = [
  { id: "chats", label: msg("Chats"), path: "/" },
  { id: "files", label: msg("Library"), path: "/files/recents" },
  { id: "friends", label: msg("Friends"), path: "/friends" },
]

export const V2_TEMPORARY_DESTINATION: V2DestinationDefinition = {
  id: "temporary",
  label: msg("Temporary"),
  path: "/temporary",
}

/**
 * Every destination a navigation control can render. Lookups go through this
 * registry, never through the visible list, so moving an entry into "More"
 * cannot leave a button pointing at a definition that no longer exists.
 */
export const V2_CODE_DESTINATION: V2DestinationDefinition = {
  id: "code",
  label: msg("Code"),
  path: "/code",
}

export const V2_STUDIO_DESTINATION: V2DestinationDefinition = {
  id: "studio",
  label: msg("Studio"),
  path: "/studio",
}

export const V2_ALL_DESTINATIONS: readonly V2DestinationDefinition[] = [
  V2_DOCK_DESTINATIONS[0],
  V2_DOCK_DESTINATIONS[1],
  { id: "ai", label: msg("Customize"), path: "/ai/agents" },
  { id: "connections", label: msg("Connections"), path: "/connections/apps" },
  V2_DOCK_DESTINATIONS[2],
  V2_TEMPORARY_DESTINATION,
  V2_CODE_DESTINATION,
  ...(studioPreviewEnabled ? [V2_STUDIO_DESTINATION] : []),
]

/**
 * The top of the sidebar: content first, configuration folded into one
 * Customize entry (Agents & AI + Connections share it, with a switch at the
 * top of the page). Friends, Temporary chat and Archive live under More.
 */
export const V2_PRIMARY_DESTINATIONS: readonly V2DestinationDefinition[] = [
  V2_DOCK_DESTINATIONS[0],
  V2_CODE_DESTINATION,
  ...(studioPreviewEnabled ? [V2_STUDIO_DESTINATION] : []),
  V2_DOCK_DESTINATIONS[1],
  V2_ALL_DESTINATIONS[2],
]

/** Destinations reached from the sidebar's More menu. */
export const V2_MORE_DESTINATIONS: readonly V2PrimaryDestination[] = [
  "friends",
  "temporary",
]

/** Customize is one entry for two surfaces. */
export function v2NavigationEntryIsCurrent(
  entry: V2PrimaryDestination,
  current: V2PrimaryDestination | null
): boolean {
  if (entry === "ai") return current === "ai" || current === "connections"
  return entry === current
}

export function v2DestinationForSurface(
  surface: MainSurface
): V2PrimaryDestination | null {
  switch (surface) {
    case "chat":
      // A Ditto Code task is a chat thread; while one is open the rail is on
      // Code, with the task list beside it.
      return activeCodeThreadId() ? "code" : "chats"
    case "new-chat":
    case "archived":
      return "chats"
    case "friends":
      return "friends"
    case "agent-tasks":
      // One surface, two pages: Ditto Code mode, or the Tasks folder that
      // still lives in the Library.
      return agentTasksView() === "code" ? "code" : "files"
    case "files":
    case "memories":
      return "files"
    case "studio":
      return studioPreviewEnabled ? "studio" : null
    case "temporary":
      return "temporary"
    case "ai":
      return "ai"
    case "connections":
      return "connections"
    case "settings":
      return null
    default:
      return null
  }
}

/**
 * The desktop context panel shows the chat list for every surface except the
 * ones with a panel of their own: the Library (folders), Customize (Agents &
 * AI, Connections) and Settings. Those use the compact panel width.
 */
export function v2PanelShowsChats(surface: MainSurface): boolean {
  if (surface === "settings") return false
  const destination = v2DestinationForSurface(surface)
  return (
    destination !== "files" &&
    destination !== "studio" &&
    destination !== "code" &&
    destination !== "ai" &&
    destination !== "connections"
  )
}

export function shouldShowV2ChatHistory(surface: MainSurface): boolean {
  return ["chat", "new-chat", "temporary", "archived"].includes(surface)
}

export function shouldShowV2Dock(_surface: MainSurface): boolean {
  return true
}

/**
 * The composer belongs to active chats, Temporary Chats, and the desktop chat
 * home.
 *
 * Narrow Chats home is the conversation directory, so that list owns the
 * available space above the persistent dock. Once a thread is active, the
 * composer returns. Desktop Chats home keeps the composer because the thread
 * directory already lives in the sidebar.
 *
 * A temporary chat IS a chat — it borrows the same composer, with its draft
 * kept apart from the ordinary chat draft so switching surfaces never leaks
 * one into the other.
 *
 * Every other surface keeps its full height for browsing and editing;
 * generated interactions render in Gen UI cards rather than borrowing the
 * composer.
 */
export function shouldShowV2Composer(
  surface: MainSurface,
  _filesView: "list" | "create" | "editor" = "list",
  isDesktop = true,
  hasPendingChat = false,
  // Code mode's start view (no task open) writes new tasks with the chat
  // composer; every other agent-tasks view keeps it hidden.
  codeStartView = false
): boolean {
  if (surface === "agent-tasks" && codeStartView) return true
  switch (surface) {
    case "new-chat":
      return isDesktop || hasPendingChat
    case "chat":
    case "temporary":
      return true
    case "files":
    case "studio":
    case "settings":
    case "ai":
    case "connections":
    case "archived":
    case "friends":
    case "memories":
    case "agent-tasks":
    // The remote browser is a portal overlay; it never becomes the main
    // surface, but MainSurface carries it for the /browser deep link.
    case "browser":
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
