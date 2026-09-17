import {
  type MainSurface,
  type MemoriesTab,
  normalizeMemoriesTab,
  normalizeSettingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"

/**
 * Clean-path URL contract for the app's main surfaces.
 *
 * The "page" a user is on is the `mainSurface` signal (plus the active thread
 * for chat, and the settings/memories subtab). These helpers translate that
 * state to and from the browser path so a refresh restores the view and links
 * are shareable between logged-in users.
 *
 *   /                    new-chat (home)
 *   /chat                chat surface, main thread
 *   /chat/:threadId      chat surface, specific thread
 *   /friends             friends
 *   /browser             persistent remote browser
 *   /files               files
 *   /files/memories      Memories folder and graph files
 *   /files/graph         memory graph
 *   /files/insights      memory insights
 *   /temporary           temporary chats (legacy /search redirects here)
 *   /settings[/:tab]     settings
 *   /memories[/:tab]     memories
 *   /agents              agent-tasks
 *
 * Entity-bound modals (memory node viewer, subject viewer) hold full fetched
 * objects rather than re-fetchable ids, so they are intentionally not part of
 * this contract yet.
 */

export interface ParsedView {
  surface: MainSurface
  /** Only meaningful when `surface === "chat"`. */
  threadId: string | null
  /** Settings or memories subtab parsed from the path, when present. */
  settingsTab: SettingsSurfaceTab | null
  memoriesTab: MemoriesTab | null
}

/** Only an ordinary app entry asks for a fresh personal Main child draft.
 * Graph, onboarding, notification, legacy modal and unknown query parameters
 * are intentional destinations. Presentation-only simulator flags are safe.
 * This is a launch policy, not the meaning of navigating back to the directory.
 */
export function isDefaultChatLaunch(location: {
  pathname: string
  search: string
  hash: string
}): boolean {
  if (!/^\/(?:chat\/?)?$/.test(location.pathname) || location.hash) return false
  const params = new URLSearchParams(location.search)
  return [...params.keys()].every((key) =>
    ["shell", "snapshotTheme"].includes(key)
  )
}

/** Map a browser pathname to the view it represents. Unknown paths fall home. */
export function parsePathToView(pathname: string): ParsedView {
  const segments = pathname.replace(/^\/+|\/+$/g, "").split("/")
  const head = segments[0] ?? ""
  const sub = segments[1] ?? ""

  switch (head) {
    case "chat":
      return {
        surface: "chat",
        threadId: sub ? decodeURIComponent(sub) : null,
        settingsTab: null,
        memoriesTab: null,
      }
    case "files":
      if (sub === "memories") {
        return {
          surface: "memories",
          threadId: null,
          settingsTab: null,
          memoriesTab: "subjects",
        }
      }
      if (sub === "graph") {
        return {
          surface: "memories",
          threadId: null,
          settingsTab: null,
          memoriesTab: "map",
        }
      }
      if (sub === "insights") {
        return {
          surface: "memories",
          threadId: null,
          settingsTab: null,
          memoriesTab: "insights",
        }
      }
      return {
        surface: "files",
        threadId: null,
        settingsTab: null,
        memoriesTab: null,
      }
    case "friends":
      return {
        surface: "friends",
        threadId: null,
        settingsTab: null,
        memoriesTab: null,
      }
    case "browser":
      return {
        surface: "browser",
        threadId: null,
        settingsTab: null,
        memoriesTab: null,
      }
    // /search is the retired Search pane; old links land on what replaced it.
    case "search":
    case "temporary":
      return {
        surface: "temporary",
        threadId: null,
        settingsTab: null,
        memoriesTab: null,
      }
    case "settings":
      return {
        surface: "settings",
        threadId: null,
        settingsTab: normalizeSettingsSurfaceTab(sub),
        memoriesTab: null,
      }
    case "memories":
      return {
        surface: "memories",
        threadId: null,
        settingsTab: null,
        memoriesTab: normalizeMemoriesTab(sub),
      }
    case "agents":
      return {
        surface: "agent-tasks",
        threadId: null,
        settingsTab: null,
        memoriesTab: null,
      }
    case "automations":
      // Back-compat: the Code Mode docs page used to live at
      // /automations/code-mode. It is now the Settings → Code Mode tab, so send
      // the old path there. Automations itself is /settings/automations.
      if (sub === "code-mode") {
        return {
          surface: "settings",
          threadId: null,
          settingsTab: "code-mode",
          memoriesTab: null,
        }
      }
      return {
        surface: "new-chat",
        threadId: null,
        settingsTab: null,
        memoriesTab: null,
      }
    default:
      // "" (root) and any unrecognized path resolve to the home surface.
      return {
        surface: "new-chat",
        threadId: null,
        settingsTab: null,
        memoriesTab: null,
      }
  }
}

/** Build the canonical path for the current view state. */
export function buildViewPath(args: {
  surface: MainSurface
  threadId: string | null
  settingsTab: SettingsSurfaceTab
  memoriesTab: MemoriesTab
}): string {
  switch (args.surface) {
    case "chat":
      return args.threadId
        ? `/chat/${encodeURIComponent(args.threadId)}`
        : "/chat"
    case "files":
      return "/files"
    case "friends":
      return "/friends"
    case "browser":
      return "/browser"
    case "temporary":
      return "/temporary"
    case "settings":
      // The inference-endpoints tab is branded "Router" in the UI, so its
      // canonical URL is /settings/router even though the internal tab id
      // (and every backend/DB/API identifier) stays "endpoints".
      // parsePathToView maps both /settings/router and the legacy
      // /settings/endpoints back to the "endpoints" tab.
      if (args.settingsTab === "groups") return "/settings/dittos"
      if (args.settingsTab === "endpoints") return "/settings/router"
      return `/settings/${args.settingsTab}`
    case "memories":
      switch (args.memoriesTab) {
        case "subjects":
          return "/files/memories"
        case "insights":
          return "/files/insights"
        case "map":
        default:
          return "/files/graph"
      }
    case "agent-tasks":
      return "/agents"
    case "new-chat":
    default:
      return "/"
  }
}
