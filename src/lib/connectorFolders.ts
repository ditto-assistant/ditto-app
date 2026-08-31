import type { Session } from "@/api/sessions"

/**
 * Connector-thread folder grouping, shared by the legacy thread sidebar
 * (ThreadSidebarContent) and the V2 sidebar chats pane (V2ThreadList).
 *
 * Connector-backed threads (Telegram, Slack, …) group into a folder per
 * service: one connector can contribute dozens of conversations, which would
 * otherwise bury the rest of the list. External threads with no connector
 * origin (claude.ai, cursor — one thread per source) stay loose, since
 * foldering them would only add a chevron to a single row.
 */
export interface ConnectorFolder {
  key: string
  label: string
  logoKey: string
  sessions: Session[]
}

/**
 * One storage key across shells, so collapsing Telegram in one sidebar keeps
 * it collapsed in the other. Explicit per-folder open/closed choices persist;
 * anything absent follows the size-based default below.
 */
export const CONNECTOR_FOLDER_PREFS_KEY = "ditto:sidebar:connector-folder-prefs"

/** The whole chat-app directory can be folded independently of each app. */
export const CHAT_APPS_OPEN_KEY = "ditto:sidebar:chat-apps-open"

export function loadChatAppsOpen(): boolean {
  try {
    return localStorage.getItem(CHAT_APPS_OPEN_KEY) !== "0"
  } catch {
    return true
  }
}

export function persistChatAppsOpen(open: boolean): void {
  try {
    localStorage.setItem(CHAT_APPS_OPEN_KEY, open ? "1" : "0")
  } catch {
    /* private mode / quota — the section just reverts to open */
  }
}

/**
 * The V2 sidebar's original storage: an array of explicitly COLLAPSED keys.
 * Read once for migration into the shared prefs record, never written again.
 */
export const COLLAPSED_CONNECTOR_FOLDERS_KEY =
  "ditto:sidebar:collapsed-connector-folders"

/**
 * How many conversations a connector folder may hold before it defaults to
 * collapsed. Below this, showing the chats immediately is the friendlier
 * default; above it, an expanded folder buries the rest of the list — a
 * synced Telegram account can contribute a hundred threads, which pushes
 * Main Ditto and every other conversation below the fold (worst on a phone,
 * where the directory IS the Chats surface).
 */
export const CONNECTOR_FOLDER_AUTO_COLLAPSE_ABOVE = 8

export function groupConnectorSessions(sessions: Session[]): ConnectorFolder[] {
  const groups = new Map<string, ConnectorFolder>()
  for (const session of sessions) {
    const key = session.metadata?.provider
    if (!key) continue
    let group = groups.get(key)
    if (!group) {
      group = {
        key,
        label:
          session.metadata?.connector ||
          key.charAt(0).toUpperCase() + key.slice(1),
        logoKey: session.metadata?.logoKey || key,
        sessions: [],
      }
      groups.set(key, group)
    }
    group.sessions.push(session)
  }
  // Insertion order follows the already-sorted session list, so the folder
  // holding the most recently active conversation lands on top.
  return [...groups.values()]
}

export function ungroupedConnectorSessions(sessions: Session[]): Session[] {
  return sessions.filter((session) => !session.metadata?.provider)
}

/**
 * Explicit per-folder open/closed choices, persisted across reloads and
 * shared by both sidebars (legacy ThreadSidebarContent and V2ThreadList).
 *
 * Only folders the user has actually toggled appear here. Anything absent
 * follows the size-based default (`connectorFolderDefaultOpen`), so a newly
 * connected service behaves sensibly without configuration — while a folder
 * the user deliberately opened or closed stays that way regardless of how it
 * grows. Folds the V2 sidebar's legacy collapsed-keys array in as explicit
 * "closed" choices so an existing collapse survives the model change.
 */
export function loadConnectorFolderPrefs(): Record<string, boolean> {
  try {
    const out: Record<string, boolean> = {}
    // Migration first, so a real pref written under the shared key wins.
    const legacyRaw = localStorage.getItem(COLLAPSED_CONNECTOR_FOLDERS_KEY)
    if (legacyRaw) {
      const legacy: unknown = JSON.parse(legacyRaw)
      if (Array.isArray(legacy)) {
        for (const key of legacy) {
          if (typeof key === "string") out[key] = false
        }
      }
    }
    const raw = localStorage.getItem(CONNECTOR_FOLDER_PREFS_KEY)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(
          parsed as Record<string, unknown>
        )) {
          if (typeof v === "boolean") out[k] = v
        }
      }
    }
    return out
  } catch {
    // Private mode / disabled storage / corrupt value: folder state is a
    // convenience, never a correctness requirement.
    return {}
  }
}

export function persistConnectorFolderPrefs(
  prefs: Record<string, boolean>
): void {
  try {
    localStorage.setItem(CONNECTOR_FOLDER_PREFS_KEY, JSON.stringify(prefs))
  } catch {
    /* private mode / quota — collapse state just won't persist */
  }
}

/** Size-based default for a folder with no explicit pref. */
export function connectorFolderDefaultOpen(size: number): boolean {
  return size <= CONNECTOR_FOLDER_AUTO_COLLAPSE_ABOVE
}

/**
 * Whether a folder renders open: the user's explicit choice when one exists,
 * otherwise the size-based default.
 */
export function isConnectorFolderOpen(
  prefs: Record<string, boolean>,
  key: string,
  size: number
): boolean {
  const explicit = prefs[key]
  if (explicit !== undefined) return explicit
  return connectorFolderDefaultOpen(size)
}

/**
 * Whether the External agents section is expanded.
 *
 * Unlike a connector folder, this one defaults to COLLAPSED: an account that
 * has ever pointed an MCP client at Ditto accumulates a row per source
 * (claude-code, cursor, ditto-home, …), and expanded they push Main Ditto and
 * every real conversation below the fold. Collapsed, the header still reports
 * the most recent source and when it last synced, so the section stays
 * informative without costing the list its top.
 */
export const EXTERNAL_AGENTS_OPEN_KEY = "ditto:sidebar:external-agents-open"

export function loadExternalAgentsOpen(): boolean {
  try {
    return localStorage.getItem(EXTERNAL_AGENTS_OPEN_KEY) === "1"
  } catch {
    return false
  }
}

export function persistExternalAgentsOpen(open: boolean): void {
  try {
    localStorage.setItem(EXTERNAL_AGENTS_OPEN_KEY, open ? "1" : "0")
  } catch {
    /* private mode / quota — the section just reverts to collapsed */
  }
}
