import type { FileCategory } from "@/components/files/filesState"
import { studioPreviewEnabled } from "@/lib/studioPreview"
import {
  type FilesMemoryView,
  type MainSurface,
  type MemoriesTab,
  normalizeMemoriesTab,
  normalizeSettingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import {
  getNavigationSpaceDefaultTab,
  getSettingsTabSpace,
  isNavigationSpaceTab,
  navigationPathForTab,
} from "@/lib/navigationSpaces"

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
 *   /studio              Studio internal preview (when enabled)
 *   /files/memories      Memories folder and graph files
 *   /files/graph         memory graph
 *   /files/insights      memory insights
 *   /files/about-you     what Ditto knows about you
 *   /temporary           temporary chats (legacy /search redirects here)
 *   /settings[/:tab]     settings
 *   /memories[/:tab]     memories
 *   /ai[/:tab]           agents, workflows, memory spaces, models
 *   /connections[/:tab]  connected apps, tools, devices, and storage
 *   /chat/archive        archived conversations
 *   /files/tasks         task execution (legacy /agents redirects here)
 *   /code                Ditto Code mode (the agent-tasks surface's Code view;
 *                        /tasks is an alias)
 *
 * Entity-bound modals (memory node viewer, subject viewer) hold full fetched
 * objects rather than re-fetchable ids, so they are intentionally not part of
 * this contract yet.
 */

export interface ParsedView {
  surface: MainSurface
  filesCategory?: FileCategory
  filesMemoryView?: FilesMemoryView
  artifactId?: string | null
  ownerAgentId?: string | null
  /** `agent-tasks` only: the path named Ditto Code mode, not the Tasks folder. */
  codeView?: boolean
  /** Only meaningful when `surface === "chat"`. */
  threadId: string | null
  /** Settings or memories subtab parsed from the path, when present. */
  settingsTab: SettingsSurfaceTab | null
  memoriesTab: MemoriesTab | null
}

/** Only an ordinary app entry asks for a fresh personal Main child draft.
 * Graph, onboarding, notification, legacy modal and unknown query parameters
 * are intentional destinations. Presentation-only simulator flags are safe.
 * `/chat` is not an entry: it is the canonical path of the Main chat itself
 * (see `buildViewPath`), so a refresh or shared link reopens Main's history.
 * This is a launch policy, not the meaning of navigating back to the directory.
 */
export function isDefaultChatLaunch(location: {
  pathname: string
  search: string
  hash: string
}): boolean {
  if (location.pathname !== "/" || location.hash) return false
  const params = new URLSearchParams(location.search)
  return [...params.keys()].every((key) =>
    ["shell", "snapshotTheme"].includes(key)
  )
}

/** First path segments the shell owns, including legacy aliases. */
const VIEW_PATH_HEADS = new Set([
  "",
  "chat",
  // Legacy home alias (see onboardingGateDecision HOME_PATHS); falls home.
  "chats",
  "files",
  "friends",
  "studio",
  "browser",
  "search",
  "temporary",
  "ai",
  "connections",
  "settings",
  "memories",
  "code",
  "tasks",
  "agents",
  "automations",
])

/**
 * Whether the shell has a surface for this path. Anything else is a broken or
 * mistyped link and shows a not-found page instead of quietly opening home.
 * Unknown subtabs of a known surface still normalize to its default tab.
 */
export function isKnownViewPath(pathname: string): boolean {
  const head = pathname.replace(/^\/+|\/+$/g, "").split("/")[0] ?? ""
  return VIEW_PATH_HEADS.has(head)
}

/** Map a browser pathname to the view it represents. Unknown paths fall home. */
export function parsePathToView(pathname: string, search = ""): ParsedView {
  const segments = pathname.replace(/^\/+|\/+$/g, "").split("/")
  const head = segments[0] ?? ""
  const sub = segments[1] ?? ""

  switch (head) {
    case "chat":
      if (sub === "archive")
        return {
          surface: "archived",
          threadId: null,
          settingsTab: null,
          memoriesTab: null,
        }
      return {
        surface: "chat",
        threadId: sub ? safeDecodeRouteSegment(sub) : null,
        settingsTab: null,
        memoriesTab: null,
      }
    case "files":
      if (sub === "tasks")
        return {
          surface: "agent-tasks",
          threadId: null,
          settingsTab: null,
          memoriesTab: null,
        }
      if (sub === "memories") {
        return {
          surface: "memories",
          filesMemoryView: "list",
          threadId: null,
          settingsTab: null,
          memoriesTab: "subjects",
        }
      }
      if (sub === "graph") {
        return {
          surface: "memories",
          filesMemoryView: "graph",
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
      if (sub === "about-you") {
        return {
          surface: "memories",
          threadId: null,
          settingsTab: null,
          memoriesTab: "facts",
        }
      }
      return {
        surface: "files",
        filesCategory: normalizeFilesCategory(sub),
        artifactId: new URLSearchParams(search).get("artifact"),
        ownerAgentId: new URLSearchParams(search).get("owner"),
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
    case "studio":
      return {
        surface: studioPreviewEnabled ? "studio" : "new-chat",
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
    case "ai":
    case "connections": {
      const tab = normalizeSettingsSurfaceTab(sub)
      // A page that lives somewhere else now opens where it lives, so an old
      // link survives a move between Customize's groups or out to Settings
      // (DITTO-2122). Model routing used to live at /ai/router and now lands
      // on the Settings page that links to the developer console.
      if (tab && tab !== "friends" && tab !== "archived")
        return {
          surface: getSettingsTabSpace(tab),
          threadId: null,
          settingsTab: tab,
          memoriesTab: null,
        }
      return {
        surface: head,
        threadId: null,
        settingsTab: getNavigationSpaceDefaultTab(head),
        memoriesTab: null,
      }
    }
    case "settings": {
      const tab = normalizeSettingsSurfaceTab(sub)
      if (tab === "friends")
        return {
          surface: "friends",
          threadId: null,
          settingsTab: null,
          memoriesTab: null,
        }
      if (tab === "archived")
        return {
          surface: "archived",
          threadId: null,
          settingsTab: null,
          memoriesTab: null,
        }
      return {
        surface: tab ? getSettingsTabSpace(tab) : "settings",
        threadId: null,
        settingsTab: tab,
        memoriesTab: null,
      }
    }
    case "memories":
      return {
        surface: "memories",
        threadId: null,
        settingsTab: null,
        memoriesTab: normalizeMemoriesTab(sub),
      }
    case "code":
    case "tasks":
      return {
        surface: "agent-tasks",
        codeView: true,
        threadId: null,
        settingsTab: null,
        memoriesTab: null,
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
      // /automations/code-mode, then at Settings → Code Mode. That tab was
      // removed, so send the old path to Apps like /settings/code-mode.
      // Automations itself is /settings/automations.
      if (sub === "code-mode") {
        return {
          surface: "settings",
          threadId: null,
          settingsTab: "apps",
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
  filesCategory?: FileCategory
  filesMemoryView?: FilesMemoryView
  agentTasksView?: "tasks" | "code"
}): string {
  switch (args.surface) {
    case "chat":
      return args.threadId
        ? `/chat/${encodeURIComponent(args.threadId)}`
        : "/chat"
    case "files":
      if (args.filesMemoryView === "list") return "/files/memories"
      if (args.filesMemoryView === "graph") return "/files/graph"
      return args.filesCategory && args.filesCategory !== "recents"
        ? `/files/${args.filesCategory}`
        : "/files"
    case "friends":
      return "/friends"
    case "studio":
      return studioPreviewEnabled ? "/studio" : "/"
    case "browser":
      return "/browser"
    case "temporary":
      return "/temporary"
    case "settings":
    case "ai":
    case "connections": {
      // Legacy Settings callers are canonicalized to the page's owner too.
      if (args.settingsTab === "friends") return "/friends"
      if (args.settingsTab === "archived") return "/chat/archive"
      // Every page has one owner, so a caller naming the wrong space still
      // gets the page's canonical URL.
      const space = getSettingsTabSpace(args.settingsTab)
      const tab = isNavigationSpaceTab(args.settingsTab, space)
        ? args.settingsTab
        : getNavigationSpaceDefaultTab(
            args.surface === "settings" ? space : args.surface
          )
      return navigationPathForTab(tab)
    }
    case "archived":
      return "/chat/archive"
    case "memories":
      switch (args.memoriesTab) {
        case "subjects":
          return "/files/memories"
        case "insights":
          return "/files/insights"
        case "facts":
          return "/files/about-you"
        case "map":
        default:
          return "/files/graph"
      }
    case "agent-tasks":
      return args.agentTasksView === "code" ? "/code" : "/files/tasks"
    case "new-chat":
    default:
      return "/"
  }
}

function safeDecodeRouteSegment(value: string): string | null {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}
/** `/files` alone is the Library's Suggested tab (`recents`). */
function normalizeFilesCategory(value: string): FileCategory {
  return [
    "recents",
    "favorites",
    "folders",
    "all",
    "docs",
    "projects",
    "images",
    "audio",
  ].includes(value)
    ? (value as FileCategory)
    : "recents"
}
