import type { FileCategory } from "@/components/files/filesState"
import { studioPreviewEnabled } from "@/lib/studioPreview"
import {
  type AppDetailRouteState,
  canonicalAppDetailSlug,
  type MessagingRouteState,
  normalizeMessagingRouteProvider,
  RESERVED_APP_SUBPATHS,
  type SidebarUrlState,
} from "@/lib/appPageRoutes"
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
 *   /files/decisions     a space's decisions and other labeled memories
 *   /temporary           temporary chats (legacy /search redirects here)
 *   /settings[/:tab]     settings, including the pages that were Customize
 *                        (instructions, spaces, models, workflows, Ditto Code,
 *                        agents, apps, MCP)
 *   /memories[/:tab]     memories
 *   /ai[/:tab], /connections[/:tab], /customize[/:tab]
 *                        retired Customize URLs; they open the same page in
 *                        Settings and are replaced by its /settings URL
 *   /todos               to-dos (?space=, ?issue=, ?pull= pick what it shows)
 *   /chat/archive        archived conversations
 *   /files/tasks         task execution (legacy /agents redirects here)
 *   /code                Ditto Code mode (the agent-tasks surface's Code view;
 *                        /tasks is an alias)
 *
 * Entity-bound modals (memory node viewer, subject viewer) hold full fetched
 * objects rather than re-fetchable ids, so they are intentionally not part of
 * this contract yet.
 */

/** Written like every file's own folder: no empty parts, and "/" between. */
function fileFolderFromSearch(search: string): string | null {
  const folder = new URLSearchParams(search).get("folder") ?? ""
  return (
    folder.replaceAll("\\", "/").split("/").filter(Boolean).join("/") || null
  )
}

export interface ParsedView {
  surface: MainSurface
  filesCategory?: FileCategory
  filesMemoryView?: FilesMemoryView
  artifactId?: string | null
  ownerAgentId?: string | null
  /** `/files/folders` only: the person's own folder that is open. */
  filesFolder?: string | null
  /** `agent-tasks` only: the path named Ditto Code mode, not the Tasks folder. */
  codeView?: boolean
  /** Only meaningful when `surface === "chat"`. */
  threadId: string | null
  /** Settings or memories subtab parsed from the path, when present. */
  settingsTab: SettingsSurfaceTab | null
  memoriesTab: MemoriesTab | null
  /** App-detail page (`/settings/apps/:appId` or `/apps/:appId`), when present. */
  appDetail?: AppDetailRouteState | null
  /** Messaging-app page (`/messages/:provider[/:conversationId]`), when present. */
  messagingApp?: MessagingRouteState | null
  /** True when `/messages/...` named an unknown or missing provider. */
  messagingAppInvalid?: boolean
  /** Explicit `?sidebar=open|closed` state from the URL, when present. */
  sidebarState?: SidebarUrlState | null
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
  "apps",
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
  "messages",
  "code",
  "tasks",
  "agents",
  "automations",
  "todos",
])

/**
 * Path heads owned exclusively by `FLAG_APP_PAGE_URLS`. Kept in
 * `VIEW_PATH_HEADS` so analytics redaction always recognizes them, while
 * `isKnownViewPath` and `parsePathToView` gate them behind `{ appPageUrls }`.
 */
export const APP_PAGE_URL_PATH_HEADS: ReadonlySet<string> = new Set([
  "apps",
  "messages",
])

/**
 * Whether a URL carries an app-detail, messaging-app, or explicit sidebar
 * state that belongs to `FLAG_APP_PAGE_URLS`.
 */
export function isAppOrMessagingUrl(pathname: string, search = ""): boolean {
  const segments = pathname.replace(/^\/+|\/+$/g, "").split("/")
  const head = segments[0] ?? ""
  const sub = segments[1] ?? ""
  const third = segments[2] ?? ""
  if (head === "messages" || head === "apps") return true
  if (head === "settings" && sub === "apps" && third !== "") return true
  if (search) {
    const params = new URLSearchParams(search)
    const sidebar = params.get("sidebar")
    if (sidebar === "open" || sidebar === "closed") return true
  }
  return false
}

/**
 * Whether the shell has a surface for this path. Anything else is a broken or
 * mistyped link and shows a not-found page instead of quietly opening home.
 * The same goes for a Settings tab or Library folder that does not exist
 * (DITTO-4210); renamed tabs resolve through `normalizeSettingsSurfaceTab`.
 * Unknown subtabs of the retired Customize prefixes still open that prefix's
 * first page.
 */
export function isKnownViewPath(
  pathname: string,
  options?: { appPageUrls?: boolean }
): boolean {
  const segments = pathname.replace(/^\/+|\/+$/g, "").split("/")
  const head = segments[0] ?? ""
  if (!options?.appPageUrls && APP_PAGE_URL_PATH_HEADS.has(head)) {
    return false
  }
  // Library paths stop at the folder or view. Artifact links carry the
  // artifact and owner in the query string. An extra segment would silently
  // open the list instead of the requested item.
  if (head === "files" && segments.length > 2) return false
  const sub = segments[1] ?? ""
  if (head === "files" && sub) {
    return FILES_LIST_ONLY_SEGMENTS.has(sub) || isFilesCategory(sub)
  }
  if (head === "settings" && sub) {
    return normalizeSettingsSurfaceTab(sub) !== null
  }
  return VIEW_PATH_HEADS.has(head)
}

const FILES_LIST_ONLY_SEGMENTS = new Set([
  "memories",
  "graph",
  "insights",
  "about-you",
  "decisions",
  "tasks",
  "bookmarks",
])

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
export function parsePathToView(
  pathname: string,
  search = "",
  options?: { appPageUrls?: boolean }
): ParsedView {
  const segments = pathname.replace(/^\/+|\/+$/g, "").split("/")
  const head = segments[0] ?? ""
  const sub = segments[1] ?? ""
  const third = segments[2] ?? ""
  const appPageUrls = Boolean(options?.appPageUrls)
  const params = search ? new URLSearchParams(search) : null
  const rawSidebar = appPageUrls ? params?.get("sidebar") : null
  const sidebarState: SidebarUrlState | null =
    rawSidebar === "open" || rawSidebar === "closed" ? rawSidebar : null
  const sidebarExtra = sidebarState ? { sidebarState } : {}
  const connectionId = appPageUrls
    ? params?.get("connection")?.trim() ||
      params?.get("account")?.trim() ||
      null
    : null
  const rawSource = appPageUrls ? params?.get("source") : null
  const source: "local" | "cloud" | null =
    rawSource === "local" || rawSource === "cloud" ? rawSource : null

  switch (head) {
    case "messages": {
      if (!appPageUrls) {
        return {
          surface: "chat",
          threadId: null,
          settingsTab: null,
          memoriesTab: null,
        }
      }
      const rawProvider = sub ? safeDecodeRouteSegment(sub) : null
      const provider = normalizeMessagingRouteProvider(rawProvider)
      if (!provider) {
        return {
          surface: "chat",
          threadId: null,
          settingsTab: null,
          memoriesTab: null,
          messagingAppInvalid: true,
          ...sidebarExtra,
        }
      }
      const rawConversation = third ? safeDecodeRouteSegment(third) : null
      const conversationId =
        rawConversation && rawConversation.trim()
          ? rawConversation.trim()
          : null
      return {
        surface: "chat",
        threadId: null,
        settingsTab: null,
        memoriesTab: null,
        messagingApp: {
          provider,
          conversationId,
          connectionId,
          source,
        },
        ...sidebarExtra,
      }
    }
    case "apps": {
      if (!appPageUrls) {
        return {
          surface: "chat",
          threadId: null,
          settingsTab: null,
          memoriesTab: null,
        }
      }
      const rawApp = sub ? safeDecodeRouteSegment(sub) : null
      const trimmedApp = rawApp?.trim() ?? ""
      const appId =
        trimmedApp && !RESERVED_APP_SUBPATHS.has(trimmedApp.toLowerCase())
          ? canonicalAppDetailSlug(trimmedApp)
          : ""
      return {
        surface: "settings",
        threadId: null,
        settingsTab: "apps",
        memoriesTab: null,
        ...(appId ? { appDetail: { appId, connectionId } } : {}),
        ...sidebarExtra,
      }
    }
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
      if (sub === "decisions") {
        return {
          surface: "memories",
          threadId: null,
          settingsTab: null,
          memoriesTab: "decisions",
        }
      }
      return {
        surface: "files",
        filesCategory: normalizeFilesCategory(sub),
        artifactId: new URLSearchParams(search).get("artifact"),
        ownerAgentId: new URLSearchParams(search).get("owner"),
        filesFolder:
          normalizeFilesCategory(sub) === "folders"
            ? fileFolderFromSearch(search)
            : null,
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
    case "todos":
      return {
        surface: "todos",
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
      const requestedTab = sub || new URLSearchParams(search).get("id")
      const tab = normalizeSettingsSurfaceTab(requestedTab)
      if (tab === "friends")
        return {
          surface: "friends",
          threadId: null,
          settingsTab: null,
          memoriesTab: null,
          ...sidebarExtra,
        }
      if (tab === "archived")
        return {
          surface: "archived",
          threadId: null,
          settingsTab: null,
          memoriesTab: null,
          ...sidebarExtra,
        }
      const rawApp =
        appPageUrls && tab === "apps" && third
          ? safeDecodeRouteSegment(third)
          : null
      const trimmedApp = rawApp?.trim() ?? ""
      const appId =
        trimmedApp && !RESERVED_APP_SUBPATHS.has(trimmedApp.toLowerCase())
          ? canonicalAppDetailSlug(trimmedApp)
          : ""
      return {
        surface: "settings",
        threadId: null,
        settingsTab: tab,
        memoriesTab: null,
        ...(appId ? { appDetail: { appId, connectionId } } : {}),
        ...sidebarExtra,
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
  appDetail?: AppDetailRouteState | null
  messagingApp?: MessagingRouteState | null
}): string {
  if (
    args.messagingApp &&
    (args.surface === "chat" || args.surface === "new-chat")
  ) {
    const provider = normalizeMessagingRouteProvider(args.messagingApp.provider)
    if (provider) {
      return args.messagingApp.conversationId
        ? `/messages/${encodeURIComponent(provider)}/${encodeURIComponent(args.messagingApp.conversationId)}`
        : `/messages/${encodeURIComponent(provider)}`
    }
  }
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
    case "todos":
      return "/todos"
    case "studio":
      return studioPreviewEnabled ? "/studio" : "/"
    case "browser":
      return "/browser"
    case "temporary":
      return "/temporary"
    case "settings":
      if (args.settingsTab === "apps" && args.appDetail?.appId) {
        const slug = canonicalAppDetailSlug(args.appDetail.appId)
        if (slug) return `/settings/apps/${encodeURIComponent(slug)}`
      }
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
        case "decisions":
          return "/files/decisions"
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

/**
 * Build the full pathname + search for a view, preserving existing query
 * parameters (like `?graph=`) while syncing route-owned parameters
 * (`connection`, `source`, `sidebar`).
 */
export function buildViewUrl(args: {
  surface: MainSurface
  threadId: string | null
  settingsTab: SettingsSurfaceTab
  memoriesTab: MemoriesTab
  filesCategory?: FileCategory
  filesMemoryView?: FilesMemoryView
  agentTasksView?: "tasks" | "code"
  appDetail?: AppDetailRouteState | null
  messagingApp?: MessagingRouteState | null
  sidebarState?: SidebarUrlState | null
  existingSearch?: string
}): string {
  const path = buildViewPath(args)
  const query = new URLSearchParams(args.existingSearch ?? "")
  const isMessaging = path.startsWith("/messages/")
  const isAppsPage = args.surface === "settings" && args.settingsTab === "apps"

  if (isMessaging && args.messagingApp) {
    if (args.messagingApp.connectionId) {
      query.set("connection", args.messagingApp.connectionId)
    } else {
      query.delete("connection")
    }
    query.delete("account")
    if (args.messagingApp.source) {
      query.set("source", args.messagingApp.source)
    } else {
      query.delete("source")
    }
    if (args.sidebarState) {
      query.set("sidebar", args.sidebarState)
    } else {
      query.delete("sidebar")
    }
  } else if (isAppsPage) {
    if (args.appDetail?.connectionId) {
      query.set("connection", args.appDetail.connectionId)
    } else {
      query.delete("connection")
    }
    query.delete("account")
    query.delete("source")
    if (args.sidebarState) {
      query.set("sidebar", args.sidebarState)
    } else {
      query.delete("sidebar")
    }
  } else {
    query.delete("connection")
    query.delete("account")
    query.delete("source")
    query.delete("sidebar")
  }

  const search = query.toString()
  return search ? `${path}?${search}` : path
}

function safeDecodeRouteSegment(value: string): string | null {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

const FILES_CATEGORY_SEGMENTS: ReadonlySet<string> = new Set<FileCategory>([
  "recents",
  "favorites",
  "bookmarks",
  "folders",
  "all",
  "docs",
  "projects",
  "images",
  "audio",
])

function isFilesCategory(value: string): value is FileCategory {
  return FILES_CATEGORY_SEGMENTS.has(value)
}

/** `/files` alone is the Library's Suggested tab (`recents`). */
function normalizeFilesCategory(value: string): FileCategory {
  return isFilesCategory(value) ? value : "recents"
}
