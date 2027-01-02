import type { MessageContext } from "@/types/messageContext"
/**
 * Pure bridge logic between chat-socket server events and solid-query cache.
 * Kept free of Solid/context imports so ChatSocketContext / SendMessage can stay
 * thin wiring layers and this logic stays unit-testable.
 *
 * The bridge has two tiers:
 * - CACHE-WRITE reducers (this wave): queue-snapshot patchers for the
 *   ["chatQueue", agentID] cache, a per-thread stream-event PLAN
 *   (suppress-local-echo / rehydrate-remote-terminal), and per-thread waiting
 *   extraction from prompt.status. All are pure; the caller owns the actual
 *   setQueryData / scroll-anchor capture-restore side effects.
 * - INVALIDATION fallback (earlier wave): chatEventInvalidations maps the events
 *   WITHOUT a dedicated reducer (finalized `message`, prompt.status, and
 *   sync.required) to the query keys to refetch. It stays the safe refresh
 *   primitive for the scroll-anchored conversation feed.
 */

import type { QueryClient, QueryKey } from "@tanstack/solid-query"
import {
  getSharedAgentForThread,
  isSharedOwnerPending,
} from "@/api/agentShares"
import type {
  MentionChain,
  PromptV2Content,
  RespondingAgent,
  TokenUsage,
} from "@/api/LLM"
import {
  type ConnectorMessage,
  ConnectorMessageSchema,
  type ConnectorTypingNotice,
  ConnectorTypingNoticeSchema,
} from "@/api/connectors"
import {
  type ChatQueueSummary,
  ChatQueueSummarySchema,
  type ChatSocketEvent,
  ChatSocketEventSchema,
  parseThreadTopic,
  threadTopic,
  userTopic,
} from "@/api/chatSocket"
import {
  parseWorkflowSuggestionEvent,
  type WorkflowSuggestionEvent,
} from "@/api/workflowSuggestions"
import { msg, type TranslateFn } from "@/i18n"
import { toUserFacingError } from "@/lib/errors/userFacingError"

/** Session id used for the default ("main") thread, matching useThreads. */
export const MAIN_SESSION_ID = "main"

// ---------------------------------------------------------------------------
// KG namespace → owner uid
// ---------------------------------------------------------------------------

/**
 * Derive the thread-topic owner uid from a kg_id. Thread topics are namespaced
 * by the kg OWNER's uid (the backend stores threads under the namespace
 * owner), which for shared graphs is not necessarily the viewer:
 * - ""                     → main graph → self
 * - "user_memories_<uid>"  → dedicated/user graph owned by <uid>
 * - "app_<appID>_<uid>"    → app graph owned by <uid> (uids never contain "_",
 *   so the LAST underscore-separated segment is the uid even when the appID
 *   itself contains underscores)
 * - anything else          → self (defensive fallback)
 */
export function kgOwnerUid(kgID: string, selfUid: string): string {
  if (!kgID) return selfUid
  if (kgID.startsWith("user_memories_")) {
    const uid = kgID.slice("user_memories_".length)
    return uid || selfUid
  }
  if (kgID.startsWith("app_")) {
    const sep = kgID.lastIndexOf("_")
    // Require a segment AFTER "app_": "app_x" has no owner suffix.
    const uid = sep > "app_".length - 1 ? kgID.slice(sep + 1) : ""
    return uid || selfUid
  }
  return selfUid
}

/**
 * The socket topic for the active thread in the active graph.
 *
 * The implicit "main" queue is always caller-owned. Only a concrete shared
 * thread is namespaced by the graph owner. Treating a company graph's blank
 * thread as owner-owned targets that owner's private main thread, which the
 * backend must reject.
 */
export function activeThreadChatTopic(
  kgID: string,
  selfUid: string,
  activeThreadId: string | null,
  threadOwnerUID = ""
): string {
  const sharedOwner =
    !kgID && activeThreadId
      ? (getSharedAgentForThread(activeThreadId)?.ownerUid ?? "")
      : ""
  const ownerUid = activeThreadId
    ? sharedOwner || threadOwnerUID || kgOwnerUid(kgID, selfUid)
    : selfUid
  return threadTopic(ownerUid, activeThreadId ?? MAIN_SESSION_ID)
}

export interface ActiveThreadTopicGraph {
  kgID: string
  threadOwnerUID?: string
  ready: boolean
}

/** Null while a non-main graph alias or shared-agent registry is still resolving. */
export function activeThreadChatTopicForGraph(
  graph: ActiveThreadTopicGraph,
  selfUid: string,
  activeThreadId: string | null
): string | null {
  if (!graph.ready) return null
  if (
    !graph.kgID &&
    !graph.threadOwnerUID &&
    isSharedOwnerPending(activeThreadId)
  ) {
    return null
  }
  return activeThreadChatTopic(
    graph.kgID,
    selfUid,
    activeThreadId,
    graph.threadOwnerUID
  )
}

// ---------------------------------------------------------------------------
// Event → invalidation intents
// ---------------------------------------------------------------------------

/** Snapshot of the local device's active chat scope at event time. */
export interface ChatBridgeScope {
  /** Authenticated (viewing) user's uid — owns the conversations query. */
  selfUid: string
  /** Active graph kg_id ("" = main graph). */
  kgID: string
  /** Active thread session id ("main" for the default thread). */
  sessionId: string
  /**
   * True while THIS device has an optimistic pending pair in the active
   * thread (streaming or awaiting finalize). Invalidation is suppressed then:
   * a refetch mid-stream would replace the cache with server data that does
   * not yet contain the optimistic pair and make it flicker out. The local
   * finalize path already invalidates when the stream ends.
   */
  hasActivePendingMessage: boolean
}

export interface QueryInvalidationQueue {
  enqueue: (queryKeys: readonly QueryKey[]) => void
  dispose: () => void
}

export interface ConnectorMessageEventUpdate {
  sessionID: string
  message: ConnectorMessage
}

interface ConnectorMessageEventPayload {
  complete: boolean
  updates: ConnectorMessageEventUpdate[]
}

/** Canonical connector rows carried by an owner-scoped realtime event. */
function parseConnectorMessageEventPayload(
  event: ChatSocketEvent,
  selfUid: string
): ConnectorMessageEventPayload {
  if (
    !selfUid ||
    event.type !== "connector.messages.updated" ||
    event.topic !== userTopic(selfUid) ||
    !event.data ||
    typeof event.data !== "object" ||
    Array.isArray(event.data)
  ) {
    return { complete: false, updates: [] }
  }
  const rawMessages = (event.data as Record<string, unknown>).messages
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    return { complete: false, updates: [] }
  }
  const updates: ConnectorMessageEventUpdate[] = []
  for (const raw of rawMessages) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue
    const record = raw as Record<string, unknown>
    if (typeof record.sessionID !== "string" || !record.sessionID.trim())
      continue
    const parsed = ConnectorMessageSchema.safeParse(record.message)
    if (!parsed.success) continue
    updates.push({ sessionID: record.sessionID.trim(), message: parsed.data })
  }
  return { complete: updates.length === rawMessages.length, updates }
}

/**
 * Typing notices carried by an owner-scoped realtime event.
 *
 * Parsed the same defensive way as message pushes: an event that is not ours,
 * or whose payload does not fit the schema, yields nothing rather than a
 * partial indicator. Typing is decoration — it must never be able to break the
 * thread it decorates.
 */
export function connectorTypingEventNotices(
  event: ChatSocketEvent,
  selfUid: string
): ConnectorTypingNotice[] {
  if (
    !selfUid ||
    event.type !== "connector.typing" ||
    event.topic !== userTopic(selfUid) ||
    !event.data ||
    typeof event.data !== "object" ||
    Array.isArray(event.data)
  ) {
    return []
  }
  const raw = (event.data as Record<string, unknown>).typing
  if (!Array.isArray(raw)) return []
  const notices: ConnectorTypingNotice[] = []
  for (const entry of raw) {
    const parsed = ConnectorTypingNoticeSchema.safeParse(entry)
    if (!parsed.success || !parsed.data.sessionId.trim()) continue
    notices.push(parsed.data)
  }
  return notices
}

export function connectorMessageEventUpdates(
  event: ChatSocketEvent,
  selfUid: string
): ConnectorMessageEventUpdate[] {
  return parseConnectorMessageEventPayload(event, selfUid).updates
}

/** An event during the initial connection read needs a trailing fetch: query
 * invalidation alone joins that first request, whose snapshot can predate it. */
export async function invalidateConnectorQuery(
  client: Pick<QueryClient, "getQueryState" | "invalidateQueries">,
  queryKey: QueryKey
): Promise<void> {
  const wasFetching =
    queryKey[0] === "connector-attention" &&
    client.getQueryState(queryKey)?.fetchStatus === "fetching"
  await client.invalidateQueries({ queryKey })
  if (wasFetching) await client.invalidateQueries({ queryKey })
}

/**
 * Deduplicate invalidation hints and serialize their refetch waves. TanStack
 * cancels an active refetch when invalidateQueries is called again by default;
 * without this queue, a busy connector can keep restarting the same REST read
 * before any response lands. Events received during a wave become one trailing
 * wave, so the final committed projection is still fetched.
 */
export function createQueryInvalidationQueue(
  invalidate: (queryKey: QueryKey) => Promise<unknown>
): QueryInvalidationQueue {
  const pending = new Map<string, QueryKey>()
  let disposed = false
  let scheduled = false
  let running = false

  const flush = async (): Promise<void> => {
    scheduled = false
    if (disposed || running) return
    running = true
    try {
      while (!disposed && pending.size > 0) {
        const queryKeys = [...pending.values()]
        pending.clear()
        await Promise.allSettled(
          queryKeys.map((queryKey) => invalidate(queryKey))
        )
      }
    } finally {
      running = false
    }
  }

  return {
    enqueue: (queryKeys) => {
      if (disposed) return
      for (const queryKey of queryKeys) {
        pending.set(JSON.stringify(queryKey), queryKey)
      }
      if (running || scheduled) return
      scheduled = true
      queueMicrotask(() => void flush())
    },
    dispose: () => {
      disposed = true
      pending.clear()
    },
  }
}

/**
 * A queue entry, not a query key: refresh the sessions lanes and each agent
 * directory's first page, without re-reading the directory's later pages.
 * ChatSocketContext runs it as `refreshSessionsKeepingDirectoryPages`.
 */
export const SESSIONS_HEAD_REFRESH: QueryKey = ["sessions-head-refresh"]

/**
 * Map connector projection events onto REST recovery queries. A normal message
 * event carries canonical rows and needs no invalidation; old-server events,
 * explicit payload fallbacks, subscription races, and replay gaps rehydrate
 * through the paginated endpoint.
 */
export function connectorEventInvalidations(
  event: ChatSocketEvent,
  selfUid: string
): QueryKey[] {
  if (!selfUid) return []
  const ownTopic = userTopic(selfUid)
  if (event.type === "connector.connection.updated") {
    return event.topic === ownTopic
      ? [
          ["connector-attention", selfUid],
          ["notifications", "inbox", selfUid],
        ]
      : []
  }
  const isConnectorMessageUpdate = event.type === "connector.messages.updated"
  const isConnectorThreadUpdate = event.type === "connector.threads.updated"
  // The initial connection has no replay cursor, so non-stream events that
  // land between the first REST response and broker subscription cannot be
  // replayed. The server registers the subscription before acknowledging it;
  // one broad rehydrate on that acknowledgement closes the gap.
  const isConnectorSubscriptionReady =
    event.type === "subscribed" && event.topic === ownTopic
  const isConnectorResync =
    event.type === "sync.required" && (!event.topic || event.topic === ownTopic)
  if (
    !isConnectorMessageUpdate &&
    !isConnectorThreadUpdate &&
    !isConnectorSubscriptionReady &&
    !isConnectorResync
  ) {
    return []
  }
  if (
    (isConnectorMessageUpdate || isConnectorThreadUpdate) &&
    event.topic !== ownTopic
  ) {
    return []
  }

  const sessions = new Set<string>()
  if (
    event.data &&
    typeof event.data === "object" &&
    !Array.isArray(event.data)
  ) {
    const raw = (event.data as Record<string, unknown>).sessionIDs
    if (Array.isArray(raw)) {
      for (const value of raw) {
        if (typeof value !== "string") continue
        const sessionID = value.trim()
        if (sessionID) sessions.add(sessionID)
      }
    }
  }

  const shouldRefreshMessages =
    (isConnectorMessageUpdate &&
      (!parseConnectorMessageEventPayload(event, selfUid).complete ||
        (event.data as Record<string, unknown> | undefined)?.requiresRefresh ===
          true)) ||
    isConnectorResync ||
    isConnectorSubscriptionReady
  const messageKeys: QueryKey[] = !shouldRefreshMessages
    ? []
    : sessions.size > 0 && !isConnectorResync && !isConnectorSubscriptionReady
      ? [...sessions].map((sessionID) => [
          "connector-messages",
          selfUid,
          sessionID,
        ])
      : [["connector-messages", selfUid]]
  // A replay gap can hide anything, removals included, so it re-reads every
  // sessions page. A new thread shell or the subscribe ack can only add or
  // reorder at the top of the agent directory, so that refreshes its first
  // page; re-reading every page there cost a heavy account five requests on
  // each app open.
  const sessionKeys: QueryKey[] = isConnectorResync
    ? [["sessions"]]
    : isConnectorThreadUpdate || isConnectorSubscriptionReady
      ? [SESSIONS_HEAD_REFRESH]
      : []
  return [
    ...messageKeys,
    ...sessionKeys,
    ...(isConnectorResync || isConnectorSubscriptionReady
      ? [["connector-attention", selfUid]]
      : []),
    ["connector-thread-read-states", selfUid],
  ]
}

const TERMINAL_MESSAGE_STATUSES: ReadonlySet<string> = new Set([
  "completed",
  "failed",
  "canceled",
])

/** A queue row's lifecycle frame saying its turn is over, however it ended. */
export function isTerminalQueueMessage(event: ChatSocketEvent): boolean {
  return event.type === "message" && TERMINAL_MESSAGE_STATUSES.has(event.status)
}

/**
 * Extract isStreaming from a prompt.status event. The flag rides in the
 * event's data payload (metadata checked as a fallback); null = not present.
 */
export function promptStatusIsStreaming(
  event: ChatSocketEvent
): boolean | null {
  for (const container of [event.data, event.metadata]) {
    if (!container || typeof container !== "object" || Array.isArray(container))
      continue
    const value = (container as Record<string, unknown>).isStreaming
    if (typeof value === "boolean") return value
  }
  return null
}

/**
 * Author/session attribution riding on a prompt.status frame's payload
 * (data checked first, metadata as a fallback). Missing fields come back as
 * "" — callers treat absent attribution as a user-wide status (parity with
 * the legacy /prompt/status poll, which had no attribution at all).
 */
export function promptStatusAttribution(event: ChatSocketEvent): {
  authorUID: string
  sessionID: string
} {
  let authorUID = ""
  let sessionID = ""
  for (const container of [event.data, event.metadata]) {
    if (!container || typeof container !== "object" || Array.isArray(container))
      continue
    const record = container as Record<string, unknown>
    if (!authorUID && typeof record.authorUID === "string")
      authorUID = record.authorUID
    if (!sessionID && typeof record.sessionID === "string")
      sessionID = record.sessionID
  }
  return { authorUID, sessionID }
}

/** The local composer's identity + active-thread scope at event time. */
export interface ComposerScope {
  /** Authenticated (viewing) user's uid. */
  selfUid: string
  /** Active thread session id ("main" for the default thread). */
  sessionId: string
  /**
   * Active graph kg_id ("" = the user's main memory). When set, a frame from
   * another graph never touches this composer: thread ids such as "main"
   * repeat in every graph (ditto-app#2243).
   */
  kgID?: string
}

/**
 * Whether a prompt.status event should LOCK (true), UNLOCK (false), or not
 * touch (null) the local composer's cross-device busy state.
 *
 * Scoping rule: only SAME-SESSION SELF-AUTHORED streams block the local
 * composer. In a shared graph another member's stream must never lock this
 * user's composer, and the user's own stream in a DIFFERENT thread doesn't
 * block this thread's composer either. A missing attribution field widens
 * the match (a user-topic status without sessionID behaves like the old
 * user-wide poll) — the backend protocol always attaches authorUID +
 * sessionID, so this is legacy-frame tolerance, not a real path.
 */
export function promptStatusComposerIntent(
  event: ChatSocketEvent,
  scope: ComposerScope
): boolean | null {
  if (event.type !== "prompt.status") return null
  if (!scope.selfUid) return null
  const isStreaming = promptStatusIsStreaming(event)
  if (isStreaming === null) return null
  const { authorUID, sessionID } = promptStatusAttribution(event)
  if (authorUID && authorUID !== scope.selfUid) return null
  if (sessionID && sessionID !== scope.sessionId) return null
  if (scope.kgID !== undefined && eventGraphID(event) !== scope.kgID)
    return null
  return isStreaming
}

/**
 * True when the event signals a FINALIZED pair/message — the moments the REST
 * conversation feed has new durable rows worth refetching. Deliberately
 * excludes in-flight signals (stream.start/chat.content/reasoning.*, queued/running
 * message states): invalidating mid-stream would refetch a feed that doesn't
 * contain the finished pair yet.
 */
export function isPairFinalizedEvent(event: ChatSocketEvent): boolean {
  switch (event.type) {
    case "message":
      return TERMINAL_MESSAGE_STATUSES.has(event.status)
    case "stream.done":
    case "stream.error":
      return true
    case "prompt.status":
      return promptStatusIsStreaming(event) === false
    default:
      return false
  }
}

/**
 * True when the event's topic concerns the local device's active chat scope:
 * the user's own topic, the active thread's topic, or (for sync.required
 * only) a topic-less broadcast. Events for OTHER threads are ignored this
 * wave — we only subscribe to the active thread, and invalidating the active
 * feed off a foreign thread's event would be wrong.
 */
export function eventTargetsScope(
  event: ChatSocketEvent,
  scope: ChatBridgeScope
): boolean {
  if (!event.topic) return event.type === "sync.required"
  if (event.topic === userTopic(scope.selfUid)) return true
  return (
    event.topic ===
    activeThreadChatTopic(scope.kgID, scope.selfUid, scope.sessionId)
  )
}

/** The (graph, thread) a finalized pair/message frame belongs to. */
export interface FinalizedEventScope {
  /** kg_id of the thread's graph ("" = main graph, matching the feed key). */
  graphID: string
  /** Resolved session id ("main" for the default thread). */
  sessionId: string
}

/**
 * Resolve WHICH thread a finalized frame is about, so the bridge can refresh
 * that thread's cache and leave every other thread alone. Queue `message`
 * frames ride the user topic and carry `agentID` (the thread id) + `graphID`
 * (the thread's kg_id); stream terminals carry a thread topic; prompt.status
 * carries sessionID/graphID in its payload. Returns the local ACTIVE scope only
 * when the frame names no thread at all (legacy frame tolerance) — that keeps
 * the old "refresh what I'm looking at" behavior as the fallback rather than
 * dropping the refresh.
 */
export function finalizedEventScope(
  event: ChatSocketEvent,
  scope: ChatBridgeScope
): FinalizedEventScope {
  const sessionId = streamSessionIDForEvent(event)
  if (!sessionId) return { graphID: scope.kgID, sessionId: scope.sessionId }
  // A frame that names the thread the user is viewing but omits the graph
  // (legacy prompt.status on the thread topic) is about the active feed.
  const graphID =
    eventGraphID(event) || (sessionId === scope.sessionId ? scope.kgID : "")
  return { graphID, sessionId }
}

export function eventGraphID(event: ChatSocketEvent): string {
  if (event.graphID) return event.graphID
  for (const container of [event.data, event.metadata]) {
    if (!container || typeof container !== "object" || Array.isArray(container))
      continue
    const value = (container as Record<string, unknown>).graphID
    if (typeof value === "string" && value) return value
  }
  return ""
}

/**
 * Map a server event to the query keys to invalidate (possibly none).
 * Triggers: finalized pair/message events, sync.required (missed events →
 * rehydrate via REST), and durable connector thread updates. Connector updates
 * refresh only their graph's session list, so a background WhatsApp sync can
 * replace phone-number titles with newly resolved contact names without
 * disturbing the active conversation feed.
 *
 * Finalized frames are THREAD-SCOPED: a turn completing in a background thread
 * (a queued agent, another device, a connector) marks THAT thread's feed stale
 * and never refetches the feed the user is reading. Before this, every
 * user-topic terminal refetched the active feed + the whole sessions list, which
 * is what made the app feel slow once the socket started delivering every
 * completion in real time. The sessions-list key is still returned so the caller
 * can reorder the list; the caller prefers a cache write-through and falls back
 * to this refetch only when the thread is not in the cached list yet.
 */
export function chatEventInvalidations(
  event: ChatSocketEvent,
  scope: ChatBridgeScope
): QueryKey[] {
  if (!scope.selfUid) return []

  if (event.type === "connector.threads.updated") {
    if (event.topic !== userTopic(scope.selfUid)) return []
    // graphID follows the chat_threads convention: "" (omitted on the wire) is
    // the owner's MAIN graph, which is also where connector threads live today.
    // Do NOT fall back to the active graph — a user viewing an app graph would
    // refetch that graph's list while the stale main-graph rows stayed cached.
    const provider =
      typeof (event.data as { provider?: unknown } | undefined)?.provider ===
      "string"
        ? (event.data as { provider: string }).provider.toLowerCase()
        : ""
    return provider === "discord"
      ? [["sessions", event.graphID], ["connector-connections"]]
      : [["sessions", event.graphID]]
  }

  if (!eventTargetsScope(event, scope)) return []

  if (event.type === "sync.required") {
    // Preserve a truly live local/remote turn: a mid-stream refetch can expose
    // the just-persisted pair under its durable id while the synthetic slot is
    // still present. Durably completed recovery slots report `false` here, so
    // sync.required remains able to repair the stranded-turn case.
    return [
      // Active conversation feed — must match conversationKeys.list exactly.
      // Suppress only this key while its synthetic pair is genuinely live.
      ...(scope.hasActivePendingMessage
        ? []
        : [["conversations", scope.selfUid, scope.kgID, scope.sessionId]]),
      // Sessions list for the active graph (prefix-matches ["sessions", kgID,
      // uid] — useDittoQuery appends the uid segment). This cache is independent
      // of the optimistic feed row and remains safe to repair mid-stream.
      ["sessions", scope.kgID],
    ]
  }

  if (!isPairFinalizedEvent(event)) return []
  const target = finalizedEventScope(event, scope)
  const targetsActiveFeed =
    target.graphID === scope.kgID && target.sessionId === scope.sessionId
  // Mid-stream on THIS device, a refetch of the active feed would drop the
  // optimistic pair; the local finalize path refreshes it when the stream ends.
  // A background thread's completion is unaffected by that and still lands.
  if (targetsActiveFeed && scope.hasActivePendingMessage) return []
  return [
    ["conversations", scope.selfUid, target.graphID, target.sessionId],
    ["sessions", target.graphID],
  ]
}

// ---------------------------------------------------------------------------
// prompt.status → per-thread waiting
// ---------------------------------------------------------------------------

/**
 * Map a stream status/terminal frame to a per-thread ("agent") waiting update
 * for ComposeContext.setThreadWaiting, or null when the frame carries no
 * waiting-state information.
 *
 * Unlike promptStatusComposerIntent (which gates the LOCAL composer and so
 * filters to same-session self-authored streams), this drives the background
 * per-thread indicators: it reflects ANY author's stream on the frame's OWN
 * session, so another member's stream in a shared graph — or the user's own
 * stream in a background thread — still lights up that thread's "Streaming" pill.
 * The session id comes from the frame's attribution, falling back to the thread
 * topic's threadID, then the default "main" thread. Terminal stream frames also
 * clear the flag; otherwise a missed prompt.status false leaves every composer
 * permanently routing through Queue.
 */
export function promptStatusThreadWaiting(event: ChatSocketEvent): {
  sessionId: string
  /** The thread's graph kg_id ("" = main memory), from the frame. */
  graphID: string
  waiting: boolean
  agentId?: string
} | null {
  // The backend names the thread's chat agent on every frame ("main" for
  // Main Ditto), so a busy thread outside the loaded page still finds its
  // agent in the sidebar.
  const agentId = event.chatAgentID || undefined
  // Thread ids repeat across graphs ("main" exists in every Ditto), so the
  // flag is keyed by the frame's graph too. The backend omits graphID for the
  // main graph, which is "" here as in the feed keys.
  // A graph-less frame is the main graph's: the backend omits graphID only
  // for main. Inferring the open graph from a matching session id would
  // re-label main's "main" frames as another Ditto's, and the streaming store
  // (planStreamEvent) keys these frames the same way.
  const graphID = eventGraphID(event)
  if (event.type === "stream.start") {
    const sessionId = streamSessionIDForEvent(event)
    return sessionId ? { sessionId, graphID, waiting: true, agentId } : null
  }
  if (event.type === "stream.done" || event.type === "stream.error") {
    const sessionId = streamSessionIDForEvent(event)
    return sessionId ? { sessionId, graphID, waiting: false, agentId } : null
  }
  if (event.type !== "prompt.status") return null
  const isStreaming = promptStatusIsStreaming(event)
  if (isStreaming === null) return null
  const { sessionID } = promptStatusAttribution(event)
  const parsed = event.topic ? parseThreadTopic(event.topic) : null
  const sessionId = sessionID || parsed?.threadID || MAIN_SESSION_ID
  return { sessionId, graphID, waiting: isStreaming, agentId }
}

// ---------------------------------------------------------------------------
// Stream events → per-thread streaming-store plan
// ---------------------------------------------------------------------------

const STREAM_EVENT_TYPES: ReadonlySet<string> = new Set([
  "stream.start",
  "chat.content",
  "chat.emote",
  "chat.progress",
  "chat.usage",
  "chat.user_message",
  "seed.memories",
  "reasoning.content",
  "reasoning.complete",
  "tool.call.progress",
  "tool.call.completed",
  "tool.result",
  "image.partial",
  "image.completed",
  "artifact.present",
  "prompt.moderation",
  "model.routing",
  "pair.created",
  "stream.done",
  "stream.error",
])

/**
 * What the caller should do with a turn-stream frame for a given thread topic:
 * - `none`     — not a stream frame (or not a thread topic): fall through to the
 *   invalidation bridge.
 * - `suppress` — this frame is an echo of THIS device's own in-flight LOCAL
 *   optimistic turn (matched PER-TURN by clientMessageID, not per-session).
 *   Dropping it keeps the local optimistic/SSE/finalize path the sole writer for
 *   that turn (a double-write would clobber the in-flight pair). Crucially this
 *   is scoped to the one turn: a DIFFERENT turn's frames on the same session
 *   (e.g. a rapidly-queued follow-up that runs on the worker) carry a different
 *   clientMessageID and fall through to `stream`/`ignore` so they still render.
 * - `stream`   — an in-flight frame for a REMOTE stream. The conversation store
 *   is keyed by graph + session, so background turns can accumulate off-screen
 *   and render immediately if the user switches to that thread mid-stream.
 * - `ignore`   — reserved for a stream outside the client's current graph scope.
 * - `rehydrate`— a terminal (done/error) frame for a REMOTE stream: refetch that
 *   session's feed to pull the durable pair the backend saved. Finalizes both
 *   the live-rendered active thread (the caller also clears its live slot) and
 *   the sanctioned background-completion path (a feed the user isn't viewing).
 */
export interface StreamEventIdentity {
  messageContext?: MessageContext
  messageOrigin?:
    | "mcp"
    | "approval_outcome"
    | "workflow_authoring"
    | "system_notification"
    | "background_task"
  streamID?: string
  turnID?: string
  sourceContext?: string
  respondingAgent?: RespondingAgent
  mentionChain?: MentionChain
}

type StreamIdentityPlan = { identity?: StreamEventIdentity }

export type StreamEventPlan =
  | { kind: "none" }
  | { kind: "suppress" }
  | { kind: "ignore" }
  | ({
      kind: "stream"
      graphId: string
      sessionId: string
      phase: "start" | "content" | "reasoning-content" | "reasoning-complete"
      content: string
      /**
       * stream.start only: the turn's full user side when the producer sent
       * one (text plus stored attachments — an inference endpoint turn with
       * images). Renders as the user bubble instead of the text-only content.
       */
      input?: PromptV2Content[]
    } & StreamIdentityPlan)
  | ({
      kind: "stream"
      graphId: string
      sessionId: string
      phase: "seed-memories"
      data: unknown
    } & StreamIdentityPlan)
  | ({
      kind: "stream"
      graphId: string
      sessionId: string
      phase:
        | "tool-call-progress"
        | "tool-call-completed"
        | "tool-result"
        | "image-partial"
        | "image-completed"
        | "artifact-present"
        | "prompt-moderation"
        | "model-routing"
        | "chat-emote"
        | "chat-progress"
        | "user-message"
      data: unknown
    } & StreamIdentityPlan)
  | ({
      kind: "stream"
      graphId: string
      sessionId: string
      phase: "usage"
      usage: TokenUsage
    } & StreamIdentityPlan)
  | ({
      kind: "stream"
      graphId: string
      sessionId: string
      phase: "pair-created"
      pairId: string
    } & StreamIdentityPlan)
  | ({
      kind: "rehydrate"
      graphId: string
      sessionId: string
      pairId?: string
      errorMessage?: string
    } & StreamIdentityPlan)

export interface StreamPlanScope {
  /**
   * Whether this frame is the echo of THIS device's own in-flight LOCAL
   * optimistic turn on the given session — matched PER-TURN by the frame's
   * clientMessageID, NOT merely "the session has any local pair". This is the
   * suppression signal. Keying it per-turn (rather than per-session) is what
   * lets two near-simultaneous sends on ONE session coexist: the second turn
   * takes the local slot while the first turn's frames (a different
   * clientMessageID) still render live instead of being dropped.
   *
   * It must EXCLUDE remote WS-stream slots: a remote stream is driven by these
   * very frames, so treating it as an echo would drop every chat.content
   * after the first (startRemoteStream sets a `remote-*` pendingMessageId).
   */
  isLocalEcho: (
    sessionId: string,
    clientMessageID: string,
    graphID: string
  ) => boolean
  /** Resolved session id of the thread the user is currently viewing. */
  activeSessionId: string
  /**
   * Whether THIS device asked to stop the given turn. A stopped queue turn
   * ends in the same generic `stream.error` as a failed one, so only the
   * requester can tell the two apart.
   */
  wasStopRequested?: (turnID: string | undefined) => boolean
  /** Puts a failure's reason in the reader's language. English when absent. */
  t?: TranslateFn
}

function sessionIDFromPayload(event: ChatSocketEvent): string {
  for (const container of [event.data, event.metadata]) {
    if (!container || typeof container !== "object" || Array.isArray(container))
      continue
    const value = (container as Record<string, unknown>).sessionID
    if (typeof value === "string" && value) return value
  }
  return ""
}

export function streamSessionIDForEvent(event: ChatSocketEvent): string {
  const parsed = event.topic ? parseThreadTopic(event.topic) : null
  if (parsed) return parsed.threadID || MAIN_SESSION_ID
  return event.threadID || sessionIDFromPayload(event) || event.agentID || ""
}

function eventPayloadText(
  event: ChatSocketEvent,
  keys: readonly string[] = ["data", "content", "text"]
): string {
  if (event.content) return event.content
  if (typeof event.data === "string") return event.data
  if (
    !event.data ||
    typeof event.data !== "object" ||
    Array.isArray(event.data)
  )
    return ""
  const record = event.data as Record<string, unknown>
  for (const key of keys) {
    const value = record[key]
    if (typeof value === "string") return value
  }
  return ""
}

function tokenUsageFromData(data: unknown): TokenUsage | null {
  if (!data || typeof data !== "object") return null
  const usage = data as Record<string, unknown>
  if (
    typeof usage.model !== "string" ||
    typeof usage.agentTurns !== "number" ||
    typeof usage.inputTokens !== "number" ||
    typeof usage.outputTokens !== "number" ||
    typeof usage.costCredits !== "number" ||
    typeof usage.billed !== "boolean" ||
    typeof usage.costAvailable !== "boolean"
  ) {
    return null
  }
  return usage as unknown as TokenUsage
}

function streamIdentityPlan(event: ChatSocketEvent): StreamIdentityPlan {
  const streamID = event.streamID || undefined
  const turnID = event.turnID || event.messageID || undefined
  const data = event.data as Record<string, unknown> | undefined
  const sourceContext =
    event.type === "stream.start" && typeof data?.sourceContext === "string"
      ? data.sourceContext
      : undefined
  return streamID ||
    turnID ||
    sourceContext ||
    event.messageOrigin ||
    event.messageContext ||
    event.respondingAgent ||
    event.mentionChain
    ? {
        identity: {
          streamID,
          turnID,
          ...(event.messageContext
            ? { messageContext: event.messageContext }
            : {}),
          ...(event.messageOrigin
            ? { messageOrigin: event.messageOrigin }
            : {}),
          ...(event.respondingAgent
            ? { respondingAgent: event.respondingAgent }
            : {}),
          ...(event.mentionChain ? { mentionChain: event.mentionChain } : {}),
          ...(sourceContext ? { sourceContext } : {}),
        },
      }
    : {}
}

function pairIDForEvent(event: ChatSocketEvent): string {
  if (event.type === "pair.created" && event.id) return event.id
  if (
    !event.data ||
    typeof event.data !== "object" ||
    Array.isArray(event.data)
  )
    return ""
  const record = event.data as Record<string, unknown>
  for (const key of ["pairID", "pairId", "id"]) {
    const value = record[key]
    if (typeof value === "string" && value) return value
  }
  return ""
}

export const STOPPED_REPLY_MESSAGE = "_You stopped this response._"

/**
 * Append the stopped marker to a saved turn the user stopped. The live row
 * gets it from the stream terminal; a refetched or reloaded pair only has the
 * persisted `tokenUsage.stopped` flag, so the marker is rebuilt from that.
 */
export function withStoppedNotice<T extends { type: string; content: string }>(
  parts: T[],
  stopped: boolean | undefined
): T[] {
  if (!stopped) return parts
  if (parts.some((part) => part.content === STOPPED_REPLY_MESSAGE)) return parts
  return [...parts, { type: "text", content: STOPPED_REPLY_MESSAGE } as T]
}

const CANCELED_STATUSES = new Set(["canceled", "cancelled", "stopped"])

function streamDoneFlag(
  event: Partial<ChatSocketEvent>,
  flag: "canceled" | "requeued"
): boolean {
  if (event.type !== "stream.done") return false
  if (
    !event.data ||
    typeof event.data !== "object" ||
    Array.isArray(event.data)
  ) {
    return false
  }
  return (event.data as Record<string, unknown>)[flag] === true
}

/**
 * A terminal frame for a turn that ended because someone stopped it rather
 * than because the provider or connection failed. A backend that saves the
 * partial answer ends a stopped turn with `stream.done`; under
 * `chat_failure_classification_v2` a stop before pair creation closes with
 * neutral `stream.done` carrying `data: { canceled: true }`. An older backend
 * ends it with a generic `stream.error`. The per-turn SSE fallback reports a
 * canceled queue row by status; a running turn stopped from this device only
 * shows up in `wasStopRequested`.
 */
export function isStoppedStreamTerminal(
  event: ChatSocketEvent,
  wasStopRequested?: (turnID: string | undefined) => boolean
): boolean {
  if (event.type !== "stream.error" && event.type !== "stream.done")
    return false
  if (streamDoneFlag(event, "canceled")) return true
  if (CANCELED_STATUSES.has(event.status.toLowerCase())) return true
  return !!wasStopRequested?.(event.turnID || event.messageID || undefined)
}

/**
 * Failures whose cause and fix the failed-message card and its notice already
 * explain (`toUserFacingError`). The reply says the same thing: without this
 * they read as a generic failure that blames the model or the provider
 * (DITTO-2829).
 */
const SHARED_COPY_FAILURE_CODES = new Set([
  "wallet_funds_reserved",
  "response_not_saved",
  "invalid_prompt",
  "provider_content_filtered",
  "model_privacy_unavailable",
  "model_region_unavailable",
  "fallback_attachment_unsupported",
  "tee_inference_unavailable",
  "space_archived",
  "workspace_access_revoked",
  "space_limit_reached",
  "resource_limit_reached",
  "saved_workflow_limit_reached",
  "active_workflow_limit_reached",
  "workflow_capacity_unavailable",
])

export function streamErrorDisplayMessage(
  event: ChatSocketEvent,
  t: TranslateFn = (key) => key
): string {
  if (event.code && SHARED_COPY_FAILURE_CODES.has(event.code)) {
    const failure = { code: event.code }
    const { title, message } = toUserFacingError(failure, t)
    // Read from the English, which is the same in every language.
    const saysSaved = /message is saved/i.test(
      toUserFacingError(failure).message
    )
    return [
      `**${title}.**`,
      message,
      ...(saysSaved ? [] : [t(msg("Your message is saved."))]),
    ].join(" ")
  }
  switch (event.code) {
    case "turn_interrupted":
      return "**Ditto was interrupted before finishing.** Your message is saved. Try again to finish the response."
    case "moderation_unavailable":
      return "**Safety checks are temporarily unavailable.** Your message is saved. Try again in a moment."
    case "turn_setup_failed":
      return "**Ditto couldn't start this response.** Your message is saved. Try again in a moment."
    case "provider_stream_incomplete":
      return "**The response was cut off before it finished.** Your message is saved. Try again to get a complete reply."
    case "worker_timeout":
      return "**Ditto stopped before finishing this response.** Your message is saved. Try again to get a reply."
    case "resource_access_denied":
      return "**An organization license is required.** Ask an organization owner or admin to assign you a license, then try again."
    case "resource_subscription_required":
      return "**Organization funding requires an active Pro plan.** Ask the organization owner to activate a Pro plan in Settings → Usage."
    case "resource_subscription_expired":
      return "**Your subscription has expired.** Renew it in Settings → Usage to continue."
    case "resource_payment_hold":
      return "**Your billing needs attention.** Resolve the payment hold in Settings → Usage to continue."
    case "course_coach_limit_reached":
      return "**You've reached this course's monthly coach limit.** Ask your instructor for more."
    case "course_coach_credits_required":
      return "**This course's coach uses your Ditto credits.** Add credits in Settings → Usage to keep using the coach."
    case "course_coach_billing_refused":
      return "**This course's coach billing changed.** Send your message again."
    case "resource_spend_limit_reached":
      return "**Monthly spending limit reached.** Only the owner who funds the organization can raise it, in the Admin console on the web."
    case "wallet_funds_exhausted":
    case "payment_required":
    case "resource_funds_exhausted":
      return "**Ditto couldn't get a reply because this account is out of usage.** Your message was sent and is still in this chat. Open Settings → Usage to review your options."
    case "provider_insufficient_credits":
      return "**Your selected AI provider is out of credits.** Your message is saved. Add credits with the provider, choose another model, or remove your API key in Settings → Models."
    case "provider_key_limit_reached":
      return "**Your API key reached its spending limit.** Your message is saved. Raise the limit with the provider, choose another model, or remove your API key in Settings → Models."
    case "provider_unavailable":
    case "inference_provider_unavailable":
      return "**The AI provider is temporarily unavailable.** Your message is saved. Try again in a moment."
    case "provider_timeout":
      return "**The AI provider took too long to respond.** Your message is saved. Try again in a moment."
    default:
      break
  }
  const fromData =
    event.data && typeof event.data === "object" && !Array.isArray(event.data)
      ? (event.data as Record<string, unknown>).message
      : undefined
  const rawError = event.error || (typeof fromData === "string" ? fromData : "")
  const normalizedError = rawError.toLowerCase()
  // Provider detection on a backend error string, not a URL security check.
  // Match the bare `generativelanguage` token rather than the full hostname:
  // it identifies the same errors, and a hostname substring test trips
  // CodeQL's js/incomplete-url-substring-sanitization rule.
  if (
    event.code === "provider_authentication_failed" ||
    /\b401\b|invalid[_ ]api[_ ]key|invalid_api_key|unauthorized/.test(
      normalizedError
    )
  ) {
    const provider = normalizedError.includes("openrouter")
      ? "OpenRouter"
      : /\bgm\b|saygm/.test(normalizedError)
        ? "GM"
        : normalizedError.includes("chutes")
          ? "Chutes"
          : normalizedError.includes("google ai") ||
              normalizedError.includes("google-ai") ||
              normalizedError.includes("generativelanguage") ||
              normalizedError.includes("gemini")
            ? "Google AI"
            : normalizedError.includes("openai")
              ? "OpenAI"
              : normalizedError.includes("claude") ||
                  normalizedError.includes("anthropic")
                ? "Claude"
                : normalizedError.includes("engy")
                  ? "Engy"
                  : /\binstant\b/.test(normalizedError)
                    ? "Instant"
                    : "The selected AI provider"
    return `**${provider} rejected the API key.** Your message is saved. Review the provider key in Settings → Models or choose another model before retrying.`
  }
  const isGoogleAIError =
    normalizedError.includes("generativelanguage") ||
    normalizedError.includes("google-ai") ||
    normalizedError.includes("gemini")
  const isProviderLimitError =
    event.code === "provider_rate_limited" ||
    /\b429\b/.test(normalizedError) ||
    normalizedError.includes("too many requests") ||
    normalizedError.includes("resource exhausted") ||
    normalizedError.includes("quota") ||
    normalizedError.includes("rate limit")

  if (isGoogleAIError && isProviderLimitError) {
    return "**Gemini couldn’t reply because this Google AI project has reached a request or usage limit.** Your message was sent and is still in this chat. Wait for the quota to reset, choose another provider, or review the Google AI Studio key and billing in Settings → Usage."
  }
  if (isProviderLimitError) {
    return "**The selected AI provider is limiting requests right now.** Your message was sent and is still in this chat. Try again later, choose another provider, or review its usage in Settings → Usage."
  }
  if (isGoogleAIError) {
    return "**Ditto couldn’t get a reply from Gemini.** Your message was sent and is still in this chat. Try another model, or review your Google AI connection in Settings → Usage."
  }
  if (
    normalizedError.includes("payment required") ||
    normalizedError.includes("out of usage") ||
    normalizedError.includes("insufficient")
  ) {
    return "**Ditto couldn’t get a reply because this account is out of usage.** Your message was sent and is still in this chat. Open Settings → Usage to review your options."
  }
  return "**Ditto couldn’t get a reply.** Your message was sent and is still in this chat. Try again, choose another model, or review the provider connection in Settings → Usage."
}

/**
 * A `workflow.suggestion` frame: the end-of-turn "save this as a workflow?"
 * offer for one saved pair. It is keyed by pair id rather than by stream, so it
 * is applied the same way whether this device or another one sent the turn
 * (and is never suppressed as a local echo). Frames reach every viewer of a
 * shared thread; one naming a different author is dropped here, and the chip
 * itself only renders on turns the viewer wrote.
 */
export function queueRowsMatch(
  a: ChatSocketEvent,
  b: ChatSocketEvent
): boolean {
  const aIDs = [a.id, a.messageID, a.clientMessageID].filter(
    (id): id is string => typeof id === "string" && id.length > 0
  )
  if (aIDs.length === 0) return false
  const bIDs = [b.id, b.messageID, b.clientMessageID].filter(
    (id): id is string => typeof id === "string" && id.length > 0
  )
  return aIDs.some((id) => bIDs.includes(id))
}

export function workflowSuggestionFromChatEvent(
  event: ChatSocketEvent,
  selfUid: string
): WorkflowSuggestionEvent | null {
  if (event.type !== "workflow.suggestion") return null
  if (event.authorUID && event.authorUID !== selfUid) return null
  return parseWorkflowSuggestionEvent(event.data)
}

export function planStreamEvent(
  event: ChatSocketEvent,
  scope: StreamPlanScope
): StreamEventPlan {
  if (!STREAM_EVENT_TYPES.has(event.type)) return { kind: "none" }
  const sessionId = streamSessionIDForEvent(event)
  const graphId = event.graphID
  const identity = streamIdentityPlan(event)
  if (!sessionId) return { kind: "none" }
  if (scope.isLocalEcho(sessionId, event.clientMessageID, graphId))
    return { kind: "suppress" }
  if (event.type === "stream.done" || event.type === "stream.error") {
    const pairId = pairIDForEvent(event)
    return {
      kind: "rehydrate",
      graphId,
      sessionId,
      ...(pairId ? { pairId } : {}),
      ...(isStoppedStreamTerminal(event, scope.wasStopRequested)
        ? { errorMessage: STOPPED_REPLY_MESSAGE }
        : event.type === "stream.error"
          ? { errorMessage: streamErrorDisplayMessage(event, scope.t) }
          : {}),
      ...identity,
    }
  }
  if (event.type === "pair.created") {
    const pairId = pairIDForEvent(event)
    return pairId
      ? {
          kind: "stream",
          graphId,
          sessionId,
          phase: "pair-created",
          pairId,
          ...identity,
        }
      : { kind: "ignore" }
  }
  // Keep every session's in-flight slot current. Only the active session is
  // rendered, but retaining background frames avoids an empty typing bubble if
  // the user switches threads after stream.start already arrived.
  if (event.type === "chat.usage") {
    const usage = tokenUsageFromData(event.data)
    return usage
      ? {
          kind: "stream",
          graphId,
          sessionId,
          phase: "usage",
          usage,
          ...identity,
        }
      : { kind: "ignore" }
  }
  const dataPhase =
    event.type === "seed.memories"
      ? "seed-memories"
      : event.type === "tool.call.progress"
        ? "tool-call-progress"
        : event.type === "tool.call.completed"
          ? "tool-call-completed"
          : event.type === "tool.result"
            ? "tool-result"
            : event.type === "image.partial"
              ? "image-partial"
              : event.type === "image.completed"
                ? "image-completed"
                : event.type === "artifact.present"
                  ? "artifact-present"
                  : event.type === "prompt.moderation"
                    ? "prompt-moderation"
                    : event.type === "model.routing"
                      ? "model-routing"
                      : event.type === "chat.emote"
                        ? "chat-emote"
                        : event.type === "chat.progress"
                          ? "chat-progress"
                          : event.type === "chat.user_message"
                            ? "user-message"
                            : null
  if (dataPhase) {
    return {
      kind: "stream",
      graphId,
      sessionId,
      phase: dataPhase,
      data: event.data,
      ...identity,
    }
  }
  const phase =
    event.type === "stream.start"
      ? "start"
      : event.type === "chat.content"
        ? "content"
        : event.type === "reasoning.content"
          ? "reasoning-content"
          : "reasoning-complete"
  const input =
    event.type === "stream.start" ? streamStartInput(event.data) : undefined
  return {
    kind: "stream",
    graphId,
    sessionId,
    phase,
    content:
      event.type === "stream.start"
        ? eventPayloadText(event, ["content", "input", "message", "prompt"])
        : eventPayloadText(event),
    ...(input ? { input } : {}),
    ...identity,
  }
}

/**
 * The user-side content parts a stream.start frame may carry in
 * `data.input` (text, image, file parts — the backend's memory Content
 * shape). Only well-formed parts with a string type and content survive;
 * absent or empty input yields undefined so the text fallback applies.
 */
function streamStartInput(data: unknown): PromptV2Content[] | undefined {
  if (!data || typeof data !== "object" || Array.isArray(data)) return undefined
  const raw = (data as Record<string, unknown>).input
  if (!Array.isArray(raw)) return undefined
  const parts: PromptV2Content[] = []
  for (const item of raw) {
    if (!item || typeof item !== "object") continue
    const part = item as Record<string, unknown>
    if (typeof part.type !== "string" || typeof part.content !== "string")
      continue
    if (!part.content) continue
    parts.push({
      type: part.type as PromptV2Content["type"],
      content: part.content,
      ...(typeof part.originalFilename === "string"
        ? { originalFilename: part.originalFilename }
        : {}),
    })
  }
  return parts.length > 0 ? parts : undefined
}

// ---------------------------------------------------------------------------
// Queue snapshots → ["chatQueue", uid, graphID, agentID] cache
// ---------------------------------------------------------------------------

/**
 * Query key for a single agent's queued/running chat messages, as one account
 * sees them. Every account's Personal Main has the same graph and agent id, so
 * without the uid one account reads another's prompts.
 */
export const chatQueueKey = (uid: string, graphID: string, agentID: string) =>
  ["chatQueue", uid, graphID, agentID] as const

/**
 * The ["chatQueue", agentID] cache: the queued/running messages for one agent
 * plus authoritative counts. Fed initially by GET /api/v5/agents/{id}/chat/
 * messages (via chatHistoryToQueueState) and then patched in place by the two
 * queue-snapshot socket frames. The queued-messages panel + sidebar read it.
 */
export interface ChatQueueState {
  agentID: string
  agentTitle: string
  items: ChatSocketEvent[]
  queuedCount: number
  runningCount: number
  lastActivityAt: string
}

/** Every identifier a queue row may be addressed by (server id, messageID, clientMessageID). */
function queueMessageIdentifiers(message: ChatSocketEvent): string[] {
  return [message.id, message.messageID, message.clientMessageID].filter(
    Boolean
  )
}

/**
 * Whether two queue rows are the SAME logical message. Matches on ANY shared
 * non-empty identifier so an optimistic clientMessageID-only row is reconciled
 * with the server row that later carries a real id/messageID (and clientMessageID).
 */
function isSameQueueMessage(a: ChatSocketEvent, b: ChatSocketEvent): boolean {
  const aIds = new Set(queueMessageIdentifiers(a))
  if (aIds.size === 0) return false
  return queueMessageIdentifiers(b).some((id) => aIds.has(id))
}

/**
 * Fold a later frame for a logical queue row over the earlier one. The later
 * frame's state wins, but an identifier it leaves blank is carried forward: a
 * `stream.start` names the turn by messageID only, and an optimistic row by
 * clientMessageID only, so dropping the other ids would let the next frame
 * that carries just those ids miss this row and render a second copy.
 */
function mergeQueueIdentity(
  previous: ChatSocketEvent,
  next: ChatSocketEvent
): ChatSocketEvent {
  if (
    (next.id || !previous.id) &&
    (next.messageID || !previous.messageID) &&
    (next.clientMessageID || !previous.clientMessageID)
  ) {
    return next
  }
  return {
    ...next,
    id: next.id || previous.id,
    messageID: next.messageID || previous.messageID,
    clientMessageID: next.clientMessageID || previous.clientMessageID,
  }
}

/**
 * The turn a queue row's message joined, or "". Such a message was sent while
 * that turn was running and is shown inside its reply, so the row is not a
 * waiting message and never gets a reply of its own. The backend clears the
 * mark when the row has to run by itself after all.
 */
export function joinedTurnIDOf(row: ChatSocketEvent): string {
  // A failed message is not part of any reply. It keeps its row, with Retry.
  if (row.status === "failed") return ""
  const turnID = (row.metadata as { joinedTurnID?: unknown } | null | undefined)
    ?.joinedTurnID
  return typeof turnID === "string" ? turnID : ""
}

function queueRowUpdatedAt(row: ChatSocketEvent): number {
  const timestamp = Date.parse(row.updatedAt)
  return Number.isFinite(timestamp) ? timestamp : Number.NaN
}

/**
 * Whether `cached` is strictly newer server state than `incoming` for the same
 * row. Both stamps come from the row's `updated_at`; a missing or unparseable
 * stamp never wins, so an optimistic row cannot outlive a real snapshot.
 */
function isNewerQueueRow(
  cached: ChatSocketEvent,
  incoming: ChatSocketEvent
): boolean {
  const cachedAt = queueRowUpdatedAt(cached)
  const incomingAt = queueRowUpdatedAt(incoming)
  return (
    Number.isFinite(cachedAt) &&
    Number.isFinite(incomingAt) &&
    cachedAt > incomingAt
  )
}

/**
 * Queue-lifecycle statuses a live `message` frame can carry. Only these rows
 * belong in the ["chatQueue"] cache; a plain assistant/user `message` with no
 * lifecycle status (or a stream row) never touches it.
 */
const QUEUE_MESSAGE_STATUSES: ReadonlySet<string> = new Set([
  "queued",
  "running",
  "completed",
  "failed",
  "canceled",
])

function queueLifecycleStatus(event: ChatSocketEvent): string {
  if (event.type === "message" && QUEUE_MESSAGE_STATUSES.has(event.status)) {
    return event.status
  }
  if (event.type === "stream.start") return "running"
  if (event.type === "stream.done") {
    if (streamDoneFlag(event, "requeued")) return "queued"
    if (streamDoneFlag(event, "canceled")) return "canceled"
    return "completed"
  }
  if (event.type === "stream.error") return "failed"
  if (event.type === "prompt.status") {
    const isStreaming = promptStatusIsStreaming(event)
    if (isStreaming === true) return "running"
    if (isStreaming === false) return "completed"
  }
  return ""
}

function activeQueueLifecycleCandidates(
  state: ChatQueueState | undefined,
  status: string
): ChatSocketEvent[] {
  const activeRows = state?.items ?? []
  if (status === "running" || TERMINAL_MESSAGE_STATUSES.has(status)) {
    return activeRows.filter(
      (row) => row.status === "queued" || row.status === "running"
    )
  }
  return []
}

function queueEventForState(
  state: ChatQueueState | undefined,
  event: ChatSocketEvent,
  status: string
): ChatSocketEvent | null {
  const queueEvent = status === event.status ? event : { ...event, status }
  if (queueMessageIdentifiers(queueEvent).length > 0) return queueEvent

  const candidates = activeQueueLifecycleCandidates(state, status)
  if (candidates.length !== 1) return null

  const row = candidates[0]
  return {
    ...queueEvent,
    id: queueEvent.id || row.id,
    messageID: queueEvent.messageID || row.messageID,
    clientMessageID: queueEvent.clientMessageID || row.clientMessageID,
    agentTitle: queueEvent.agentTitle || row.agentTitle,
    role: queueEvent.role || row.role,
    content: queueEvent.content || row.content,
    metadata: queueEvent.metadata ?? row.metadata,
    messageOrigin: queueEvent.messageOrigin ?? row.messageOrigin,
    messageContext: queueEvent.messageContext ?? row.messageContext,
    createdAt: queueEvent.createdAt || row.createdAt,
    updatedAt: queueEvent.updatedAt || row.updatedAt,
  }
}

/**
 * Collapse rows that are the SAME logical message into one, keeping each
 * message's LAST frame (a later status wins) at its FIRST-seen position
 * (stable order). Identity is any shared identifier, applied transitively: an
 * optimistic `{clientMessageID}` row, a `{messageID}` stream row and the
 * server's `{id, messageID, clientMessageID}` row are one message even though
 * no single field is common to all three. A row with no identifier at all
 * cannot be matched and is kept as it is.
 */
function dedupeQueueMessages(items: ChatSocketEvent[]): ChatSocketEvent[] {
  const slots: Array<ChatSocketEvent | null> = []
  const slotByID = new Map<string, number>()
  for (const item of items) {
    const ids = queueMessageIdentifiers(item)
    const matched = [
      ...new Set(
        ids.flatMap((id) => {
          const slot = slotByID.get(id)
          return slot === undefined ? [] : [slot]
        })
      ),
    ].sort((a, b) => a - b)
    if (matched.length === 0) {
      const slot = slots.length
      slots.push(item)
      for (const id of ids) slotByID.set(id, slot)
      continue
    }
    const target = matched[0]
    let merged = item
    for (let i = matched.length - 1; i >= 0; i--) {
      merged = mergeQueueIdentity(slots[matched[i]]!, merged)
    }
    slots[target] = merged
    for (const slot of matched.slice(1)) slots[slot] = null
    for (const [id, slot] of slotByID) {
      if (matched.includes(slot)) slotByID.set(id, target)
    }
    for (const id of queueMessageIdentifiers(merged)) slotByID.set(id, target)
  }
  return slots.filter((row): row is ChatSocketEvent => row !== null)
}

/**
 * Reconcile an authoritative snapshot with the rows already cached. The
 * snapshot decides which rows exist and their order; a cached row only
 * replaces its snapshot counterpart when its server `updatedAt` is strictly
 * newer, which is a live frame that overtook a snapshot built before it.
 * Without this, the late snapshot moves a running row back to queued and the
 * next frame moves it again.
 */
function reconcileQueueSnapshot(
  previous: readonly ChatSocketEvent[],
  snapshot: ChatSocketEvent[]
): ChatSocketEvent[] {
  if (previous.length === 0) return snapshot
  return snapshot.map((row) => {
    // The cache can still hold more than one row for this message (an
    // optimistic row and a live row cached before any frame named both), so
    // compare against the newest of them, not whichever came first.
    let newest: ChatSocketEvent | undefined
    let identity = row
    for (const candidate of previous) {
      if (!isSameQueueMessage(candidate, row)) continue
      identity = mergeQueueIdentity(candidate, identity)
      if (!newest || isNewerQueueRow(candidate, newest)) newest = candidate
      else if (!Number.isFinite(queueRowUpdatedAt(newest))) newest = candidate
    }
    if (!newest || !isNewerQueueRow(newest, row)) return identity
    return mergeQueueIdentity(identity, newest)
  })
}

export function countQueuedMessages(items: ChatSocketEvent[]): number {
  return items.reduce((n, item) => (item.status === "queued" ? n + 1 : n), 0)
}

export function countRunningMessages(items: ChatSocketEvent[]): number {
  return items.reduce((n, item) => (item.status === "running" ? n + 1 : n), 0)
}

function firstAgentTitle(items: ChatSocketEvent[]): string {
  for (const item of items) if (item.agentTitle) return item.agentTitle
  return ""
}

/**
 * Replace an agent's queued messages from a messages snapshot (authoritative),
 * recomputing counts. Also the initializer: pass `undefined` state to build a
 * fresh ChatQueueState (used by chatHistoryToQueueState for the GET response).
 */
export function applyQueueMessages(
  state: ChatQueueState | undefined,
  agentID: string,
  items: ChatSocketEvent[]
): ChatQueueState {
  const deduped = reconcileQueueSnapshot(
    state?.items ?? [],
    dedupeQueueMessages(items)
  ).filter((row) => !joinedTurnIDOf(row))
  return {
    agentID,
    agentTitle: firstAgentTitle(deduped) || state?.agentTitle || "",
    items: deduped,
    queuedCount: countQueuedMessages(deduped),
    runningCount: countRunningMessages(deduped),
    lastActivityAt: state?.lastActivityAt ?? "",
  }
}

/**
 * Patch an agent's counts/title from a summary snapshot (authoritative for
 * counts even when the message rows haven't been fetched), keeping any existing
 * message rows in place.
 */
export function applyQueueSummary(
  state: ChatQueueState | undefined,
  summary: ChatQueueSummary
): ChatQueueState {
  return {
    agentID: summary.agentID,
    agentTitle: summary.agentTitle || state?.agentTitle || "",
    items: state?.items ?? [],
    queuedCount: summary.queuedCount,
    runningCount: summary.runningCount,
    lastActivityAt: summary.lastActivityAt || state?.lastActivityAt || "",
  }
}

/** Build the initial ChatQueueState from the REST chat-messages response. */
export function chatHistoryToQueueState(
  agentID: string,
  history: { items: ChatSocketEvent[] }
): ChatQueueState {
  return applyQueueMessages(undefined, agentID, history.items)
}

/** Snapshot payloads ride in `event.data` as a bare array or `{ items: [...] }`. */
function readSnapshotItems(data: unknown): unknown[] {
  if (Array.isArray(data)) return data
  if (data && typeof data === "object") {
    const items = (data as Record<string, unknown>).items
    if (Array.isArray(items)) return items
  }
  return []
}

function agentIDForEvent(event: ChatSocketEvent): string {
  if (event.agentID) return event.agentID
  return streamSessionIDForEvent(event)
}

/**
 * A single per-agent patch to apply to the ["chatQueue", agentID] cache. The
 * caller loops these and runs setQueryData(chatQueueKey(agentID), apply).
 */
export interface QueueSnapshotPatch {
  graphID: string
  agentID: string
  apply: (state: ChatQueueState | undefined) => ChatQueueState
}

/**
 * Turn a queue-snapshot frame into the per-agent cache patches to apply, or null
 * when the frame is not a queue snapshot. A messages snapshot yields one patch
 * (the frame's agent); a summary snapshot yields one patch per agent in its list.
 */
export interface QueueCompletedPairLink {
  graphID: string
  agentID: string
  turnID: string
  pairID: string
  /** Set when the message was answered inside this other turn's reply. */
  joinedTurnID?: string
}

/**
 * Extract durable `turnID -> resultPairID` links carried by a
 * `queue.messages.snapshot` frame so active and background threads can
 * reconcile sent rows whose `pair.created`/`stream.done` frames were missed
 * (for example, Android PWA backgrounding followed by `resume.miss`).
 */
export function queueSnapshotCompletedPairs(
  event: ChatSocketEvent
): QueueCompletedPairLink[] {
  if (event.type !== "queue.messages.snapshot") return []
  const agentID = agentIDForEvent(event)
  if (!agentID) return []
  const links: QueueCompletedPairLink[] = []
  for (const raw of readSnapshotItems(event.data)) {
    const parsed = ChatSocketEventSchema.safeParse(raw)
    if (!parsed.success) continue
    const row = parsed.data
    const turnID = row.turnID || row.messageID || row.id
    const pairID = (row.metadata as { resultPairID?: unknown } | null)
      ?.resultPairID
    if (
      turnID &&
      row.status === "completed" &&
      typeof pairID === "string" &&
      pairID
    ) {
      const joinedTurnID = joinedTurnIDOf(row)
      links.push({
        ...(joinedTurnID ? { joinedTurnID } : {}),
        graphID: row.graphID || event.graphID,
        agentID: row.agentID || agentID,
        turnID,
        pairID,
      })
    }
  }
  return links
}

export function planQueueSnapshot(
  event: ChatSocketEvent
): QueueSnapshotPatch[] | null {
  if (event.type === "queue.messages.snapshot") {
    const agentID = agentIDForEvent(event)
    if (!agentID) return null
    const items = readSnapshotItems(event.data)
      .map((raw) => ChatSocketEventSchema.safeParse(raw))
      .flatMap((parsed) => (parsed.success ? [parsed.data] : []))
    return [
      {
        graphID: event.graphID,
        agentID,
        apply: (state) => applyQueueMessages(state, agentID, items),
      },
    ]
  }
  if (event.type === "queue.summary.snapshot") {
    const summaries = readSnapshotItems(event.data)
      .map((raw) => ChatQueueSummarySchema.safeParse(raw))
      .flatMap((parsed) => (parsed.success ? [parsed.data] : []))
    const patches = summaries
      .filter((summary) => summary.agentID)
      .map((summary) => ({
        graphID: summary.graphID,
        agentID: summary.agentID,
        apply: (state: ChatQueueState | undefined) =>
          applyQueueSummary(state, summary),
      }))
    return patches.length > 0 ? patches : null
  }
  return null
}

/**
 * Upsert a single LIVE `message` frame into an agent's queue state:
 * - queued/running   → upsert the row (match by any shared identifier,
 *   last-status-wins, keep first-seen position).
 * - failed           → KEEP the row so its saved prompt, failure detail, and
 *   retry action survive both live updates and reloads.
 * - completed/canceled → REMOVE the row (it left the actionable queue state).
 * - joined a running turn → REMOVE the row (that turn's reply shows it).
 * Recomputes counts. Also an initializer when `state` is undefined.
 */
export function applyQueueMessageEvent(
  state: ChatQueueState | undefined,
  agentID: string,
  message: ChatSocketEvent
): ChatQueueState {
  const prevItems = state?.items ?? []
  // Every cached row this frame names. Usually one; two when an optimistic
  // row and a server row were cached before a frame carrying both of their
  // ids arrived. They collapse into the first one's position.
  const matches = prevItems.flatMap((row, i) =>
    isSameQueueMessage(row, message) ? [i] : []
  )
  const index = matches[0] ?? -1
  const shouldRemove =
    message.status === "completed" ||
    message.status === "canceled" ||
    !!joinedTurnIDOf(message)
  // A stream.error precedes the durable queue-row transition and may carry a
  // raw provider error. Keep the last queued/running row until the sanitized
  // `message { status: failed }` frame arrives rather than exposing that raw
  // detail in the recoverable prompt card.
  const isPendingDurableFailure =
    message.status === "failed" && message.type !== "message"
  let items: ChatSocketEvent[]
  if (shouldRemove) {
    items =
      index >= 0 ? prevItems.filter((_, i) => !matches.includes(i)) : prevItems
  } else if (isPendingDurableFailure) {
    items = prevItems
  } else if (index >= 0) {
    let merged = message
    for (let i = matches.length - 1; i >= 0; i--) {
      merged = mergeQueueIdentity(prevItems[matches[i]], merged)
    }
    items = prevItems.flatMap((row, i) =>
      i === index ? [merged] : matches.includes(i) ? [] : [row]
    )
  } else {
    items = [...prevItems, message]
  }
  return {
    agentID,
    agentTitle: message.agentTitle || state?.agentTitle || "",
    items,
    queuedCount: countQueuedMessages(items),
    runningCount: countRunningMessages(items),
    lastActivityAt:
      message.updatedAt || message.createdAt || state?.lastActivityAt || "",
  }
}

/**
 * Turn a live queue-lifecycle frame into a per-agent ["chatQueue"] patch, or
 * null when the frame cannot address a queue row. `message` frames carry
 * explicit lifecycle statuses; stream start/done/error frames are treated as
 * running/completed/failed so the composer panel follows the feed immediately
 * even when a queued-message `message` echo is delayed or missing.
 */
export function planQueueMessage(
  event: ChatSocketEvent
): QueueSnapshotPatch[] | null {
  const status = queueLifecycleStatus(event)
  if (!status) return null
  if (event.type === "message" && queueMessageIdentifiers(event).length === 0) {
    return null
  }
  const agentID = agentIDForEvent(event)
  if (!agentID) return null
  return [
    {
      graphID: event.graphID,
      agentID,
      apply: (state) => {
        const queueEvent = queueEventForState(state, event, status)
        if (!queueEvent) {
          return state ?? applyQueueMessages(undefined, agentID, [])
        }
        return applyQueueMessageEvent(state, agentID, queueEvent)
      },
    },
  ]
}
