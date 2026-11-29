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
  DEFAULT_SETTINGS_TAB,
  isLegacyCustomizePrefix,
  LEGACY_CUSTOMIZE_PREFIXES,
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
 *   /settings[/:tab]     settings, including the pages that were Customize
 *                        (instructions, spaces, models, workflows, Ditto Code,
 *                        agents, apps, MCP)
 *   /memories[/:tab]     memories
 *   /ai[/:tab], /connections[/:tab], /customize[/:tab]
 *                        retired Customize URLs; they open the same page in
 *                        Settings and are replaced by its /settings URL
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

/** The app root and the bare Main chat path open on the mobile agents home. */
export function isMobileHomePath(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "") || "/"
  return path === "/" || path === "/chat" || path === "/chats"
}

/** Only an ordinary app entry selects the default personal Main chat.
 * Graph, onboarding, notification, legacy modal and unknown query parameters
 * are intentional destinations. Presentation-only simulator flags are safe.
 * Both `/` and its canonical no-thread path `/chat` count as default launches
 * so remounting after URL canonicalization preserves pending drafts and open
 * notifications identically.
 */
export function isDefaultHomeLaunch(location: {
  pathname: string
  search: string
  hash: string
}): boolean {
  const normalizedPath =
    location.pathname.length > 1
      ? location.pathname.replace(/\/+$/, "")
      : location.pathname
  if ((normalizedPath !== "/" && normalizedPath !== "/chat") || location.hash) {
    return false
  }
  const params = new URLSearchParams(location.search)
  return [...params.keys()].every((key) =>
    ["shell", "snapshotTheme"].includes(key)
  )
}

/**
 * First path segments the shell owns, including legacy aliases. Analytics
 * redacts pageview paths against this list (analytics.privacy.test.ts).
 */
export const VIEW_PATH_HEADS: ReadonlySet<string> = new Set([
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
  // Retired Customize prefixes (DITTO-2472); they redirect into Settings.
  "ai",
  "connections",
  "customize",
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

const WORKFLOWS_PATHS = new Set([
  "/settings/workflows",
  "/settings/recipes",
  "/ai/workflows",
  "/customize/workflows",
])

/** Workflows URLs used by notifications and shared links. */
export function isWorkflowsPath(pathname: string): boolean {
  return WORKFLOWS_PATHS.has(pathname)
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
        surface: studioPreviewEnabled ? "studio" : "chat",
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
    case "connections":
    case "customize": {
      // Customize was folded into Settings (DITTO-2472). Its old links open the
      // same page there; a bare prefix opens the page it used to open first.
      // ViewUrlSync replaces the address with the /settings URL, so the old
      // one never becomes a Back entry of its own.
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
        surface: "settings",
        threadId: null,
        settingsTab:
          tab ??
          (isLegacyCustomizePrefix(head)
            ? LEGACY_CUSTOMIZE_PREFIXES[head]
            : DEFAULT_SETTINGS_TAB),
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
        surface: "settings",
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
        surface: "chat",
        threadId: null,
        settingsTab: null,
        memoriesTab: null,
      }
    default:
      // Root "/" preserves the new-chat / chat-directory surface on replay and
      // browser navigation (initial app launch at "/" is routed to Main by
      // ViewUrlSync via openMainLaunch). Legacy aliases such as "/chats" and
      // unrecognized non-root paths open Main Ditto's conversation.
      return {
        surface: pathname.replace(/\/+$/, "") === "" ? "new-chat" : "chat",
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
      // Friends and Archive are pages of their own; every other tab, including
      // the former Customize pages, is /settings/<tab>.
      return navigationPathForTab(args.settingsTab)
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
