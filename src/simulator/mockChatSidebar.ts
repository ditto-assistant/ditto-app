import { simulatorSecondaryAccounts } from "./simulatorAccounts"
import { FLAG_DISCORD } from "@/api/features"
import { isNativeAppVisible } from "@/components/apps/nativeAppVisibility"
import type { AgentConnection, ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import { SIMULATOR_USER_ID } from "./simulatorConfig"
import { isPublishALinkScenario } from "./simulatorScenario"
import { simulatorFlagOn } from "./simulatorFlags"
import { isLiveSimulatorSpaceKG } from "./routes/workspaceState"
import { readSimulatorAgentCustomizations } from "./simulatorAgentCustomizations"
import {
  simulatorChatAgentRows,
  simulatorConversationsBySession,
  simulatorSessionAgentId,
  simulatorSessions,
  simulatorTimestamp,
  simulatorUnreadSeeds,
} from "./mockChatState"

export type MockChatSidebarResult = {
  handled: true
  status: number
  body?: unknown
}

type SidebarReadState = {
  unread: boolean
  unreadMessages: number
  version: number
}

class CursorRequestError extends Error {
  constructor(readonly body: { error: string; message: string }) {
    super(body.message)
  }
}

class ProviderRequestError extends Error {
  constructor(readonly body: { error: string; message: string }) {
    super(body.message)
  }
}

const CURSOR_SEPARATOR = "\u001f"
const BACKEND_PROVIDERS = new Set([
  "ditto",
  "googlemessages",
  "inference",
  "telegram",
  "whatsapp",
  "slack",
  "discord",
  "groupme",
])
/**
 * Legacy mixed search retains its fixed page size. The agent directory has
 * its own bounded agentLimit and never returns a recent/pinned chat page.
 */
export const MOCK_SIDEBAR_AGENT_SEARCH_LIMIT = 100
/** Backend `sidebarDirectoryAgentLimit`: the directory's larger page cap. */
const MOCK_DIRECTORY_AGENT_LIMIT = 500
const MAIN_KG_SCOPES = new Set(["", "user_memories_simulator"])
const KNOWN_KG_SCOPES = new Set([
  "",
  "user_memories_simulator",
  "app_omniaura_simulator",
  "app_ditto_simulator",
  "app_subnet_simulator",
  "app_weather_simulator",
  "app_sim_research",
  "app_sim_writing",
])
export function isKnownSimulatorSpaceScope(kgID: string): boolean {
  return KNOWN_KG_SCOPES.has(kgID) || isLiveSimulatorSpaceKG(kgID)
}

const readStates = new Map<string, SidebarReadState>()
const sidebarRequests: Array<{ path: string; method: string }> = []

export const simulatorSidebarRequests = () => [...sidebarRequests]

/**
 * Tool calls each agent has parked and that still wait for a decision, by
 * agent id. The simulator parks none on its own; QA sets them through
 * `__dittoSimulator.setAgentPendingApprovals` to exercise the "needs you" row.
 */
const pendingApprovalsByAgent = new Map<string, number>()
export function setSimulatorAgentPendingApprovals(
  agentId: string,
  count: number
): void {
  if (count > 0) pendingApprovalsByAgent.set(agentId, count)
  else pendingApprovalsByAgent.delete(agentId)
}

export function resetMockChatSidebarState() {
  pendingApprovalsByAgent.clear()
  readStates.clear()
  sidebarRequests.length = 0
}

export function handleMockChatSidebar(
  path: string,
  options: RequestInit = {}
): MockChatSidebarResult | null {
  const url = new URL(path, "https://simulator.local")
  const method = (options.method ?? "GET").toUpperCase()
  const match = url.pathname.match(
    /^\/api\/v3\/users\/([^/]+)\/chat-sidebar(?:\/(.*))?$/
  )
  if (!match) return null
  sidebarRequests.push({ path, method })

  const userId = decodeURIComponent(match[1] ?? "")
  const other = simulatorSecondaryAccounts().find(({ uid }) => uid === userId)
  if (other && method === "GET" && !match[2]) {
    const agent = {
      id: `${other.id}-invoices`,
      name: "Invoices",
      kind: "chat",
      mainThreadId: `${other.id}-invoices-thread`,
    }
    const q = (url.searchParams.get("q") ?? "").trim().toLowerCase()
    const listed =
      !url.searchParams.get("kg") && agent.name.toLowerCase().includes(q)
    return {
      handled: true,
      status: 200,
      body: { agents: listed ? [agent] : [], sessions: [] },
    }
  }
  if (userId !== SIMULATOR_USER_ID) {
    return { handled: true, status: 403, body: { error: "wrong user scope" } }
  }

  const suffix = match[2] ?? ""
  const kgID = url.searchParams.get("kg") ?? ""
  if (!isKnownSimulatorSpaceScope(kgID)) {
    return { handled: true, status: 404, body: { error: "unknown graph" } }
  }

  if (method === "GET" && suffix === "counts") {
    return { handled: true, status: 200, body: sidebarCounts(userId, kgID) }
  }

  if (method === "GET" && suffix === "unread") {
    return withCursorErrors(() => sidebarUnread(userId, kgID, url.searchParams))
  }

  if (method === "POST" && suffix === "read-all") {
    return markAllRead(userId, kgID, options)
  }

  const itemMatch = suffix.match(/^items\/([^/]+)(?:\/(read))?$/)
  if (itemMatch) {
    const itemId = decodeURIComponent(itemMatch[1] ?? "")
    if (method === "GET" && !itemMatch[2]) {
      // The backend serves one chat by id whatever list it is in; only a
      // deleted one is not found.
      const item = simulatorSessionsForGraph(kgID).find(
        (s) => s.id === itemId && s.status !== "deleted" && chatAppEnabled(s)
      )
      return item
        ? {
            handled: true,
            status: 200,
            body: {
              item: toSidebarItem(userId, kgID, item),
              agents: agentsForRows([item], agentRegistry(userId, kgID)),
            },
          }
        : { handled: true, status: 404, body: { error: "item not found" } }
    }
    if (method === "POST" && itemMatch[2] === "read") {
      return markRead(userId, kgID, itemId, options)
    }
  }

  if (method === "GET" && suffix === "") {
    return withCursorErrors(() => sidebarList(userId, kgID, url.searchParams))
  }

  return null
}

export const mockChatSidebar = handleMockChatSidebar

function withCursorErrors(body: () => unknown): MockChatSidebarResult {
  try {
    return { handled: true, status: 200, body: body() }
  } catch (error) {
    if (
      error instanceof CursorRequestError ||
      error instanceof ProviderRequestError
    ) {
      return { handled: true, status: 400, body: error.body }
    }
    throw error
  }
}

export function simulatorSessionsForGraph(kgID: string) {
  const scope = MAIN_KG_SCOPES.has(kgID) ? "" : kgID
  // The fixture arrays can change during a session, so build this index for
  // each request. Preserve Array.find's first-match behavior for duplicate IDs.
  const agentsById = new Map<string, (typeof simulatorChatAgentRows)[number]>()
  for (const agent of simulatorChatAgentRows) {
    if (!agentsById.has(agent.id)) agentsById.set(agent.id, agent)
  }
  return simulatorSessions.filter((session) => {
    const row = agentsById.get(simulatorSessionAgentId(session))
    return (
      String(session.kgID ?? session.metadata?.kgId ?? row?.kgId ?? "") ===
      scope
    )
  })
}

type SidebarStatus = "active" | "archived" | "deleted"

function requestStatusParam(raw: string | null): SidebarStatus {
  const value = (raw ?? "").trim().toLowerCase()
  if (value === "" || value === "active") return "active"
  if (value === "archived" || value === "deleted") return value
  throw new ProviderRequestError({
    error: "bad_status",
    message: "unsupported status",
  })
}

function scopedSessions(
  _userId: string,
  kgID: string,
  status: SidebarStatus = "active"
) {
  // Every sidebar endpoint (list, counts, unread, read and read-all) scopes
  // through here, so a chat app whose flag is off (discord) has no threads
  // anywhere, as the app's own gate hides it.
  return simulatorSessionsForGraph(kgID).filter(
    (session) =>
      session.status === status &&
      chatAppEnabled(session) &&
      // publish-a-link films a personal account with no chat apps connected.
      (!isPublishALinkScenario() || providerFor(session) === "ditto")
  )
}

function isMessagingConnectorSession(session: Session): boolean {
  return MESSAGING_CONNECTOR_PROVIDERS.has(providerFor(session))
}

/**
 * A chat app's threads show exactly when the app's own gate shows the app
 * (src/components/apps/nativeAppVisibility.ts), so the simulator can't drift
 * from it: an app with no gate entry (Google Messages) is always visible.
 */
const CHAT_APP_GATE_FLAGS = [FLAG_DISCORD] as const

function chatAppEnabled(session: Session): boolean {
  if (!isMessagingConnectorSession(session)) return true
  const features = Object.fromEntries(
    CHAT_APP_GATE_FLAGS.map((flag) => [flag, simulatorFlagOn(flag)])
  )
  return isNativeAppVisible(providerFor(session), features)
}

function sidebarList(userId: string, kgID: string, params: URLSearchParams) {
  const limit = limitParam(params, "limit", 50)
  const pinnedLimit = limitParam(params, "pinnedLimit", 10, 50)
  const q = (params.get("q") ?? "").trim().toLowerCase()
  const provider = requestProviderParam(params.get("provider") ?? "")
  const status = requestStatusParam(params.get("status"))
  const agentId = (params.get("agentId") ?? "").trim()
  const directory = params.get("view") === "agents"
  if (params.has("view") && !directory) {
    throw new ProviderRequestError({
      error: "bad_view",
      message: "unsupported view",
    })
  }
  if ([...agentId].length > 512) {
    throw new ProviderRequestError({
      error: "bad_agent_id",
      message: "agentId is too long",
    })
  }
  if (
    directory &&
    ["router", "cursor", "pinnedCursor"].some((key) => params.has(key))
  ) {
    throw new ProviderRequestError({
      error: "bad_request",
      message: "agent directory requires agentCursor",
    })
  }
  const excludeConnectors = requestExcludeConnectorsParam(
    params.get("excludeConnectors") ?? "",
    directory,
    provider
  )
  const scoped = scopedSessions(userId, kgID, status)
  const registry = agentRegistry(userId, kgID)
  const filtered = directory
    ? []
    : filterSessions(scoped, q, provider, registry).filter(
        (session) => !agentId || simulatorSessionAgentId(session) === agentId
      )
  const recent = sortSessions(filtered.filter((session) => !session.pinned))
  const pinned = sortSessions(filtered.filter((session) => session.pinned))
  const recentPage = pageByCursor(
    recent,
    params.get("cursor") ?? "",
    cursorScope(userId, kgID, "recent", q, provider, agentId, status),
    limit
  )
  const pinnedPage = pageByCursor(
    pinned,
    params.get("pinnedCursor") ?? "",
    cursorScope(userId, kgID, "pinned", q, provider, agentId, status),
    pinnedLimit
  )
  // Mirrors chatSidebarAgentsForItems: the agents of the rows in THIS response,
  // then — only when searching — one fixed-size page of matching agents across
  // the scope, deduped against those. `agentCursor` pages that search alone.
  const sortedRegistryAgents = sortAgents([...registry.values()])
  const matchingAgents = filterAgents(
    sortedRegistryAgents,
    q,
    provider,
    excludeConnectors
  ).filter((agent) => !agentId || agent.id === agentId)
  const agents = agentsForRows(
    [...recentPage.items, ...pinnedPage.items],
    registry
  )
  let agentNextCursor = ""
  let firstPartyApps: ChatAgent[] | undefined
  if ((q && !agentId) || directory) {
    const rawAgentCursor = params.get("agentCursor") ?? ""
    const searchPage = pageAgentsByCursor(
      matchingAgents,
      rawAgentCursor,
      cursorScope(
        userId,
        kgID,
        directory ? "directory" : "agents",
        q,
        provider,
        agentId,
        status,
        excludeConnectors
      ),
      directory
        ? limitParam(params, "agentLimit", 50, MOCK_DIRECTORY_AGENT_LIMIT)
        : MOCK_SIDEBAR_AGENT_SEARCH_LIMIT
    )
    const added = new Set(agents.map((agent) => agent.id))
    for (const agent of searchPage.items) {
      if (added.has(agent.id)) continue
      added.add(agent.id)
      agents.push(
        directory ? withDirectoryActivity(userId, kgID, agent) : agent
      )
    }
    agentNextCursor = searchPage.nextCursor
    if (
      directory &&
      !rawAgentCursor &&
      !q &&
      !provider &&
      !agentId &&
      status === "active"
    ) {
      const apps = sortedRegistryAgents
        .filter((agent) => {
          const sidebarApp = agent.metadata.sidebarApp
          return (
            !!sidebarApp &&
            typeof sidebarApp === "object" &&
            (sidebarApp as { placement?: unknown }).placement === "apps"
          )
        })
        .map((agent) => withDirectoryActivity(userId, kgID, agent))
      if (apps.length > 0) firstPartyApps = apps
    }
  }

  return {
    items: recentPage.items.map((session) =>
      toSidebarItem(userId, kgID, session)
    ),
    nextCursor: recentPage.nextCursor,
    agents,
    ...(firstPartyApps ? { firstPartyApps } : {}),
    agentsTotal: matchingAgents.length,
    agentNextCursor,
    pinned: {
      items: pinnedPage.items.map((session) =>
        toSidebarItem(userId, kgID, session)
      ),
      nextCursor: pinnedPage.nextCursor,
      total: pinned.length,
      returned: pinnedPage.items.length,
      hasMore: !!pinnedPage.nextCursor,
    },
    warnings: [],
  }
}

function sidebarCounts(userId: string, kgID: string) {
  const sessions = scopedSessions(userId, kgID)
  const providerMap = new Map<
    string,
    {
      provider: string
      total: number
      pinned: number
      unread: number
      unreadMessages: number
    }
  >()
  let unreadTotal = 0
  let unreadMessages = 0
  for (const session of sessions) {
    const provider = providerFor(session)
    const state = stateFor(userId, kgID, session)
    const row = providerMap.get(provider) ?? {
      provider,
      total: 0,
      pinned: 0,
      unread: 0,
      unreadMessages: 0,
    }
    row.total += 1
    if (session.pinned) row.pinned += 1
    if (state.unread || state.unreadMessages > 0) {
      row.unread += 1
      row.unreadMessages += state.unreadMessages
      unreadTotal += 1
      unreadMessages += state.unreadMessages
    }
    providerMap.set(provider, row)
  }
  return {
    total: sessions.length,
    pinnedTotal: sessions.filter((session) => session.pinned).length,
    unreadTotal,
    unreadMessages,
    agentsTotal: agentRegistry(userId, kgID).size,
    providers: [...providerMap.values()].sort((a, b) =>
      a.provider.localeCompare(b.provider)
    ),
  }
}

function sidebarUnread(userId: string, kgID: string, params: URLSearchParams) {
  const provider = requestProviderParam(params.get("provider") ?? "")
  const unread = sortSessions(
    scopedSessions(userId, kgID).filter((session) => {
      const state = stateFor(userId, kgID, session)
      return (
        (!provider || providerFor(session).toLowerCase() === provider) &&
        (state.unread || state.unreadMessages > 0)
      )
    })
  )
  const page = pageByCursor(
    unread,
    params.get("cursor") ?? "",
    cursorScope(userId, kgID, "unread", "", provider),
    limitParam(params, "limit", 50)
  )
  const registry = agentRegistry(userId, kgID)
  return {
    items: page.items.map((session) => toSidebarItem(userId, kgID, session)),
    agents: agentsForRows(page.items, registry),
    agentsTotal: agentsForRows(unread, registry).length,
    nextCursor: page.nextCursor,
    total: unread.length,
    unreadMessages: unread.reduce(
      (sum, session) => sum + stateFor(userId, kgID, session).unreadMessages,
      0
    ),
  }
}

function markRead(
  userId: string,
  kgID: string,
  itemId: string,
  options: RequestInit
): MockChatSidebarResult {
  const session = scopedSessions(userId, kgID).find((s) => s.id === itemId)
  if (!session) {
    return { handled: true, status: 404, body: { error: "item not found" } }
  }
  const body = parseBody(options.body)
  const state = stateFor(userId, kgID, session)
  if (body.readToken !== readTokenFor(userId, kgID, session, state)) {
    return {
      handled: true,
      status: 409,
      body: {
        id: itemId,
        provider: providerFor(session),
        marked: false,
        item: toSidebarItem(userId, kgID, session),
        unreadMessages: state.unreadMessages,
      },
    }
  }
  state.unread = false
  state.unreadMessages = 0
  state.version += 1
  readStates.set(stateKey(userId, kgID, session.id), state)
  return {
    handled: true,
    status: 200,
    body: {
      id: itemId,
      provider: providerFor(session),
      marked: true,
      readAt: simulatorTimestamp,
      item: toSidebarItem(userId, kgID, session),
      unreadMessages: 0,
    },
  }
}

const CONNECTOR_PROVIDERS = new Set([
  "telegram",
  "whatsapp",
  "slack",
  "discord",
  "googlemessages",
  "groupme",
])

function markAllRead(
  userId: string,
  kgID: string,
  options: RequestInit
): MockChatSidebarResult {
  const body = parseJsonRecord(options.body)
  const scope =
    typeof body.scope === "string" ? body.scope.trim().toLowerCase() : ""
  const rawProvider =
    typeof body.provider === "string" ? body.provider.trim().toLowerCase() : ""
  const agentId = typeof body.agentId === "string" ? body.agentId.trim() : ""

  if (!["all", "apps", "provider", "agent"].includes(scope)) {
    return {
      handled: true,
      status: 400,
      body: { error: "bad_request", message: "unsupported read-all scope" },
    }
  }
  if (
    scope === "provider" &&
    (!rawProvider || !BACKEND_PROVIDERS.has(rawProvider))
  ) {
    return {
      handled: true,
      status: 400,
      body: { error: "bad_request", message: "unsupported provider" },
    }
  }
  if (scope === "agent" && !agentId) {
    return {
      handled: true,
      status: 400,
      body: { error: "bad_request", message: "agentId is required" },
    }
  }

  let markedChats = 0
  let markedMessages = 0
  for (const session of scopedSessions(userId, kgID)) {
    const provider = providerFor(session).toLowerCase()
    const sessionAgent = simulatorSessionAgentId(session)
    const matches =
      scope === "all" ||
      (scope === "apps" && CONNECTOR_PROVIDERS.has(provider)) ||
      (scope === "provider" && provider === rawProvider) ||
      (scope === "agent" &&
        (sessionAgent === agentId ||
          (agentId === "main" &&
            (session.id === "main" || sessionAgent === "main"))))
    if (!matches) continue
    const state = stateFor(userId, kgID, session)
    if (!state.unread && state.unreadMessages <= 0) continue
    markedChats += 1
    markedMessages += state.unreadMessages ?? 0
    state.unread = false
    state.unreadMessages = 0
    state.version += 1
    readStates.set(stateKey(userId, kgID, session.id), state)
  }

  return {
    handled: true,
    status: 200,
    body: {
      scope,
      provider: rawProvider || undefined,
      agentId: agentId || undefined,
      markedChats,
      markedMessages,
      readAt: simulatorTimestamp,
    },
  }
}

function toSidebarItem(userId: string, kgID: string, session: Session) {
  const state = stateFor(userId, kgID, session)
  return {
    id: session.id,
    kgID,
    type: session.type,
    title: session.title,
    status: session.status,
    pinned: !!session.pinned,
    metadata: session.metadata ?? null,
    createdAt: safeIso(session.createdAt),
    updatedAt: safeIso(session.updatedAt),
    lastActivityAt: safeIso(session.updatedAt),
    agentId: simulatorSessionAgentId(session),
    threadKind: session.threadKind,
    provider: providerFor(session),
    unread: state.unread,
    unreadMessages: state.unreadMessages,
    readToken: readTokenFor(userId, kgID, session, state),
    ...(session.type === "external" && session.metadata?.provider
      ? {
          memorySaving: session.memorySaving ?? true,
          notificationChannel: session.notificationChannel ?? false,
        }
      : {}),
  }
}

/**
 * The scope's agents table: one agent per distinct stored `agentId`, plus the
 * standalone agent rows no session names. Rows without an agent contribute
 * nothing, as on the backend.
 */
export function simulatorChatAgentsForGraph(kgID = ""): ChatAgent[] {
  return sortAgents([...agentRegistry(SIMULATOR_USER_ID, kgID).values()])
}

function agentRegistry(userId: string, kgID: string): Map<string, ChatAgent> {
  const threadsByAgent = new Map<string, Session[]>()
  for (const session of scopedSessions(userId, kgID)) {
    const id = simulatorSessionAgentId(session)
    if (!id) continue
    const threads = threadsByAgent.get(id)
    if (threads) threads.push(session)
    else threadsByAgent.set(id, [session])
  }
  const rows = simulatorChatAgentRows.filter(
    (row) => (row.kgId ?? "") === (MAIN_KG_SCOPES.has(kgID) ? "" : kgID)
  )
  const rowsById = new Map(rows.map((row) => [row.id, row]))
  const savedCustomizations = readSimulatorAgentCustomizations()
  const registry = new Map<string, ChatAgent>()
  for (const id of new Set([...threadsByAgent.keys(), ...rowsById.keys()])) {
    const row = rowsById.get(id)
    const threads = sortSessions(threadsByAgent.get(id) ?? [])
    const mainThread = threads.find(
      (session) =>
        session.threadKind === "main" ||
        (!session.threadKind && session.id === id)
    )
    const profile = mainThread ?? threads[0]
    const activity = threads[0]
      ? safeDate(threads[0].updatedAt)
      : safeDate(row?.lastActivityAt ?? simulatorTimestamp)
    const savedCustom = savedCustomizations[id]
    registry.set(id, {
      id,
      kind: row?.kind ?? (profile ? agentKindFor(profile) : "chat"),
      name:
        row?.name ??
        savedCustom?.name ??
        (profile ? agentNameFor(profile) : id),
      mainThreadId: row?.mainThreadId ?? mainThread?.id ?? id,
      kgId: kgID,
      status: row?.status ?? "active",
      pinned: row?.pinned ?? savedCustom?.pinned ?? !!mainThread?.pinned,
      // A standalone agent still owns its (unloaded) main thread.
      threadCount: Math.max(threads.length, 1),
      lastActivityAt: activity,
      createdAt: safeDate(
        threads.map((session) => safeIso(session.createdAt)).sort()[0] ??
          simulatorTimestamp
      ),
      updatedAt: activity,
      metadata: {
        ...(profile?.metadata ?? {}),
        provider: profile ? providerFor(profile) : "ditto",
        ...row?.metadata,
        ...(savedCustom?.avatar ? { avatar: savedCustom.avatar } : {}),
      },
      connections:
        row?.connections ?? (profile ? connectionsFor(profile, id) : []),
    })
  }
  return registry
}

/**
 * Mirrors backend hydrateChatSidebarAgentActivity: the directory's unread
 * counts over the agent's threads, and one line from the newest message of
 * its most recently active thread.
 */
function withDirectoryActivity(
  userId: string,
  kgID: string,
  agent: ChatAgent
): ChatAgent {
  const threads = sortSessions(
    scopedSessions(userId, kgID).filter(
      (session) => simulatorSessionAgentId(session) === agent.id
    )
  )
  let unreadChats = 0
  let unreadMessages = 0
  for (const session of threads) {
    const state = stateFor(userId, kgID, session)
    if (state.unread || state.unreadMessages > 0) {
      unreadChats += 1
      unreadMessages += state.unreadMessages
    }
  }
  const latest = threads[0]
  const memory = latest
    ? // Conversations are stored newest first.
      simulatorConversationsBySession.get(latest.id)?.[0]
    : undefined
  const textOf = (parts: unknown): string =>
    (Array.isArray(parts) ? parts : [])
      .map((part: { type?: string; content?: unknown }) =>
        part?.type === "text" && typeof part.content === "string"
          ? part.content
          : ""
      )
      .join(" ")
      .replace(/[#*`>_~]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 160)
  const reply = memory ? textOf(memory.output) : ""
  const prompt = memory ? textOf(memory.input) : ""
  return {
    ...agent,
    unreadChats,
    unreadMessages,
    pendingApprovals: pendingApprovalsByAgent.get(agent.id) ?? 0,
    lastMessage:
      memory && latest && (reply || prompt)
        ? {
            at: memory.timestamp,
            threadId: latest.id,
            text: reply || prompt,
            senderName: "",
            fromSelf: !reply,
          }
        : undefined,
  }
}

/** The agents of these rows only: each row's stored `agentId`, never invented. */
function agentsForRows(
  sessions: readonly Session[],
  registry: ReadonlyMap<string, ChatAgent>
): ChatAgent[] {
  const byId = new Map<string, ChatAgent>()
  for (const session of sessions) {
    const agent = registry.get(simulatorSessionAgentId(session))
    if (agent) byId.set(agent.id, agent)
  }
  return sortAgents([...byId.values()])
}

function sortAgents(agents: ChatAgent[]): ChatAgent[] {
  return agents.sort((a, b) => {
    const am = a.lastActivityAt?.getTime() ?? 0
    const bm = b.lastActivityAt?.getTime() ?? 0
    return bm - am || b.id.localeCompare(a.id)
  })
}

function connectionsFor(session: Session, agentId: string): AgentConnection[] {
  const provider = providerFor(session)
  if (provider === "ditto") return []
  const createdAt = safeDate(session.createdAt)
  return [
    {
      id: `sim-connection:${agentId}:${provider}`,
      agentId,
      kind:
        session.metadata?.kind === "inference_endpoint"
          ? "inference_endpoint"
          : "connector",
      refId: String(session.metadata?.source ?? provider),
      name: String(session.metadata?.connector ?? provider),
      sessionCooldownSeconds: 600,
      createdAt,
      lastUsedAt: safeDate(session.updatedAt),
      expiresAt: null,
      revokedAt: null,
    },
  ]
}

function filterSessions(
  sessions: readonly Session[],
  q: string,
  provider: string,
  registry: ReadonlyMap<string, ChatAgent>
) {
  return sessions.filter((session) => {
    if (provider && providerFor(session).toLowerCase() !== provider)
      return false
    if (!q) return true
    return matchesSearch(searchableSessionFields(session, registry), q)
  })
}

const MESSAGING_CONNECTOR_PROVIDERS = new Set([
  "telegram",
  "whatsapp",
  "slack",
  "discord",
  "googlemessages",
  "groupme",
])

function filterAgents(
  agents: readonly ChatAgent[],
  q: string,
  provider: string,
  excludeConnectors = false
) {
  return agents.filter((agent) => {
    const rawProvider =
      typeof agent.metadata.provider === "string"
        ? agent.metadata.provider.trim().toLowerCase()
        : ""
    const agentProvider =
      rawProvider || (agent.kind === "inference_endpoint" ? "inference" : "")
    if (provider && agentProvider !== provider) return false
    if (
      excludeConnectors &&
      (agent.kind === "connector" ||
        MESSAGING_CONNECTOR_PROVIDERS.has(agentProvider))
    ) {
      return false
    }
    if (!q) return true
    // Directory search includes the active connection identity shown in UI.
    return matchesSearch(
      [
        truncate(agent.name, 512),
        truncate(metadataText(agent.metadata, "description"), 512),
        metadataText(agent.metadata, "provider"),
        metadataText(agent.metadata, "source"),
        ...agent.connections
          .filter(
            (connection) =>
              !connection.revokedAt &&
              (!connection.expiresAt ||
                connection.expiresAt.getTime() > Date.now())
          )
          .map((connection) => connection.name),
      ],
      q
    )
  })
}

/**
 * Exactly the columns ListChatSidebarThreads searches, at the widths its base
 * CTE truncates them to: the title, the joined agent's name and description,
 * and six metadata keys. Ids, providers, sources, logos, sender names and
 * inference fields are returned but never searched, so they are not here.
 */
function searchableSessionFields(
  session: Session,
  registry: ReadonlyMap<string, ChatAgent>
) {
  const metadata = (session.metadata ?? {}) as Record<string, unknown>
  const agent = registry.get(simulatorSessionAgentId(session))
  return [
    truncate(session.title, 512),
    agent?.name,
    truncate(metadataText(metadata, "chat"), 256),
    truncate(metadataText(metadata, "connector"), 128),
    truncate(metadataText(metadata, "threadId"), 256),
    truncate(metadataText(metadata, "threadKind"), 64),
    truncate(
      metadataText(metadata, "contactName") ?? metadataText(metadata, "chat"),
      256
    ),
    truncate(metadataText(metadata, "contactHandle"), 256),
    agent && truncate(metadataText(agent.metadata, "description"), 512),
  ]
}

function matchesSearch(fields: ReadonlyArray<string | undefined>, q: string) {
  return fields.some((field) => !!field && field.toLowerCase().includes(q))
}

function metadataText(
  metadata: Record<string, unknown> | null | undefined,
  key: string
): string | undefined {
  const value = metadata?.[key]
  return value == null ? undefined : String(value)
}

function truncate(value: string | undefined, max: number) {
  return value === undefined ? undefined : [...value].slice(0, max).join("")
}

function sortSessions(sessions: readonly Session[]) {
  return [...sessions].sort(
    (a, b) =>
      safeMs(b.updatedAt) - safeMs(a.updatedAt) || b.id.localeCompare(a.id)
  )
}

function pageByCursor(
  sessions: readonly Session[],
  cursor: string,
  scope: string,
  limit: number
) {
  const decoded = decodeCursor(cursor)
  if (decoded && decoded.scope !== scope) throw cursorError("scope mismatch")
  const source = decoded
    ? sessions.filter((session) => isSessionAfterCursor(session, decoded))
    : sessions
  const items = source.slice(0, limit)
  const last = items.at(-1)
  return {
    items,
    nextCursor:
      last && items.length < source.length
        ? encodeCursor(scope, safeIso(last.updatedAt), last.id)
        : "",
  }
}

function pageAgentsByCursor(
  agents: readonly ChatAgent[],
  cursor: string,
  scope: string,
  limit: number
) {
  const decoded = decodeCursor(cursor)
  if (decoded && decoded.scope !== scope) throw cursorError("scope mismatch")
  const source = decoded
    ? agents.filter((agent) => isAgentAfterCursor(agent, decoded))
    : agents
  const items = source.slice(0, limit)
  const last = items.at(-1)
  return {
    items,
    nextCursor:
      last && items.length < source.length
        ? encodeCursor(
            scope,
            last.lastActivityAt?.toISOString() ?? simulatorTimestamp,
            last.id
          )
        : "",
  }
}

function encodeCursor(scope: string, updatedAt: string, id: string) {
  return encodeURIComponent([scope, updatedAt, id].join(CURSOR_SEPARATOR))
}

function cursorError(message: string) {
  return new CursorRequestError({
    error: "bad_cursor",
    message,
  })
}

function decodeCursor(cursor: string) {
  if (!cursor) return null
  let decoded = ""
  try {
    decoded = decodeURIComponent(cursor)
  } catch {
    throw cursorError("malformed cursor")
  }
  const [scope, updatedAt, id] = decoded.split(CURSOR_SEPARATOR)
  if (!scope || !updatedAt || !id || Number.isNaN(Date.parse(updatedAt))) {
    throw cursorError("malformed cursor")
  }
  return { scope, updatedAt, id }
}

function cursorScope(
  userId: string,
  kgID: string,
  lane: string,
  q = "",
  provider = "",
  agentId = "",
  status: SidebarStatus = "active",
  excludeConnectors = false
) {
  let scope = [userId, kgID, lane, q, provider].join(":")
  if (agentId) scope = `${scope}:agent=${agentId}`
  if (status !== "active") scope = `${scope}:status=${status}`
  if (excludeConnectors) scope = `${scope}:excludeConnectors=1`
  return scope
}

function isSessionAfterCursor(
  session: Session,
  cursor: { updatedAt: string; id: string }
) {
  return isDescTupleAfter(safeMs(session.updatedAt), session.id, cursor)
}

function isAgentAfterCursor(
  agent: ChatAgent,
  cursor: { updatedAt: string; id: string }
) {
  return isDescTupleAfter(
    agent.lastActivityAt?.getTime() ?? 0,
    agent.id,
    cursor
  )
}

function isDescTupleAfter(
  updatedMs: number,
  id: string,
  cursor: { updatedAt: string; id: string }
) {
  const cursorMs = Date.parse(cursor.updatedAt)
  if (updatedMs < cursorMs) return true
  if (updatedMs > cursorMs) return false
  return id.localeCompare(cursor.id) < 0
}

function limitParam(
  params: URLSearchParams,
  key: string,
  fallback: number,
  max = 100
) {
  const raw = Number(params.get(key) ?? fallback)
  if (!Number.isInteger(raw) || raw <= 0) {
    throw new ProviderRequestError({
      error: "bad_limit",
      message: `${key} must be a positive integer`,
    })
  }
  return Math.min(raw, max)
}

function providerFor(session: Session) {
  if (session.metadata?.kind === "inference_endpoint") return "inference"
  return (
    normalizeProviderValue(
      String(session.metadata?.provider ?? session.metadata?.source ?? "ditto")
    ) ?? "ditto"
  )
}

function normalizeProviderParam(value: string) {
  const provider = value.trim().toLowerCase()
  if (!provider) return ""
  return BACKEND_PROVIDERS.has(provider) ? provider : "__unsupported__"
}

function requestProviderParam(value: string) {
  const provider = normalizeProviderParam(value)
  if (provider === "__unsupported__") {
    throw new ProviderRequestError({
      error: "bad_provider",
      message: "unsupported provider",
    })
  }
  return provider
}

function requestExcludeConnectorsParam(
  value: string,
  directory: boolean,
  provider: string
) {
  const normalized = value.trim().toLowerCase()
  let exclude = false
  if (normalized === "1" || normalized === "true") {
    exclude = true
  } else if (
    normalized !== "" &&
    normalized !== "0" &&
    normalized !== "false"
  ) {
    throw new ProviderRequestError({
      error: "bad_request",
      message: "excludeConnectors must be a boolean",
    })
  }
  if (exclude && !directory) {
    throw new ProviderRequestError({
      error: "bad_request",
      message: "excludeConnectors requires view=agents",
    })
  }
  if (exclude && provider) {
    throw new ProviderRequestError({
      error: "bad_request",
      message: "excludeConnectors cannot be combined with provider",
    })
  }
  return exclude
}

function normalizeProviderValue(value: string) {
  const provider = value.trim().toLowerCase()
  if (BACKEND_PROVIDERS.has(provider)) return provider
  if (provider.includes("inference")) return "inference"
  if (provider.includes("telegram")) return "telegram"
  if (provider.includes("whatsapp")) return "whatsapp"
  if (provider.includes("slack")) return "slack"
  if (provider.includes("discord")) return "discord"
  if (provider.includes("googlemessages")) return "googlemessages"
  return null
}

function agentNameFor(session: Session) {
  return String(
    session.metadata?.connector ??
      session.metadata?.inference?.slug ??
      session.metadata?.chat ??
      session.title
  )
}

function agentKindFor(session: Session) {
  if (session.metadata?.kind === "inference_endpoint")
    return "inference_endpoint"
  if (session.type === "external") return "connector"
  return "chat"
}

function defaultReadState(session: Session): SidebarReadState {
  // A scenario may seed a thread's unread count (large-space: 99+ rows).
  const seeded = simulatorUnreadSeeds.get(session.id)
  if (seeded !== undefined)
    return { unread: seeded > 0, unreadMessages: seeded, version: 1 }
  const externalIndex = simulatorSessions
    .filter((candidate) => candidate.type === "external")
    .findIndex((candidate) => candidate.id === session.id)
  const unread = externalIndex >= 0 && externalIndex < 3
  return {
    unread,
    unreadMessages: unread ? 1 : 0,
    version: 1,
  }
}

function stateFor(userId: string, kgID: string, session: Session) {
  const key = stateKey(userId, kgID, session.id)
  const existing = readStates.get(key)
  if (existing) return existing
  const next = defaultReadState(session)
  readStates.set(key, next)
  return next
}

function stateKey(userId: string, kgID: string, sessionId: string) {
  return `${userId}\u0000${kgID}\u0000${sessionId}`
}

function readTokenFor(
  userId: string,
  kgID: string,
  session: Session,
  state: SidebarReadState
) {
  return `sim-read:${userId}:${kgID}:${session.id}:${state.version}`
}

function safeDate(value: string | Date | undefined) {
  const date = value instanceof Date ? value : new Date(value ?? "")
  return Number.isFinite(date.getTime()) ? date : new Date(simulatorTimestamp)
}

function safeIso(value: string | Date | undefined) {
  return safeDate(value).toISOString()
}

function safeMs(value: string | Date | undefined) {
  return safeDate(value).getTime()
}

function parseJsonRecord(
  body: BodyInit | null | undefined
): Record<string, unknown> {
  if (!body || typeof body !== "string") return {}
  try {
    const parsed: unknown = JSON.parse(body)
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

function parseBody(body: BodyInit | null | undefined): { readToken?: string } {
  if (!body) return {}
  if (typeof body !== "string") return {}
  try {
    const parsed = JSON.parse(body) as { readToken?: unknown }
    return typeof parsed.readToken === "string"
      ? { readToken: parsed.readToken }
      : {}
  } catch {
    return {}
  }
}
