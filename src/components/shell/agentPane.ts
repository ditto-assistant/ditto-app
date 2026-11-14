import { createMemo, createSignal } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import {
  isMainThread,
  MAIN_AGENT_ID,
  sessionAgentId,
} from "@/components/threads/agentFolders"
import {
  activeGraphAlias,
  registerGraphScopedStateReset,
} from "@/hooks/activeGraphParam"
import { useChatAgentDirectory } from "@/hooks/useChatAgentDirectory"
import { useThreads } from "@/hooks/useThreads"
import { normalizeChatSidebarProvider } from "@/lib/chatSidebarProviders"
import {
  dittoCodeAgentIds,
  isDittoCodeAgent,
  isDittoCodeSession,
  isRouterEndpointAgent,
} from "./dittoCodeFilter"
import type { LocalService } from "@/desktop/local-chat-model"

// The agents-only pane (DITTO-1753, version A of ditto-app#3579). The pane
// lists Ditto agents and nothing else; messaging apps and coding clients
// (Claude Code, Codex…) are reached from the launcher instead, so they are
// never mistaken for agents. This module is the one place that decides which
// is which, shared by the pane and the launcher.

/** Agent kinds a person talks to (connector agents are apps). */
const AGENT_KINDS = new Set([
  "main",
  "chat",
  "mcp",
  "agent_account",
  "inference_endpoint",
])

export const MESSAGING_APPS = new Set([
  "telegram",
  "whatsapp",
  "slack",
  "discord",
  "googlemessages",
  "groupme",
])

export const APP_LABELS: Record<string, string> = {
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  slack: "Slack",
  discord: "Discord",
  googlemessages: "Google Messages",
  groupme: "GroupMe",
}

/** How long a thread stays in the pane after its last activity. */
export const RECENT_THREAD_WINDOW_MS = 24 * 60 * 60 * 1000

/**
 * A row MCP auto-save made for itself (DITTO-2192): a client's container, the
 * "Other apps" inbox, or a topical agent from routing before 2026-10-16. The
 * server projects the markers from the row's main thread. None of them is an
 * agent the person made, so none is listed as one; nothing is deleted.
 */
export function isMCPContainer(agent: ChatAgent): boolean {
  return (
    agent.metadata.mcpAutoCreated === true || agent.metadata.mcpInbox === true
  )
}

/** The container for saves from clients Ditto cannot name ("Other apps"). */
export function isOtherAppsContainer(agent: ChatAgent): boolean {
  return agent.metadata.mcpInbox === true
}

/**
 * A coding client paired over MCP (Claude Code, Codex…): an MCP-made
 * container carrying the harness it was detected as, the "Other apps"
 * container, or an agent registered with a brand logo. A harness alone is not
 * enough: before DITTO-2192 a person's own agent titled "Claude" could be
 * stamped with one, and it stays in their agent list.
 */
export function isCodingClient(agent: ChatAgent): boolean {
  const harness = agent.metadata.mcpHarness
  const logoKey = agent.metadata.logoKey
  const madeByMCP = isMCPContainer(agent) || agent.kind === "mcp"
  return (
    (madeByMCP &&
      !!harness &&
      typeof harness === "object" &&
      "id" in harness) ||
    isOtherAppsContainer(agent) ||
    (typeof logoKey === "string" && logoKey.trim() !== "")
  )
}

export type SidebarDrill =
  | { kind: "agent"; agent: ChatAgent }
  | { kind: "app"; provider: string }
  // Desktop only: chats from a service signed in on this computer.
  | { kind: "local"; service: LocalService }

// One drill-in for the whole pane, so the launcher (in the panel header) can
// open an app's or a coding client's chats in the pane below it.
const [drill, setDrill] = createSignal<SidebarDrill | null>(null)
export const sidebarDrill = drill
export const setSidebarDrill = (next: SidebarDrill | null): void => {
  setDrill(next)
}
// An agent belongs to the space that listed it. Left open across a space
// switch, its drill kept the pane on the old space's agent (asking the new
// space for that agent's chats) instead of the new space's agents, until a
// reload (DITTO-2802). The reset lands in the switch's own flush. An app's
// chats and this computer's services are not a space's, so they stay open.
registerGraphScopedStateReset(() =>
  setDrill((current) => (current?.kind === "agent" ? null : current))
)

/**
 * Personal Main before the directory lists it. Only Personal Main: a Space's
 * Main can be read-only or absent, and its identity is the directory's to
 * name (`main:<kgID>`).
 */
export const PERSONAL_MAIN_AGENT: ChatAgent = {
  id: MAIN_AGENT_ID,
  kind: "main",
  name: "",
  mainThreadId: "",
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 0,
  lastActivityAt: null,
  metadata: {},
  connections: [],
}

const isPersonalMain = (alias: string): boolean => !alias || alias === "main"

/** The agent directory split into agents, coding clients and apps. */
export function useAgentPaneDirectory() {
  const threads = useThreads()
  const directory = useChatAgentDirectory(
    () => true,
    () => ""
  )
  const active = createMemo(() =>
    directory
      .agents()
      .filter(
        (agent) => AGENT_KINDS.has(agent.kind) && agent.status !== "archived"
      )
  )
  // Router endpoints (DITTO-2489) are dev work, listed under Code with Ditto
  // Code, never with the person's agents. The Ditto Code endpoint itself is
  // the launcher's Ditto Code cell, so it is not repeated among them.
  // A legacy Ditto Code endpoint has no system-kind marker and is known only
  // by owning a Ditto Code session, so the loaded sessions vouch for it.
  const codeAgents = createMemo(() => dittoCodeAgentIds(threads.sessions()))
  const listed = createMemo(() =>
    active().filter(
      (agent) =>
        !isDittoCodeAgent(agent, codeAgents()) && !isRouterEndpointAgent(agent)
    )
  )
  const routers = createMemo(() =>
    active().filter(
      (agent) =>
        isRouterEndpointAgent(agent) && !isDittoCodeAgent(agent, codeAgents())
    )
  )
  const agents = createMemo(() =>
    listed().filter((agent) => !isCodingClient(agent) && !isMCPContainer(agent))
  )
  // Ditto leads the pane from the first load (DITTO-2145). A new account has
  // no Main row until its first message, and on a large account Main can sit
  // on a directory page not read yet; either way Personal Main still exists,
  // and opening it opens Main's draft, which writes Main on first send.
  const primary = createMemo(
    () =>
      agents().find((agent) => agent.kind === "main") ??
      (isPersonalMain(activeGraphAlias()) ? PERSONAL_MAIN_AGENT : undefined)
  )
  const others = createMemo(() =>
    agents().filter((agent) => agent.kind !== "main")
  )
  const clients = createMemo(() => listed().filter(isCodingClient))
  const apps = createMemo(() =>
    (threads.sidebarCounts?.()?.providers ?? [])
      .map((row) => ({
        ...row,
        provider: normalizeChatSidebarProvider(row.provider),
      }))
      .filter((row) => MESSAGING_APPS.has(row.provider) && row.total > 0)
  )
  const unreadApps = createMemo(() =>
    apps().reduce((total, app) => total + (app.unread ?? 0), 0)
  )
  return {
    directory,
    agents,
    primary,
    others,
    clients,
    routers,
    apps,
    unreadApps,
  }
}

const activityAt = (session: Session): number =>
  Date.parse(session.lastActivityAt || session.updatedAt) || 0

/**
 * The threads the pane shows under each agent: pinned ones, and ones active
 * in the last day. Everything older stays in the agent's history (its
 * drill-in). An agent's main thread is never listed; the agent row opens it.
 * Reads only the already-loaded page of threads, so the pane never pages
 * through history to fill itself.
 */
export function recentThreadsByAgent(
  sessions: readonly Session[],
  agents: readonly ChatAgent[],
  now: number,
  limit: (agent: ChatAgent) => number
): Map<string, Session[]> {
  const main = agents.find((agent) => agent.kind === "main")
  // Indexed once: a large account lists hundreds of agents, and a scan per
  // session made this agents × sessions on every directory page.
  const byId = new Map<string, ChatAgent>()
  for (const agent of agents) if (!byId.has(agent.id)) byId.set(agent.id, agent)
  const owner = (session: Session): ChatAgent | undefined => {
    const id = sessionAgentId(session)
    if (main && (id === "main" || id === main.id)) return main
    return byId.get(id)
  }
  const result = new Map<string, Session[]>()
  for (const session of sessions) {
    if (session.status === "archived" || session.status === "deleted") continue
    if (session.type === "external" || isDittoCodeSession(session)) continue
    const agent = owner(session)
    if (!agent) continue
    if (
      isMainThread(session) ||
      session.id === agent.mainThreadId ||
      session.id === "main"
    )
      continue
    if (!session.pinned && now - activityAt(session) > RECENT_THREAD_WINDOW_MS)
      continue
    const list = result.get(agent.id)
    if (list) list.push(session)
    else result.set(agent.id, [session])
  }
  for (const [id, list] of result) {
    const agent = byId.get(id)!
    list.sort(
      (left, right) =>
        Number(!!right.pinned) - Number(!!left.pinned) ||
        activityAt(right) - activityAt(left) ||
        left.id.localeCompare(right.id)
    )
    result.set(id, list.slice(0, limit(agent)))
  }
  return result
}

/**
 * The agents with a reply in flight on any of their threads, from the
 * per-thread streaming signal (a local turn, or the chat socket's
 * stream.start / prompt.status frames). Every match counts, so five busy
 * agents are five working avatars. A thread that is not in the loaded page
 * resolves through the frame's chatAgentID or as an agent's main thread.
 */
export function workingAgentIds(
  threadIds: readonly string[],
  sessions: readonly Session[],
  agents: readonly ChatAgent[],
  /** The agent the server named for a thread, when it did. */
  agentOf: (threadId: string) => string | undefined = () => undefined
): Set<string> {
  const working = new Set<string>()
  if (threadIds.length === 0) return working
  const main = agents.find((agent) => agent.kind === "main")
  const agentIds = new Set(agents.map((agent) => agent.id))
  const byThread = new Map<string, string>()
  for (const agent of agents)
    if (agent.mainThreadId) byThread.set(agent.mainThreadId, agent.id)
  if (main) byThread.set("main", main.id)
  const sessionById = new Map(sessions.map((session) => [session.id, session]))
  for (const id of threadIds) {
    const session = sessionById.get(id)
    let owner =
      agentOf(id) ??
      byThread.get(id) ??
      (session ? sessionAgentId(session) : id)
    if (main && owner === "main") owner = main.id
    if (agentIds.has(owner)) working.add(owner)
  }
  return working
}
