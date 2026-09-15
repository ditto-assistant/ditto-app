import type { AgentConnection, ChatAgent } from "@/api/chatAgents"
import type { Connection } from "@/api/connectors"
import {
  inferenceHarnessLabel,
  isInferenceSession,
  isSearchCardSession,
  type Session,
} from "@/api/sessions"
import {
  buildAgentSidebarModel,
  folderSessions,
  MAIN_AGENT_ID,
} from "@/components/threads/agentFolders"

/**
 * `ditto`: Main Ditto — the Main Agent, holding its own threads. `agent`: one
 * other chat agent, holding that agent's threads. `app`: one chat provider
 * (Telegram, Slack, …), containing every account's conversations. `router`:
 * ONE Router — a single inference endpoint — holding the coding-agent sessions
 * that ran against it. `agents`: every external agent (an MCP client such as
 * claude.ai or Cursor, one thread per source), as ONE contact.
 *
 * A Router is deliberately NOT an `app`. Chat apps are how people reach the
 * user; a Router is an endpoint harnesses call. They are separate kinds so the
 * directory can list, count and scope them independently.
 */
export type V2ChatContactKind =
  | "ditto"
  | "agent"
  | "app"
  | "router"
  | "connection"
  | "agents"

export interface V2ChatContactConversation {
  id: string | null
  title: string
  /** Leads the row's second line ("Claude Code · Active Sep 5"). */
  detail?: string
  /** Context to reopen when a flat recent thread is selected. */
  sourceContactId?: string
  pinned?: boolean
  status: string
  updatedAt: string
}

/**
 * One group of conversations inside a consolidated contact's detail — an
 * endpoint's sessions, or an external agent's threads. An empty label renders
 * the rows without a heading.
 */
export interface V2ChatContactSection {
  key: string
  label: string
  conversations: V2ChatContactConversation[]
}

export interface V2ChatContact {
  id: string
  kind: V2ChatContactKind
  name: string
  subtitle: string
  provider?: string
  /**
   * Set on a `router` contact: the endpoint identity the SERVER counts by
   * (`counts.routers[].routerId`), so an authoritative total can be matched to
   * the row without re-deriving it from whichever threads happen to be loaded.
   */
  routerId?: string
  logoKey?: string
  resourceAgentId?: string
  status: string
  updatedAt: string
  /** Every conversation, newest first — what streaming and "Message" read. */
  conversations: V2ChatContactConversation[]
  /** Set on consolidated contacts; the detail panel renders these instead. */
  sections?: V2ChatContactSection[]
  /**
   * The chat agent this row IS, when it is one ("main" for Main Ditto). Drives
   * the artifact scope and the agent actions menu.
   */
  agentId?: string
  /**
   * The agent's real main-thread id ("main" for Main Ditto). "Main Thread"
   * opens it directly — the feed fetches by id, so the thread does not need to
   * be in the loaded lanes.
   */
  mainThreadId?: string
  /**
   * Persisted expansion key, SHARED with the V1 sidebar (`agent:<agentId>`), so
   * collapsing an agent in one shell collapses it in the other.
   */
  folderKey?: string
  /**
   * The agent's threads, rendered as a second layer under the row itself.
   * Absent or empty means "no chevron, plain row" — the same rule V1 uses.
   * `conversations` still holds the full list (main thread first) for the
   * detail panel and for streaming.
   */
  threads?: V2ChatContactConversation[]
  /** Pin state of the agent's main thread; false for every other kind. */
  pinned?: boolean
  /** Server total, never a visible chat-count badge. */
  threadCount?: number
  connections?: AgentConnection[]
  linkedAgentIds?: string[]
  connectionKind?: string
  connectionRefId?: string
}

const timestamp = (value: string): number => Date.parse(value) || 0

const newestFirst = (
  left: V2ChatContactConversation,
  right: V2ChatContactConversation
): number => timestamp(right.updatedAt) - timestamp(left.updatedAt)

/**
 * When a conversation last moved.
 *
 * `session.updatedAt` is the thread ROW's timestamp, and a Postgres trigger
 * (`update_chat_threads_timestamp`) stamps it with NOW() on every UPDATE of
 * that row whatever column was written — so raw-buffer counting, compaction,
 * a read-cursor reconcile and every shell upsert all push it forward. On a
 * connector thread it runs hours, often days, ahead of the newest message and
 * every chat in the sidebar ends up claiming it was active today. When the
 * backend can tell us the real activity (newest message, edit, or reaction
 * change) prefer it.
 */
export type ThreadActivityLookup = (sessionID: string) => string | undefined

const toConversation = (
  session: Session,
  activityAt?: ThreadActivityLookup
): V2ChatContactConversation => ({
  id: session.id,
  title: session.title || "Untitled chat",
  status: session.status,
  updatedAt: activityAt?.(session.id) || session.updatedAt,
})

const connectionForSession = (
  connections: readonly Connection[],
  session: Session
): Connection | undefined => {
  const provider = session.metadata?.provider?.trim().toLowerCase()
  const candidates = connections.filter(
    (connection) => connection.provider.trim().toLowerCase() === provider
  )
  const id = session.metadata?.connectionId || session.metadata?.connectionID
  if (id) return candidates.find((connection) => connection.id === id)
  const agentId = session.metadata?.agentId || session.metadata?.agentUserID
  if (agentId)
    return candidates.find((connection) => connection.agentId === agentId)
  return candidates.length === 1 ? candidates[0] : undefined
}

const latestValue = (conversations: V2ChatContactConversation[]): string =>
  conversations.reduce(
    (latest, conversation) =>
      timestamp(conversation.updatedAt) > timestamp(latest)
        ? conversation.updatedAt
        : latest,
    ""
  )

const PROVIDER_NAMES: Readonly<Record<string, string>> = {
  discord: "Discord",
  googlemessages: "Google Messages",
  messenger: "Messenger",
  signal: "Signal",
  slack: "Slack",
  telegram: "Telegram",
  whatsapp: "WhatsApp",
}

/**
 * A chat-app row represents the provider, not the connected account. Account
 * display names such as "Ditto", a Telegram profile name, or a paired-device
 * number belong inside that provider's settings, not in the root directory.
 */
const providerContactName = (provider: string, session: Session): string => {
  const knownName = PROVIDER_NAMES[provider.replace(/[^a-z0-9]/g, "")]
  return (
    knownName ||
    session.metadata?.connector?.trim() ||
    provider
      .split(/[-_\s]+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ")
  )
}

const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`

const newestSession = (sessions: readonly Session[]): Session =>
  sessions.reduce((current, session) =>
    timestamp(session.updatedAt) > timestamp(current.updatedAt)
      ? session
      : current
  )

/** The endpoint's slug from a gateway thread's metadata ("inference:work" → "work"). */
const inferenceEndpointSlug = (session: Session): string =>
  session.metadata?.inference?.slug?.trim() ||
  (session.metadata?.source ?? "").replace(/^inference:/, "").trim() ||
  session.title.replace(/^inference:/, "").trim() ||
  "endpoint"

/** An endpoint-derived agent id: the prefix plus exactly 12 hex characters. */
const ENDPOINT_AGENT_ID = /^external:inference-[0-9a-f]{12}$/

/**
 * The Router identity a thread belongs to, or "" when it belongs to none.
 *
 * Mirrors the server rule (`CountChatSidebarRouters` and both sidebar lanes):
 * the endpoint id from the thread metadata, then the agent id ONLY when it is
 * genuinely endpoint-shaped. Capped at 128 characters like the server.
 *
 * The slug is deliberately NOT a fallback, and the asymmetry is the point. A
 * Postgres trigger gives EVERY thread an agent id equal to its own id, so an
 * unrestricted agent-id fallback keys an ordinary chat as a Router — hence the
 * shape check. The slug fails in the other direction: it is a renameable
 * display name that a client writes, so keying on it lets a thread claim
 * another endpoint's Router and repartitions a Router when someone renames it.
 * The server dropped it for those reasons, and a client fallback the server
 * does not have would mint Router rows the server denies: `counts.routers[]`
 * would carry no matching id, and a scoped request would come back empty.
 */
export const routerIdentity = (session: Session): string => {
  const endpointId = session.metadata?.inference?.endpointId?.trim()
  if (endpointId) return endpointId.slice(0, 128)
  const agentId = session.agentId?.trim()
  if (agentId && ENDPOINT_AGENT_ID.test(agentId)) return agentId
  return ""
}

/**
 * One contact per Router — never one row for all of them.
 *
 * A Router is a single inference endpoint: its own thread, plus the harness
 * sessions that ran against it. Folding every endpoint into one "Inference
 * endpoints" row hid which Router was actually busy, made its session list
 * unbounded in practice (every endpoint's sessions in one array), and used a
 * name the product has retired. Each Router now owns its row, its own bounded
 * session list, and a count the server can state authoritatively.
 */
function buildRouterContacts(sessions: readonly Session[]): V2ChatContact[] {
  if (sessions.length === 0) return []
  const byEndpoint = new Map<string, Session[]>()
  for (const session of sessions) {
    const key = routerIdentity(session)
    // A thread that resolves to no endpoint is not a Router. The server
    // classifies it as an ordinary chat, so minting a contact for it here
    // would advertise a Router that `counts.routers[]` has no row for and
    // that a scoped request answers empty.
    if (!key) continue
    byEndpoint.set(key, [...(byEndpoint.get(key) ?? []), session])
  }
  const contacts: V2ChatContact[] = []
  for (const [key, group] of byEndpoint) {
    const slug = inferenceEndpointSlug(newestSession(group))
    // The endpoint's own thread is the one with no harness session on it.
    const main = group.find((session) => !session.metadata?.inference?.session)
    const runs = group
      .filter((session) => session !== main)
      .map(
        (session): V2ChatContactConversation => ({
          ...toConversation(session),
          detail:
            inferenceHarnessLabel(session.metadata?.inference?.harness) ||
            "Session",
        })
      )
      .sort(newestFirst)
    const conversations = main
      ? [{ ...toConversation(main), title: slug, detail: "Endpoint" }, ...runs]
      : runs
    contacts.push({
      id: `router:${key}`,
      kind: "router",
      name: slug,
      subtitle: "",
      routerId: key,
      // Files/Images scope to one agent; for a Router that is its own thread.
      resourceAgentId: main?.id,
      status: "Connected",
      updatedAt: latestValue(conversations),
      conversations,
    })
  }
  return contacts.sort(
    (left, right) => timestamp(right.updatedAt) - timestamp(left.updatedAt)
  )
}

/**
 * Folds every external agent (claude.ai, Cursor, an MCP client — one thread
 * per source, usually) into one contact. An agent with a single thread is one
 * row named after the agent; an agent with several gets its own section.
 */
function buildExternalAgentsContact(
  groups: Map<string, Session[]>
): V2ChatContact | null {
  if (groups.size === 0) return null
  const agentName = (latest: Session): string =>
    latest.metadata?.source?.trim() || latest.title || "Connected agent"
  const singles: V2ChatContactConversation[] = []
  const multi: V2ChatContactSection[] = []
  let soleAgentId: string | undefined
  for (const [key, group] of groups) {
    const latest = newestSession(group)
    if (groups.size === 1) {
      soleAgentId =
        latest.metadata?.agentId?.trim() ||
        latest.metadata?.agentUserID?.trim() ||
        undefined
    }
    if (group.length === 1) {
      singles.push({ ...toConversation(group[0]), title: agentName(latest) })
      continue
    }
    multi.push({
      key,
      label: agentName(latest),
      conversations: group
        .map((session) => toConversation(session))
        .sort(newestFirst),
    })
  }
  const sections: V2ChatContactSection[] = [
    ...(singles.length
      ? [{ key: "agents", label: "", conversations: singles.sort(newestFirst) }]
      : []),
    ...multi.sort(
      (left, right) =>
        timestamp(latestValue(right.conversations)) -
        timestamp(latestValue(left.conversations))
    ),
  ]
  const conversations = sections
    .flatMap((section) => section.conversations)
    .sort(newestFirst)
  return {
    id: "agents:external",
    kind: "agents",
    name: "External agents",
    subtitle: plural(groups.size, "agent"),
    resourceAgentId: soleAgentId,
    status: "Connected",
    updatedAt: latestValue(conversations),
    conversations,
    sections,
  }
}

/**
 * Projects a mixed session feed into the identities that own those chats.
 *
 * Threads belong to AGENTS, and every agent owns a main thread. A chat agent
 * therefore becomes its own root row holding its own threads — two layers —
 * while apps, endpoints and MCP clients stay consolidated one level down.
 *
 * `chatAgents` is what makes an agent real. Without it (older backend, query
 * still pending, query failed) `sessionAgentId()` falls back to the thread's
 * own id, which would turn EVERY chat into its own "agent" row: a hundred
 * one-thread groups instead of a chat list. So only an agent the API actually
 * returned earns a group; every other thread folds back under Main Ditto,
 * exactly as it did before agents existed.
 */
export function buildV2ChatContacts(
  sessions: readonly Session[],
  connections: readonly Connection[] = [],
  // Connector threads only: their row timestamp is bookkeeping, so the caller
  // supplies the conversation's real activity when the backend reports it.
  activityAt?: ThreadActivityLookup,
  chatAgents?: readonly ChatAgent[]
): V2ChatContact[] {
  const visibleSessions = sessions.filter(
    (session) => session.id !== "main" && !isSearchCardSession(session)
  )
  // Only genuine chat agents group threads. A connector or endpoint agent id
  // would otherwise synthesize a phantom chat folder for a conversation that
  // already belongs to its provider/endpoint contact below.
  const groupingAgents = (chatAgents ?? []).filter(
    (agent) => agent.kind === "chat" || agent.kind === MAIN_AGENT_ID
  )
  const realAgentIds = new Set(groupingAgents.map((agent) => agent.id))
  const model = buildAgentSidebarModel(
    visibleSessions.filter((session) => session.type !== "external"),
    groupingAgents.length > 0 ? [...groupingAgents] : undefined
  )
  const namedFolders = model.chatFolders.filter((folder) =>
    realAgentIds.has(folder.agentId)
  )
  // A folder whose agent the API never returned is a bare thread that
  // synthesized itself into one. Fold it back under Main Ditto.
  const mainSessions = [
    ...model.mainThreads,
    ...model.chatFolders
      .filter((folder) => !realAgentIds.has(folder.agentId))
      .flatMap(folderSessions),
  ]
  const ordinary = mainSessions
    .map((session) => toConversation(session, activityAt))
    .sort(newestFirst)
  const mainAgent = groupingAgents.find((agent) => agent.id === MAIN_AGENT_ID)
  const mainThreadId = mainAgent?.mainThreadId || MAIN_AGENT_ID
  const mainSession = sessions.find((session) => session.id === mainThreadId)
  // Keep the Stage 1 row shape, but do not lose activity from the real main
  // thread merely because it is not an ordinary child conversation.
  const now = latestValue([
    ...ordinary,
    ...(mainSession ? [toConversation(mainSession, activityAt)] : []),
  ])
  const contacts: V2ChatContact[] = [
    {
      id: "ditto:main",
      kind: "ditto",
      name: "Main Ditto",
      subtitle: "",
      resourceAgentId: MAIN_AGENT_ID,
      agentId: MAIN_AGENT_ID,
      mainThreadId,
      folderKey: `agent:${MAIN_AGENT_ID}`,
      status: "Available",
      updatedAt: now,
      threads: ordinary,
      conversations: [
        {
          id: null,
          title: "Start a new chat",
          status: "Available",
          updatedAt: now,
        },
        ...ordinary,
      ],
    },
  ]

  for (const folder of namedFolders) {
    const threads = folder.threads
      .map((session) => toConversation(session, activityAt))
      .sort(newestFirst)
    const mainThread = toConversation(folder.mainThread, activityAt)
    contacts.push({
      id: `agent:${folder.agentId}`,
      kind: "agent",
      name: folder.label,
      subtitle: "",
      resourceAgentId: folder.agentId,
      agentId: folder.agentId,
      mainThreadId:
        groupingAgents.find((agent) => agent.id === folder.agentId)
          ?.mainThreadId || folder.mainThread.id,
      folderKey: folder.key,
      pinned: !!folder.mainThread.pinned,
      status: folder.mainThread.status || "Available",
      updatedAt: latestValue([mainThread, ...threads]),
      threads,
      conversations: [mainThread, ...threads],
    })
  }

  const providerGroups = new Map<string, Session[]>()
  const agentGroups = new Map<string, Session[]>()
  const inferenceSessions: Session[] = []

  for (const session of visibleSessions) {
    if (session.type !== "external") continue
    if (isInferenceSession(session)) {
      inferenceSessions.push(session)
      continue
    }
    const provider = session.metadata?.provider?.trim()
    if (provider) {
      const key = provider.toLowerCase()
      providerGroups.set(key, [...(providerGroups.get(key) ?? []), session])
      continue
    }

    const stableAgentId =
      session.metadata?.agentId?.trim() ||
      session.metadata?.agentUserID?.trim() ||
      session.metadata?.source?.trim() ||
      session.id
    const key = stableAgentId.toLowerCase()
    agentGroups.set(key, [...(agentGroups.get(key) ?? []), session])
  }

  for (const [provider, groupedSessions] of providerGroups) {
    const conversations = groupedSessions
      .map((session) => toConversation(session, activityAt))
      .sort(newestFirst)
    const latest = groupedSessions.reduce((current, session) =>
      timestamp(session.updatedAt) > timestamp(current.updatedAt)
        ? session
        : current
    )
    const connection = connectionForSession(connections, latest)
    const resourceAgentIds = new Set(
      groupedSessions
        .map((session) => connectionForSession(connections, session)?.agentId)
        .filter((agentId): agentId is string => Boolean(agentId))
    )
    contacts.push({
      id: `app:${provider}`,
      kind: "app",
      name: providerContactName(provider, latest),
      subtitle: "",
      provider,
      logoKey: connection?.logoKey || latest.metadata?.logoKey || provider,
      resourceAgentId:
        resourceAgentIds.size === 1 ? [...resourceAgentIds][0] : undefined,
      status: connection?.status || latest.status || "Connected",
      updatedAt: latestValue(conversations),
      conversations,
    })
  }

  contacts.push(...buildRouterContacts(inferenceSessions))
  const agents = buildExternalAgentsContact(agentGroups)
  if (agents) contacts.push(agents)

  return [
    contacts[0],
    ...contacts
      .slice(1)
      .sort(
        (left, right) => timestamp(right.updatedAt) - timestamp(left.updatedAt)
      ),
  ]
}
