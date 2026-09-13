import type { AgentConnection, ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import { SIMULATOR_USER_ID } from "./simulatorConfig"
import { simulatorSessions, simulatorTimestamp } from "./mockChatState"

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
])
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

const readStates = new Map<string, SidebarReadState>()

export function resetMockChatSidebarState() {
  readStates.clear()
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

  const userId = decodeURIComponent(match[1] ?? "")
  if (userId !== SIMULATOR_USER_ID) {
    return { handled: true, status: 403, body: { error: "wrong user scope" } }
  }

  const suffix = match[2] ?? ""
  const kgID = url.searchParams.get("kg") ?? ""
  if (!KNOWN_KG_SCOPES.has(kgID)) {
    return { handled: true, status: 404, body: { error: "unknown graph" } }
  }

  if (method === "GET" && suffix === "counts") {
    return { handled: true, status: 200, body: sidebarCounts(userId, kgID) }
  }

  if (method === "GET" && suffix === "unread") {
    return withCursorErrors(() => sidebarUnread(userId, kgID, url.searchParams))
  }

  const itemMatch = suffix.match(/^items\/([^/]+)(?:\/(read))?$/)
  if (itemMatch) {
    const itemId = decodeURIComponent(itemMatch[1] ?? "")
    if (method === "GET" && !itemMatch[2]) {
      const item = scopedSessions(userId, kgID).find((s) => s.id === itemId)
      return item
        ? {
            handled: true,
            status: 200,
            body: {
              item: toSidebarItem(userId, kgID, item),
              agents: agentsFor([item], kgID),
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

function scopedSessions(userId: string, kgID: string) {
  if (!MAIN_KG_SCOPES.has(kgID)) return []
  return simulatorSessions.filter((session) => session.status === "active")
}

function sidebarList(userId: string, kgID: string, params: URLSearchParams) {
  const limit = limitParam(params, "limit", 50)
  const pinnedLimit = limitParam(params, "pinnedLimit", 10, 50)
  const agentLimit = limitParam(params, "agentLimit", 50)
  const q = (params.get("q") ?? "").trim().toLowerCase()
  const provider = requestProviderParam(params.get("provider") ?? "")
  const filtered = filterSessions(scopedSessions(userId, kgID), q, provider)
  const recent = sortSessions(filtered.filter((session) => !session.pinned))
  const pinned = sortSessions(filtered.filter((session) => session.pinned))
  const recentPage = pageByCursor(
    recent,
    params.get("cursor") ?? "",
    cursorScope(userId, kgID, "recent", q, provider),
    limit
  )
  const pinnedPage = pageByCursor(
    pinned,
    params.get("pinnedCursor") ?? "",
    cursorScope(userId, kgID, "pinned", q, provider),
    pinnedLimit
  )
  const agents = filterAgents(agentsFor(filtered, kgID), q, provider)
  const agentPage = pageAgentsByCursor(
    agents,
    params.get("agentCursor") ?? "",
    cursorScope(userId, kgID, "agents", q, provider),
    agentLimit
  )

  return {
    items: recentPage.items.map((session) =>
      toSidebarItem(userId, kgID, session)
    ),
    nextCursor: recentPage.nextCursor,
    agents: agentPage.items,
    agentsTotal: agents.length,
    agentNextCursor: agentPage.nextCursor,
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
    agentsTotal: agentsFor(sessions, kgID).length,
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
  return {
    items: page.items.map((session) => toSidebarItem(userId, kgID, session)),
    agents: agentsFor(page.items, kgID),
    agentsTotal: agentsFor(unread, kgID).length,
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
    agentId: session.agentId ?? agentIdFor(session),
    threadKind: session.threadKind,
    provider: providerFor(session),
    unread: state.unread,
    unreadMessages: state.unreadMessages,
    readToken: readTokenFor(userId, kgID, session, state),
  }
}

function agentsFor(sessions: readonly Session[], kgID: string): ChatAgent[] {
  const byId = new Map<string, ChatAgent>()
  for (const session of sessions) {
    const id = agentIdFor(session)
    const existing = byId.get(id)
    const activity = safeDate(session.updatedAt)
    if (existing) {
      existing.threadCount += 1
      if (!existing.lastActivityAt || activity > existing.lastActivityAt)
        existing.lastActivityAt = activity
      continue
    }
    byId.set(id, {
      id,
      kind: agentKindFor(session),
      name: agentNameFor(session),
      mainThreadId:
        session.threadKind === "normal" && session.agentId
          ? session.agentId
          : session.id,
      kgId: kgID,
      status: "active",
      pinned: !!session.pinned,
      threadCount: 1,
      lastActivityAt: activity,
      createdAt: safeDate(session.createdAt),
      updatedAt: safeDate(session.updatedAt),
      metadata: {
        ...(session.metadata ?? {}),
        provider: providerFor(session),
      },
      connections: connectionsFor(session, id),
    })
  }
  return [...byId.values()].sort((a, b) => {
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
  provider: string
) {
  return sessions.filter((session) => {
    if (provider && providerFor(session).toLowerCase() !== provider)
      return false
    if (!q) return true
    return searchableSessionText(session).includes(q)
  })
}

function filterAgents(
  agents: readonly ChatAgent[],
  q: string,
  provider: string
) {
  return agents.filter((agent) => {
    const agentProvider = String(agent.metadata.provider ?? "").toLowerCase()
    if (provider && agentProvider !== provider) return false
    if (!q) return true
    return [
      agent.id,
      agent.name,
      agent.kind,
      agent.mainThreadId,
      agentProvider,
      ...agent.connections.map((connection) =>
        [connection.name, connection.refId, connection.kind].join(" ")
      ),
    ]
      .join(" ")
      .toLowerCase()
      .includes(q)
  })
}

function searchableSessionText(session: Session) {
  const metadata = session.metadata ?? {}
  return [
    session.id,
    session.title,
    session.type,
    metadata.provider,
    metadata.logoKey,
    metadata.connector,
    metadata.source,
    metadata.chat,
    metadata.contactName,
    metadata.contactHandle,
    metadata.latestSenderName,
    metadata.inference?.slug,
    metadata.inference?.harness,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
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
  provider = ""
) {
  return [userId, kgID, lane, q, provider].join(":")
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
  if (!Number.isFinite(raw) || raw <= 0) return fallback
  return Math.min(Math.floor(raw), max)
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

function agentIdFor(session: Session) {
  return (
    session.agentId || session.metadata?.inference?.parentThreadId || session.id
  )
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
