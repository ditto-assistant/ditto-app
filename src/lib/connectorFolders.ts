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
 * it collapsed in the other. Collapsed (not expanded) keys are persisted, so a
 * newly connected service shows its conversations without hunting a chevron.
 */
export const COLLAPSED_CONNECTOR_FOLDERS_KEY =
  "ditto:sidebar:collapsed-connector-folders"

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

export function loadCollapsedConnectorFolders(): Set<string> {
  try {
    const raw = localStorage.getItem(COLLAPSED_CONNECTOR_FOLDERS_KEY)
    if (!raw) return new Set()
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return new Set()
    return new Set(
      parsed.filter((key): key is string => typeof key === "string")
    )
  } catch {
    return new Set()
  }
}

export function persistCollapsedConnectorFolders(keys: Set<string>): void {
  try {
    localStorage.setItem(
      COLLAPSED_CONNECTOR_FOLDERS_KEY,
      JSON.stringify([...keys])
    )
  } catch {
    /* private mode / quota — collapse state just won't persist */
  }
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
