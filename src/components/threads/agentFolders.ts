import type { ChatAgent, ChatAgentKind } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"

/** Sidebar id of the user's Main Agent and its main thread. */
export const MAIN_AGENT_ID = "main"

/**
 * One agent's place in the sidebar: its main thread (the row the sidebar used
 * to call "the agent") plus the normal threads opened under it.
 */
export interface AgentFolder {
  kind: "agent"
  key: string
  agentId: string
  agentKind: ChatAgentKind | string
  label: string
  mainThread: Session
  /** Normal / subagent threads, most recently active first. */
  threads: Session[]
}

/**
 * Connector-backed threads (Telegram, Slack, …) keep one folder per service:
 * every remote chat is its own agent after the backfill, and a folder per chat
 * would flood the sidebar.
 */
export interface ConnectorFolder {
  kind: "connector"
  key: string
  label: string
  logoKey: string
  sessions: Session[]
}

export type SidebarFolder = AgentFolder | ConnectorFolder

/**
 * Reconcile a server-ranked ID list without moving rows the user can already
 * see. Background session/agent refreshes update row data frequently (stream
 * progress alone changes updatedAt); treating every new rank as UI intent made
 * the sidebar constantly jump. Existing IDs keep their relative order, removed
 * IDs disappear, and genuinely new IDs are appended in the server's
 * deterministic order.
 */
export function reconcileStableOrder(
  previousIds: string[],
  incomingIds: readonly string[]
): string[] {
  const incoming = new Set(incomingIds)
  const next = previousIds.filter((id) => incoming.has(id))
  const retained = new Set(next)
  for (const id of incomingIds) {
    if (!retained.has(id)) {
      retained.add(id)
      next.push(id)
    }
  }
  return next.length === previousIds.length &&
    next.every((id, index) => id === previousIds[index])
    ? previousIds
    : next
}

/** Keep stable relative order inside the pinned and unpinned groups. */
export function reconcileStablePinnedOrder(
  previousIds: string[],
  incomingIds: readonly string[],
  isPinned: (id: string) => boolean
): string[] {
  const stable = reconcileStableOrder(previousIds, incomingIds)
  const next = [
    ...stable.filter(isPinned),
    ...stable.filter((id) => !isPinned(id)),
  ]
  return next.length === previousIds.length &&
    next.every((id, index) => id === previousIds[index])
    ? previousIds
    : next
}

/** Move one row after an explicit user action, leaving every sibling stable. */
export function promoteStableId(ids: string[], id: string): string[] {
  if (ids[0] === id || !ids.includes(id)) return ids
  return [id, ...ids.filter((candidate) => candidate !== id)]
}

/** Promote within the row's pin group without crossing the pinned boundary. */
export function promoteStablePinnedId(
  ids: string[],
  id: string,
  isPinned: (id: string) => boolean
): string[] {
  if (!ids.includes(id)) return ids
  const peers = ids.filter((candidate) => candidate !== id)
  const pinned = peers.filter(isPinned)
  const unpinned = peers.filter((candidate) => !isPinned(candidate))
  const next = isPinned(id)
    ? [id, ...pinned, ...unpinned]
    : [...pinned, id, ...unpinned]
  return next.every((candidate, index) => candidate === ids[index]) ? ids : next
}

export interface AgentSidebarModel {
  /** Normal threads under the Main Agent (its main thread is the fixed row). */
  mainThreads: Session[]
  /** Chat agents (type chat), pinned first, then by activity. */
  chatFolders: AgentFolder[]
  /** Endpoint / MCP / agent-account agents, by activity. */
  externalFolders: AgentFolder[]
  /** Connector services, each holding its chats. */
  connectorFolders: ConnectorFolder[]
}

const updatedMs = (s: Session) => new Date(s.updatedAt).getTime()

/** Which agent a thread belongs to, on backends with or without chat_agents. */
export function sessionAgentId(session: Session): string {
  if (session.agentId) return session.agentId
  // Pre-agents backends: an inference session thread points at its endpoint's
  // main thread; every other thread is its own agent.
  return session.metadata?.inference?.parentThreadId || session.id
}

/** Whether a thread is its agent's main thread. */
export function isMainThread(session: Session): boolean {
  if (session.threadKind) return session.threadKind === "main"
  return sessionAgentId(session) === session.id
}

/** Infer an agent kind for a main thread when the agents API is absent. */
export function inferAgentKind(mainThread: Session): ChatAgentKind {
  if (mainThread.id === MAIN_AGENT_ID) return "main"
  if (mainThread.type !== "external") return "chat"
  if (mainThread.metadata?.inference) return "inference_endpoint"
  if (mainThread.metadata?.provider) return "connector"
  if (mainThread.id.startsWith("external:agent-")) return "agent_account"
  return "mcp"
}

/** A stand-in main thread for an agent whose thread is not in the loaded list. */
export function synthesizeAgentMainThread(agent: ChatAgent): Session {
  // Agents can come back from the persisted query cache with their dates
  // rehydrated as ISO strings, so never assume a Date instance.
  const iso = (d: Date | string | undefined | null) => {
    const parsed = d ? new Date(d) : null
    return parsed && !Number.isNaN(parsed.getTime())
      ? parsed.toISOString()
      : new Date(0).toISOString()
  }
  return {
    id: agent.mainThreadId || agent.id,
    type: agent.kind === "chat" || agent.kind === "main" ? "chat" : "external",
    title: agent.name,
    status: agent.status,
    pinned: agent.pinned,
    metadata: null,
    createdAt: iso(agent.createdAt),
    updatedAt: iso(agent.lastActivityAt ?? agent.updatedAt),
    agentId: agent.id,
    threadKind: "main",
  }
}

function sortThreads(threads: Session[]): Session[] {
  return [...threads].sort((a, b) => updatedMs(b) - updatedMs(a))
}

function folderActivity(folder: AgentFolder): number {
  return Math.max(
    updatedMs(folder.mainThread),
    ...folder.threads.map(updatedMs)
  )
}

function sortFolders(folders: AgentFolder[]): AgentFolder[] {
  return [...folders].sort(
    (a, b) =>
      Number(b.mainThread.pinned) - Number(a.mainThread.pinned) ||
      folderActivity(b) - folderActivity(a)
  )
}

function connectorFolderFor(
  main: Session,
  groups: Map<string, ConnectorFolder>
): ConnectorFolder {
  const provider = main.metadata?.provider ?? "connector"
  let group = groups.get(provider)
  if (!group) {
    group = {
      kind: "connector",
      key: `connector:${provider}`,
      label:
        main.metadata?.connector ||
        provider.charAt(0).toUpperCase() + provider.slice(1),
      logoKey: main.metadata?.logoKey || provider,
      sessions: [],
    }
    groups.set(provider, group)
  }
  return group
}

/**
 * Builds the sidebar model from the thread list plus, when available, the
 * agents API. Without agents the grouping falls back to the thread metadata
 * (`agentId`, `metadata.inference.parentThreadId`), so nothing regresses on an
 * older backend.
 */
export function buildAgentSidebarModel(
  sessions: Session[],
  agents: ChatAgent[] | undefined
): AgentSidebarModel {
  const byAgent = new Map<string, Session[]>()
  for (const session of sessions) {
    const agentId = sessionAgentId(session)
    const list = byAgent.get(agentId)
    if (list) list.push(session)
    else byAgent.set(agentId, [session])
  }

  const agentsById = new Map<string, ChatAgent>()
  for (const agent of agents ?? []) {
    if (agent.status === "archived" || agent.status === "deleted") continue
    agentsById.set(agent.id, agent)
  }

  const agentIds = new Set<string>([...byAgent.keys(), ...agentsById.keys()])
  const mainThreads: Session[] = []
  const chatFolders: AgentFolder[] = []
  const externalFolders: AgentFolder[] = []
  const connectorGroups = new Map<string, ConnectorFolder>()

  for (const agentId of agentIds) {
    const threads = byAgent.get(agentId) ?? []
    const agent = agentsById.get(agentId)
    if (agentId === MAIN_AGENT_ID) {
      mainThreads.push(...sortThreads(threads.filter((t) => !isMainThread(t))))
      continue
    }
    let main = threads.find(isMainThread)
    const normal = sortThreads(threads.filter((t) => t !== main))
    if (!main) {
      if (!agent) {
        // Orphan threads whose agent is paginated out: show them loose under
        // the first as a stand-in so nothing disappears.
        if (normal.length === 0) continue
        main = normal[0]
        normal.shift()
      } else {
        main = synthesizeAgentMainThread(agent)
      }
    }
    const agentKind = agent?.kind ?? inferAgentKind(main)
    if (agentKind === "connector") {
      const group = connectorFolderFor(main, connectorGroups)
      group.sessions.push(main, ...normal)
      continue
    }
    const folder: AgentFolder = {
      kind: "agent",
      key: `agent:${agentId}`,
      agentId,
      agentKind,
      label: agent?.name?.trim() || main.title,
      mainThread: main,
      threads: normal,
    }
    if (agentKind === "chat" || agentKind === "main") chatFolders.push(folder)
    else externalFolders.push(folder)
  }

  const connectorFolders = [...connectorGroups.values()].map((g) => ({
    ...g,
    sessions: sortThreads(g.sessions),
  }))
  connectorFolders.sort(
    (a, b) => updatedMs(b.sessions[0]) - updatedMs(a.sessions[0])
  )

  return {
    mainThreads,
    chatFolders: sortFolders(chatFolders),
    externalFolders: sortFolders(externalFolders),
    connectorFolders,
  }
}

/** Every thread a folder shows, for search and "holds the active thread". */
export function folderSessions(folder: SidebarFolder): Session[] {
  return folder.kind === "agent"
    ? [folder.mainThread, ...folder.threads]
    : folder.sessions
}
