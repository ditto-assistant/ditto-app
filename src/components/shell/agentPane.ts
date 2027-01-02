import { createMemo, createSignal } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import { LEGACY_INSTRUCTION_KEEPER_ID } from "@/api/instructionExtensions"
import type { Session } from "@/api/sessions"
import {
  isMainThread,
  MAIN_AGENT_ID,
  sessionAgentId,
} from "@/components/threads/agentFolders"
import { cardSurfaceView } from "@/components/files/cardSurfaceState"
import { registerGraphScopedStateReset } from "@/hooks/activeGraphParam"
import {
  type ActiveGraphState,
  useActiveGraphState,
} from "@/hooks/useActiveGraph"
import { useChatAgentDirectory } from "@/hooks/useChatAgentDirectory"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useAuth } from "@/hooks/useAuth"
import { useThreads } from "@/hooks/useThreads"
import { activeChatEmote } from "@/lib/chatEmote"
import { normalizeChatSidebarProvider } from "@/lib/chatSidebarProviders"
import { mobileHomeOpen } from "@/lib/mobileHomeHistory"
import { withStoppedMessage } from "@/lib/stoppedSidebarMessage"
import { scheduleRestoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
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

/** Retry disappears when the directory recovers. Keep keyboard navigation
 * inside the original pane unless the user has moved on. */
export async function retryAgentDirectory(
  event: MouseEvent,
  retry: () => Promise<unknown> | undefined,
  route: () => string
) {
  const button = event.currentTarget
  const pane =
    event.detail === 0 &&
    button instanceof HTMLElement &&
    button === document.activeElement
      ? button.closest<HTMLElement>(".bot-sidebar, .studio-rail")
      : null
  if (!pane || !(button instanceof HTMLElement)) return retry()
  const before = route()
  const drill = sidebarDrill()
  await retry()
  scheduleRestoreFocusIfDropped(() => {
    if (
      button.isConnected ||
      !pane.isConnected ||
      pane.closest("[hidden], [inert]") ||
      sidebarDrill() !== drill ||
      route() !== before
    )
      return null
    return (
      // A retry without cached rows replaces the button while pending. A
      // second failure mounts a fresh Retry before the directory settles.
      pane.querySelector<HTMLElement>("[data-agent-directory-retry]") ??
      pane.querySelector<HTMLElement>(
        ".bot-row__open, .studio-rail__agent:not(.studio-rail__ditto)"
      ) ??
      pane.querySelector<HTMLElement>(
        ".bot-primary__card, .bot-heading__action, .studio-rail__agent, .studio-rail__new-agent"
      )
    )
  })
}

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

/**
 * The messaging app a thread belongs to ("" when it is not an app chat), by
 * the same normalized provider the pane's app rows are keyed by.
 */
export function appProviderOfThread(
  sessions: readonly Session[],
  threadId: string | null | undefined
): string {
  if (!threadId) return ""
  const session = sessions.find((row) => row.id === threadId)
  const provider = normalizeChatSidebarProvider(session?.metadata?.provider)
  return MESSAGING_APPS.has(provider) ? provider : ""
}

/**
 * The app whose chat is open, so an app row is marked selected by the same
 * rule as an agent row: only while a chat is the main surface.
 */
export function useActiveAppProvider(): () => string {
  const threads = useThreads()
  return createMemo(() =>
    mainSurface() === "chat"
      ? appProviderOfThread(threads.sessions(), threads.activeThreadId())
      : ""
  )
}

/**
 * The first-party AI app container whose thread is currently open, so its
 * sidebar/rail app row receives the same selected treatment as Telegram/Slack.
 */
export function useActiveAIAppId(): () => string {
  const threads = useThreads()
  return createMemo(() => {
    if (mainSurface() !== "chat") return ""
    const threadId = threads.activeThreadId()
    if (!threadId) return ""
    const session = threads.sessions().find((row) => row.id === threadId)
    return session ? sessionAgentId(session) : threadId
  })
}

export interface SidebarAppMeta {
  placement: "apps"
  category: "ai" | "messaging"
  slug: string
  displayName?: string
  logoKey?: string
}

/**
 * Backend-driven first-party sidebar app metadata (`agent.metadata.sidebarApp`).
 * When `placement === "apps"`, the shell lists the container directly in the
 * sidebar's Apps section alongside Telegram/Slack/Discord with drill-in
 * threads. The generic MCP inbox is listed separately as Other apps.
 */
export function sidebarAppMeta(agent: ChatAgent): SidebarAppMeta | undefined {
  const raw = agent.metadata.sidebarApp
  if (!raw || typeof raw !== "object") return undefined
  const obj = raw as Record<string, unknown>
  if (obj.placement !== "apps") return undefined
  if (obj.inbox === true || agent.metadata.mcpInbox === true) return undefined
  const logoKey =
    typeof obj.logoKey === "string" && obj.logoKey.trim() !== ""
      ? obj.logoKey.trim()
      : typeof agent.metadata.logoKey === "string" &&
          agent.metadata.logoKey.trim() !== ""
        ? agent.metadata.logoKey.trim()
        : undefined
  const displayName =
    typeof obj.displayName === "string" && obj.displayName.trim() !== ""
      ? obj.displayName.trim()
      : undefined
  return {
    placement: "apps",
    category: obj.category === "messaging" ? "messaging" : "ai",
    slug: typeof obj.slug === "string" ? obj.slug : "",
    displayName,
    logoKey,
  }
}

export function sidebarAppDisplayName(agent: ChatAgent): string {
  const meta = sidebarAppMeta(agent)
  return meta?.displayName || agent.name || meta?.slug || ""
}

export function sidebarAppLogoKey(agent: ChatAgent): string {
  const meta = sidebarAppMeta(agent)
  const key = agent.metadata.logoKey
  return (
    meta?.logoKey ||
    meta?.slug ||
    (typeof key === "string" && key.trim()) ||
    "app"
  )
}

export function isFirstPartySidebarApp(agent: ChatAgent): boolean {
  return sidebarAppMeta(agent) !== undefined
}

/** How long a thread stays in the pane after its last activity. */
export const RECENT_THREAD_WINDOW_MS = 24 * 60 * 60 * 1000

/**
 * A row MCP auto-save made for itself (DITTO-2192): a client's container, the
 * "Other apps" inbox, or a legacy per-source `kind === "mcp"` container from
 * routing before 2026-10-16. The server projects the markers from the row's
 * main thread. None of them is an agent the person made, so none is listed as
 * one; nothing is deleted.
 */
export function isMCPContainer(agent: ChatAgent): boolean {
  return (
    agent.kind === "mcp" ||
    agent.metadata.mcpAutoCreated === true ||
    agent.metadata.mcpInbox === true
  )
}

/** The container for saves from clients Ditto cannot name ("Other apps"). */
export function isOtherAppsContainer(agent: ChatAgent): boolean {
  return agent.metadata.mcpInbox === true
}

/**
 * A coding client paired over MCP (Claude Code, Codex…): an MCP-made
 * container carrying the harness it was detected as or a named MCP OAuth
 * connection, the "Other apps" container, or an agent registered with a brand
 * logo. A harness alone is not enough: before DITTO-2192 a person's own agent
 * titled "Claude" could be stamped with one, and it stays in their agent list.
 */
export function isCodingClient(agent: ChatAgent): boolean {
  const harness = agent.metadata.mcpHarness
  const logoKey = agent.metadata.logoKey
  const madeByMCP = isMCPContainer(agent)
  return (
    (madeByMCP &&
      ((!!harness && typeof harness === "object" && "id" in harness) ||
        agent.metadata.mcpConnection === true)) ||
    isOtherAppsContainer(agent) ||
    (typeof logoKey === "string" && logoKey.trim() !== "")
  )
}

export type SidebarDrill =
  | { kind: "agent"; agent: ChatAgent; appOrigin?: "search" | "tile" }
  | { kind: "app"; provider: string; fromSearch?: boolean }
  // Desktop only: chats from a service signed in on this computer.
  | { kind: "local"; service: LocalService }

// One drill-in for the whole pane, so the launcher (in the panel header) can
// open an app's or a coding client's chats in the pane below it.
const [drill, setDrill] = createSignal<SidebarDrill | null>(null)
export const sidebarDrill = drill
export const setSidebarDrill = (next: SidebarDrill | null): void => {
  setDrill(next)
}
// A phone sheet normally returns focus to its opener. When a keyboard user
// drills into an app, continue into the new list instead.
export function followAppHistory(
  event: MouseEvent,
  target: string | ChatAgent
): void {
  const button = event.currentTarget
  if (
    event.detail !== 0 ||
    !(button instanceof HTMLElement) ||
    document.activeElement !== button
  )
    return
  const home = button.closest(".is-mobile-home")
  // The collapsed rail unmounts on expansion. Its sidebar owns both views.
  const pane = home ?? button.closest(".bot-sidebar, .studio-sidebar")
  if (!pane) return
  const opener = home?.querySelector(
    button.closest(".mobile-home-search")
      ? ".mobile-home__search"
      : ".launcher__trigger"
  )
  scheduleRestoreFocusIfDropped(
    () => {
      const current = sidebarDrill()
      if (typeof target === "string") {
        if (current?.kind !== "app" || current.provider !== target) return
      } else if (
        current?.kind !== "agent" ||
        !current.appOrigin ||
        current.agent.id !== target.id
      )
        return
      const back = pane.querySelector<HTMLButtonElement>(
        ".bot-sidebar .bot-threads__back"
      )
      if (back?.isConnected && !back.closest("[hidden], [inert]")) return back
    },
    { extraDropped: (active) => active === opener }
  )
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
 * Personal Main before the directory lists it.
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

/**
 * True when an agent row is the active Space's Main agent, including persisted
 * `main:<kgID>` rows from older backends that still reported `kind: "chat"`.
 */
export function isSpaceMainAgent(agent: ChatAgent, kgID: string): boolean {
  if ((agent.kgId || "") !== kgID) return false
  return agent.kind === "main" || (!!kgID && agent.id === `main:${kgID}`)
}

/** Canonical main thread ID for an agent row, scoped to its Space when set. */
export function mainThreadIdOf(agent: ChatAgent, kgId = agent.kgId): string {
  if (agent.kind === "main") {
    return agent.mainThreadId || (kgId ? `main:${kgId}` : MAIN_AGENT_ID)
  }
  return agent.mainThreadId || agent.id
}

/** Directory rows may omit their Space. Never read Personal while resolving it. */
export function agentAvatarMood(
  agent: ChatAgent,
  activeKgID: string | undefined
) {
  const kgID = agent.kgId || activeKgID
  if (kgID === undefined) return undefined
  return activeChatEmote(kgID, mainThreadIdOf(agent, kgID))?.mood
}

/** True when `activeThreadId` belongs to this Main agent in its own Space. */
export function isMainAgentActiveThread(
  agent: ChatAgent,
  activeThreadId: string | null
): boolean {
  if (activeThreadId === null) return true
  if (agent.mainThreadId && activeThreadId === agent.mainThreadId) return true
  return agent.kgId
    ? activeThreadId === `main:${agent.kgId}`
    : activeThreadId === MAIN_AGENT_ID
}

/**
 * Fallback Main agent shown at the top of the sidebar before the directory
 * lists a persisted Main row. Covers Personal Space and any resolved writable
 * owned personal Space or company Space — matching backend `ResolveMainSessionID`
 * materialization rules. Unresolved, unavailable, read-only, and uninitialized
 * ordinary shared Spaces keep no fallback until the directory returns a Main row.
 */
export function fallbackMainAgent(
  state: ActiveGraphState
): ChatAgent | undefined {
  if (state.status === "main") return PERSONAL_MAIN_AGENT
  if (state.status !== "resolved" || !state.kgID || !state.canWrite)
    return undefined
  const supportsVirtualMain =
    state.owned === true ||
    state.mode === "personal" ||
    state.mode === "company"
  if (!supportsVirtualMain) return undefined
  return {
    id: MAIN_AGENT_ID,
    kind: "main",
    name: "",
    mainThreadId: "",
    kgId: state.kgID,
    status: "active",
    pinned: false,
    threadCount: 0,
    lastActivityAt: null,
    metadata: {},
    connections: [],
  }
}

/**
 * An unarchived row of a kind the pane lists. The legacy Instruction keeper
 * is not an agent to talk to: learning is Main Ditto's, in Instructions &
 * style (DITTO-3245). Its row and history are kept, just not offered.
 */
export function isPaneAgent(agent: ChatAgent): boolean {
  return (
    AGENT_KINDS.has(agent.kind) &&
    agent.status !== "archived" &&
    agent.id !== LEGACY_INSTRUCTION_KEEPER_ID
  )
}

// Selecting a thread updates the session list. Only membership changes in
// these projections affect the directory and its per-row activity indicators.
function sameAgentIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false
  for (const id of a) if (!b.has(id)) return false
  return true
}

export function createAgentMembership(read: () => Set<string>) {
  // Solid 2 takes memo options second (see @solidjs/signals signals.d.ts).
  return createMemo(read, { equals: sameAgentIds })
}

/** The agent directory split into agents, coding clients and apps. */
export function useAgentPaneDirectory() {
  const { user } = useAuth()
  const activeGraph = useActiveGraphState()
  const threads = useThreads()
  const directory = useChatAgentDirectory(
    () => true,
    () => ""
  )
  const active = createMemo(() => directory.agents().filter(isPaneAgent))
  const firstPartyActive = createMemo(() =>
    (directory.firstPartyApps?.() ?? []).filter(isPaneAgent)
  )
  // Router endpoints (DITTO-2489) are dev work, listed under Code, never with
  // the person's agents or Apps. The Ditto Code endpoint itself is Ditto Code,
  // so it is not repeated among them. Collect from both the agent directory
  // and firstPartyApps so legacy `inference:` rows arriving on the first-party
  // apps lane move into Code instead of disappearing.
  // A legacy Ditto Code endpoint has no system-kind marker and is known only
  // by owning a Ditto Code session, so the loaded sessions vouch for it.
  const codeAgents = createAgentMembership(() =>
    dittoCodeAgentIds(threads.sessions())
  )
  const listed = createMemo(() =>
    active().filter(
      (agent) =>
        !isDittoCodeAgent(agent, codeAgents()) && !isRouterEndpointAgent(agent)
    )
  )
  const routers = createMemo(() => {
    const seen = new Set<string>()
    const merged: ChatAgent[] = []
    for (const agent of [...active(), ...firstPartyActive()]) {
      if (seen.has(agent.id)) continue
      if (
        !isRouterEndpointAgent(agent) ||
        isDittoCodeAgent(agent, codeAgents())
      )
        continue
      seen.add(agent.id)
      merged.push(agent)
    }
    return merged
  })
  const withStopped = (agent: ChatAgent) => {
    const kgID = activeGraph().kgID
    return withStoppedMessage(
      agent,
      user()?.uid ?? "",
      kgID,
      mainThreadIdOf(agent, kgID)
    )
  }
  // A reply is read only where it shows: not while another page, the inbox or
  // the phone's agent list covers the chat.
  const chatOnScreen = createMemo(
    () =>
      mainSurface() === "chat" &&
      cardSurfaceView() !== "cards" &&
      !mobileHomeOpen()
  )
  const withoutRead = (agent: ChatAgent) =>
    chatOnScreen() ? (threads.withoutOpenChatUnread?.(agent) ?? agent) : agent
  const agents = createMemo(() => {
    const kgID = activeGraph().kgID
    return listed()
      .filter(
        (agent) =>
          !isCodingClient(agent) &&
          !isMCPContainer(agent) &&
          !isFirstPartySidebarApp(agent)
      )
      .map((agent) =>
        agent.kind !== "main" && isSpaceMainAgent(agent, kgID)
          ? { ...agent, kind: "main" }
          : agent
      )
      .map(withStopped)
      .map(withoutRead)
  })
  // Ditto leads the pane from the first load (DITTO-2145). A new account or
  // newly created Space has no Main row until its first message or customize
  // write, and on a large account Main can sit on a directory page not read
  // yet; either way Main still exists, opening it opens Main's draft, and
  // customizing it materializes Main in that Space.
  const primary = createMemo(() => {
    const listedMain = agents().find((agent) => agent.kind === "main")
    if (listedMain) return listedMain
    const main = fallbackMainAgent(activeGraph())
    return main && withStopped(main)
  })
  const others = createMemo(() =>
    agents().filter((agent) => agent.kind !== "main")
  )
  // AI apps and coding clients (including Other apps) share one directory,
  // surfaced alongside Telegram/Slack/Discord in the Apps list, never hidden
  // in the launcher grid. Combines the page-1 `firstPartyApps` lane with any
  // loaded directory agents carrying `metadata.sidebarApp.placement === "apps"`.
  const aiApps = createMemo(() => {
    const seen = new Set<string>()
    const merged: ChatAgent[] = []
    const candidates = [...firstPartyActive(), ...listed()]
    for (const agent of candidates) {
      if (seen.has(agent.id)) continue
      if (isDittoCodeAgent(agent, codeAgents()) || isRouterEndpointAgent(agent))
        continue
      if (!isFirstPartySidebarApp(agent) && !isCodingClient(agent)) continue
      seen.add(agent.id)
      merged.push(withoutRead(agent))
    }
    return merged
  })
  const apps = createMemo(() => {
    const rows = (threads.sidebarCounts?.()?.providers ?? [])
      .map((row) => ({
        ...row,
        provider: normalizeChatSidebarProvider(row.provider),
      }))
      .filter((row) => MESSAGING_APPS.has(row.provider) && row.total > 0)
    // On Ditto Desktop, Discord and Google Messages combine local and cloud
    // views under one unified entry instead of separate "on this Mac" tiles.
    if (typeof window !== "undefined" && window.dittoDesktop?.channels) {
      const unified = [...rows]
      for (const provider of ["discord", "googlemessages"] as const) {
        if (!unified.some((row) => row.provider === provider)) {
          unified.push({ provider, total: 0, pinned: 0, unread: 0 })
        }
      }
      return unified
    }
    return rows
  })
  const unreadApps = createMemo(() =>
    apps().reduce((total, app) => total + (app.unread ?? 0), 0)
  )
  return {
    directory,
    agents,
    primary,
    others,
    aiApps,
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
  if (main) {
    if (main.kgId) byThread.set(`main:${main.kgId}`, main.id)
    else byThread.set("main", main.id)
  }
  const sessionById = new Map(sessions.map((session) => [session.id, session]))
  for (const id of threadIds) {
    const session = sessionById.get(id)
    const explicitAgent = agentOf(id)
    const threadMainAgent = byThread.get(id)
    let owner =
      explicitAgent ??
      threadMainAgent ??
      (session ? sessionAgentId(session) : id)
    if (main) {
      if (main.kgId) {
        if (id === `main:${main.kgId}` || owner === `main:${main.kgId}`) {
          owner = main.id
        } else if (owner === "main") {
          const matchesLegacyMainThread =
            !explicitAgent &&
            threadMainAgent === main.id &&
            main.mainThreadId === "main"
          const matchesSpaceSession =
            Boolean(session) && (session?.kgID || "") === main.kgId
          if (matchesLegacyMainThread || matchesSpaceSession) {
            owner = main.id
          } else {
            continue
          }
        }
      } else if (owner === "main") {
        owner = main.id
      }
    }
    if (agentIds.has(owner)) working.add(owner)
  }
  return working
}
