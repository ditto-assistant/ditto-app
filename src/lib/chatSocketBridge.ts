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

import type { QueryKey } from "@tanstack/solid-query"
import {
  type ChatQueueSummary,
  ChatQueueSummarySchema,
  type ChatSocketEvent,
  ChatSocketEventSchema,
  isLocallyStreaming,
  parseThreadTopic,
  threadTopic,
  userTopic,
} from "@/api/chatSocket"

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

/** The socket topic for the active thread in the active graph. */
export function activeThreadChatTopic(
  kgID: string,
  selfUid: string,
  activeThreadId: string | null
): string {
  return threadTopic(
    kgOwnerUid(kgID, selfUid),
    activeThreadId ?? MAIN_SESSION_ID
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

const TERMINAL_MESSAGE_STATUSES: ReadonlySet<string> = new Set([
  "completed",
  "failed",
  "canceled",
])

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
  return isStreaming
}

/**
 * True when the event signals a FINALIZED pair/message — the moments the REST
 * conversation feed has new durable rows worth refetching. Deliberately
 * excludes in-flight signals (stream.start/stream.content, queued/running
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

/**
 * Map a server event to the query keys to invalidate (possibly none).
 * Triggers: finalized pair/message events and sync.required (missed events →
 * rehydrate via REST). Suppressed entirely while the local device has an
 * active pending message (see ChatBridgeScope.hasActivePendingMessage).
 */
export function chatEventInvalidations(
  event: ChatSocketEvent,
  scope: ChatBridgeScope
): QueryKey[] {
  if (!scope.selfUid) return []
  if (event.type !== "sync.required" && !isPairFinalizedEvent(event)) return []
  if (!eventTargetsScope(event, scope)) return []
  if (scope.hasActivePendingMessage) return []
  return [
    // Active conversation feed — must match conversationKeys.list exactly.
    ["conversations", scope.selfUid, scope.kgID, scope.sessionId],
    // Sessions list for the active graph (prefix-matches ["sessions", kgID,
    // uid] — useDittoQuery appends the uid segment).
    ["sessions", scope.kgID],
  ]
}

// ---------------------------------------------------------------------------
// prompt.status → per-thread waiting
// ---------------------------------------------------------------------------

/**
 * Map a prompt.status frame to a per-thread ("agent") waiting update for
 * ComposeContext.setThreadWaiting, or null when the frame carries no streaming
 * flag / isn't a prompt.status.
 *
 * Unlike promptStatusComposerIntent (which gates the LOCAL composer and so
 * filters to same-session self-authored streams), this drives the background
 * per-thread indicators: it reflects ANY author's stream on the frame's OWN
 * session, so another member's stream in a shared graph — or the user's own
 * stream in a background thread — still lights up that thread's "Streaming" pill.
 * The session id comes from the frame's attribution, falling back to the thread
 * topic's threadID, then the default "main" thread.
 */
export function promptStatusThreadWaiting(
  event: ChatSocketEvent
): { sessionId: string; waiting: boolean } | null {
  if (event.type !== "prompt.status") return null
  const isStreaming = promptStatusIsStreaming(event)
  if (isStreaming === null) return null
  const { sessionID } = promptStatusAttribution(event)
  const parsed = event.topic ? parseThreadTopic(event.topic) : null
  const sessionId = sessionID || parsed?.threadID || MAIN_SESSION_ID
  return { sessionId, waiting: isStreaming }
}

// ---------------------------------------------------------------------------
// Stream events → per-thread streaming-store plan
// ---------------------------------------------------------------------------

/** Lifecycle frames that OPEN a streaming slot for a thread. */
const STREAM_START_TYPES: ReadonlySet<string> = new Set([
  "stream.start",
  // Legacy Wave-1 delta frame; normalized to chat.content downstream. Kept here
  // so a start-less delta stream still opens a slot.
  "stream.content",
])

/** Lifecycle frames that TERMINATE a thread's stream. */
const STREAM_TERMINAL_TYPES: ReadonlySet<string> = new Set([
  "stream.done",
  "stream.error",
])

/**
 * Semantic render events (canonical SSE EventTypes) the unified WS pipeline
 * publishes for a turn. Each is dispatched through applyStreamEvent by the
 * caller (via the conversation store's remote-stream ingestion).
 */
const SEMANTIC_STREAM_TYPES: ReadonlySet<string> = new Set([
  "chat.content",
  "chat.content.pending",
  "chat.content.approved",
  "chat.content.reveal_all",
  "prompt.moderation",
  "reasoning.content",
  "reasoning.complete",
  "tool.call.progress",
  "tool.call.completed",
  "tool.result",
  "tool.calls",
  "artifact.present",
  "image.partial",
  "image.completed",
  "seed.memories",
  "pair.created",
])

/**
 * What the caller should do with a thread-scoped stream frame:
 * - `none`      — not a thread stream frame: fall through to the invalidation
 *   bridge.
 * - `apply`     — an in-flight frame (stream.start or a semantic render event):
 *   ingest it into the frame's session's streaming slot via applyStreamEvent,
 *   in wire order.
 * - `finalize`  — the HAPPY-path terminal (stream.done): finalize the live slot
 *   IN PLACE keyed by the durable `pairID` (from the done frame's id, empty when
 *   absent), so the finished bubble becomes a durable feed row with no
 *   clear-then-refetch gap. The caller falls back to rehydrate on a miss.
 * - `rehydrate` — a FAILED terminal (stream.error): clear the live slot and
 *   refetch that session's feed to pull whatever durable rows the backend saved.
 *
 * There is deliberately NO `suppress`: every app turn is rendered from WS by a
 * single consumer, chosen by clientMessageID ownership at the CALL SITE (see
 * isLocallyStreaming in chatSocket.ts) — not by a session-keyed local-echo
 * check. A turn the composer is streaming itself is simply skipped there.
 */
export type StreamEventPlan =
  | { kind: "none" }
  | { kind: "apply"; sessionId: string; event: ChatSocketEvent }
  | { kind: "finalize"; sessionId: string; pairID: string }
  | { kind: "rehydrate"; sessionId: string }

/**
 * Resolve the thread/session id a stream frame belongs to. Wave 3 fans every
 * stream frame out on the single userstream topic with an explicit `threadID`,
 * so prefer that; fall back to parsing the thread topic for frames delivered on
 * the (belt-and-suspenders) active-thread subscription, which pre-Wave-3
 * backends and the local active thread still use. Returns null when neither is
 * present (e.g. a stream frame mis-delivered on the bare user topic) so the
 * caller drops it instead of guessing a thread.
 */
function streamFrameSessionId(event: ChatSocketEvent): string | null {
  if (event.threadID) return event.threadID
  const parsed = event.topic ? parseThreadTopic(event.topic) : null
  if (parsed) return parsed.threadID || MAIN_SESSION_ID
  return null
}

export function planStreamEvent(event: ChatSocketEvent): StreamEventPlan {
  const isStart = STREAM_START_TYPES.has(event.type)
  const isTerminal = STREAM_TERMINAL_TYPES.has(event.type)
  const isSemantic = SEMANTIC_STREAM_TYPES.has(event.type)
  if (!isStart && !isTerminal && !isSemantic) return { kind: "none" }
  const sessionId = streamFrameSessionId(event)
  if (!sessionId) return { kind: "none" }
  if (isTerminal) {
    // stream.done is the happy path — finalize the streamed slot IN PLACE keyed
    // by the server pair id (carried on the done frame's `id`; the store falls
    // back to the id captured from pair.created when it's absent). stream.error
    // has no durable pair to finalize → clear + refetch.
    if (event.type === "stream.done") {
      return { kind: "finalize", sessionId, pairID: event.id || "" }
    }
    return { kind: "rehydrate", sessionId }
  }
  return { kind: "apply", sessionId, event }
}

// ---------------------------------------------------------------------------
// Queue snapshots → ["chatQueue", agentID] cache
// ---------------------------------------------------------------------------

/** Query key for a single agent's queued/running chat messages. */
export const chatQueueKey = (agentID: string) => ["chatQueue", agentID] as const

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
  /**
   * TOMBSTONES: identities (server id / messageID / clientMessageID) of rows
   * that have reached a TERMINAL state (completed/failed/canceled) and left the
   * queue. The reducers consult this so a LATE/STALE `queued` snapshot for a row
   * that already drained can't RESURRECT it — which is exactly the "stuck queue"
   * bug (a pre-terminal enqueue snapshot arriving after the terminal frame).
   * Recording terminal identities here makes stale-snapshot arrival ORDER
   * irrelevant. Session-scoped and bounded by the number of turns sent.
   */
  terminalIdentities: string[]
}

/** Stable identity for a queued message row across snapshots. */
function queueMessageKey(message: ChatSocketEvent): string {
  return message.id || message.messageID || message.clientMessageID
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

/**
 * Dedupe a snapshot's message list by stable key, keeping each key's LAST
 * occurrence (a later status wins) at its FIRST-seen position (stable order).
 */
function dedupeQueueMessages(items: ChatSocketEvent[]): ChatSocketEvent[] {
  const indexByKey = new Map<string, number>()
  const result: ChatSocketEvent[] = []
  for (const item of items) {
    const key = queueMessageKey(item)
    const existing = indexByKey.get(key)
    if (existing === undefined) {
      indexByKey.set(key, result.length)
      result.push(item)
    } else {
      result[existing] = item
    }
  }
  return result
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

/** Millis for updatedAt (createdAt fallback); unparseable/empty → 0 (oldest). */
function rowTimestamp(message: ChatSocketEvent): number {
  const parsed = Date.parse(message.updatedAt || message.createdAt || "")
  return Number.isNaN(parsed) ? 0 : parsed
}

/** True when any of the row's identifiers is tombstoned (drained-terminal). */
function isTombstoned(
  row: ChatSocketEvent,
  tombstones: ReadonlySet<string>
): boolean {
  return queueMessageIdentifiers(row).some((id) => tombstones.has(id))
}

/**
 * RECONCILE an agent's queued rows against a messages snapshot — NOT a blind
 * rebuild. A queue snapshot from the socket can arrive out of order (a late
 * enqueue-time snapshot still listing a batch as `queued` can land AFTER the
 * terminal frame that already drained the row). Blindly rebuilding from the
 * snapshot RESURRECTS such a drained row as `queued` forever (the "stuck queue"
 * bug). Instead we merge the incoming snapshot with the PRIOR (socket-reduced)
 * cache state:
 *  - TOMBSTONES (state.terminalIdentities + any terminal rows in this snapshot)
 *    are never re-added, so a stale `queued` snapshot for a drained row is
 *    dropped regardless of arrival order.
 *  - Terminal rows never enter the queue VIEW (the panel shows queued/running
 *    only) but DO tombstone their identity.
 *  - For a row present in both prior and incoming, the copy with the newer
 *    `updatedAt` wins (drop the older/stale one); snapshot wins ties.
 *  - Prior rows the (possibly stale) snapshot doesn't mention are KEPT — a stale
 *    snapshot must not silently drop a live row the socket already reduced in.
 * Also the initializer: pass `undefined` state to build a fresh ChatQueueState
 * (used by chatHistoryToQueueState for the GET response).
 */
export function applyQueueMessages(
  state: ChatQueueState | undefined,
  agentID: string,
  items: ChatSocketEvent[]
): ChatQueueState {
  // Exclude the composer's OWN in-flight turn: since send→enqueue, an
  // interactive turn briefly lands in the queue snapshot, but this device
  // already renders it as the live optimistic pair (streamAppChatOverSocket),
  // so showing it as a queued row too is a double-render. The per-event
  // ownership guard (isLocallyStreaming(event.clientMessageID)) can't catch a
  // snapshot frame (no single clientMessageID), so filter at the row level.
  const incoming = dedupeQueueMessages(items).filter(
    (item) => !isLocallyStreaming(item.clientMessageID ?? "")
  )

  const tombstones = new Set(state?.terminalIdentities ?? [])
  // Terminal rows in the snapshot tombstone their identity (so a later stale
  // `queued` snapshot can't resurrect them) but never enter the view.
  for (const item of incoming) {
    if (TERMINAL_MESSAGE_STATUSES.has(item.status)) {
      for (const id of queueMessageIdentifiers(item)) tombstones.add(id)
    }
  }

  // Start from prior (socket-reduced) rows in their stable order, dropping any
  // now-tombstoned ones, then fold in the incoming snapshot rows.
  const merged: ChatSocketEvent[] = (state?.items ?? []).filter(
    (row) => !isTombstoned(row, tombstones)
  )
  for (const item of incoming) {
    if (TERMINAL_MESSAGE_STATUSES.has(item.status)) continue
    if (isTombstoned(item, tombstones)) continue
    const index = merged.findIndex((row) => isSameQueueMessage(row, item))
    if (index < 0) {
      merged.push(item)
    } else if (rowTimestamp(item) >= rowTimestamp(merged[index])) {
      merged[index] = item
    }
  }

  return {
    agentID,
    agentTitle: firstAgentTitle(merged) || state?.agentTitle || "",
    items: merged,
    queuedCount: countQueuedMessages(merged),
    runningCount: countRunningMessages(merged),
    lastActivityAt: state?.lastActivityAt ?? "",
    terminalIdentities: [...tombstones],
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
    terminalIdentities: state?.terminalIdentities ?? [],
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

export function agentIDForEvent(event: ChatSocketEvent): string {
  if (event.agentID) return event.agentID
  return (event.topic ? parseThreadTopic(event.topic)?.threadID : "") || ""
}

/**
 * A single per-agent patch to apply to the ["chatQueue", agentID] cache. The
 * caller loops these and runs setQueryData(chatQueueKey(agentID), apply).
 */
export interface QueueSnapshotPatch {
  agentID: string
  apply: (state: ChatQueueState | undefined) => ChatQueueState
}

/**
 * Turn a queue-snapshot frame into the per-agent cache patches to apply, or null
 * when the frame is not a queue snapshot. A messages snapshot yields one patch
 * (the frame's agent); a summary snapshot yields one patch per agent in its list.
 */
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
      { agentID, apply: (state) => applyQueueMessages(state, agentID, items) },
    ]
  }
  if (event.type === "queue.summary.snapshot") {
    const summaries = readSnapshotItems(event.data)
      .map((raw) => ChatQueueSummarySchema.safeParse(raw))
      .flatMap((parsed) => (parsed.success ? [parsed.data] : []))
    const patches = summaries
      .filter((summary) => summary.agentID)
      .map((summary) => ({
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
 * - completed/failed/canceled (terminal) → REMOVE the row (it left the queue).
 * Recomputes counts. Also an initializer when `state` is undefined.
 */
export function applyQueueMessageEvent(
  state: ChatQueueState | undefined,
  agentID: string,
  message: ChatSocketEvent
): ChatQueueState {
  const prevItems = state?.items ?? []
  const tombstones = new Set(state?.terminalIdentities ?? [])
  const index = prevItems.findIndex((row) => isSameQueueMessage(row, message))
  const isTerminal = TERMINAL_MESSAGE_STATUSES.has(message.status)
  let items: ChatSocketEvent[]
  if (isTerminal) {
    // TOMBSTONE the drained identity so a later stale `queued` snapshot for the
    // same row can't resurrect it (the terminal frame arrives on THIS path, not
    // applyQueueMessages, so recording it here is what the snapshot reconcile
    // reads back).
    for (const id of queueMessageIdentifiers(message)) tombstones.add(id)
    items = index >= 0 ? prevItems.filter((_, i) => i !== index) : prevItems
  } else if (index >= 0) {
    items = prevItems.slice()
    items[index] = message
  } else if (isTombstoned(message, tombstones)) {
    // A stale re-`queued` frame for an already-drained row — ignore it.
    items = prevItems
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
    terminalIdentities: [...tombstones],
  }
}

/**
 * Drop the queue row for a turn that finished via a terminal STREAM frame
 * (stream.done/stream.error) rather than a terminal `message` frame. A dequeued
 * queued turn completes over the stream, so no terminal `message` ever removes
 * its ["chatQueue"] row and it lingers. Match the finished turn to its row by
 * any shared identifier (streamID / clientMessageID / messageID / id), remove
 * it, and TOMBSTONE the identity so a late stale `queued` snapshot can't bring
 * it back. No-op when nothing matches.
 */
export function dropQueueRowForFinishedStream(
  state: ChatQueueState,
  event: ChatSocketEvent
): ChatQueueState {
  const finishedIDs = new Set(
    [event.streamID, event.clientMessageID, event.messageID, event.id].filter(
      Boolean
    )
  )
  if (finishedIDs.size === 0) return state
  const index = state.items.findIndex((row) =>
    queueMessageIdentifiers(row).some((id) => finishedIDs.has(id))
  )
  if (index < 0) return state
  const tombstones = new Set(state.terminalIdentities)
  for (const id of queueMessageIdentifiers(state.items[index]))
    tombstones.add(id)
  const items = state.items.filter((_, i) => i !== index)
  return {
    ...state,
    items,
    queuedCount: countQueuedMessages(items),
    runningCount: countRunningMessages(items),
    terminalIdentities: [...tombstones],
  }
}

/**
 * Turn a live `message` frame into a per-agent ["chatQueue"] patch, or null when
 * the frame is not a queue-lifecycle message (no recognized status, or no
 * resolvable agent id). Unlike the snapshots this is an INCREMENTAL upsert —
 * the enqueue echo makes a row appear (optimistically) and terminal frames make
 * it disappear. A terminal frame ALSO finalizes the feed, so the caller must
 * still let it flow to the invalidation fallback.
 */
export function planQueueMessage(
  event: ChatSocketEvent
): QueueSnapshotPatch[] | null {
  if (event.type !== "message") return null
  if (!QUEUE_MESSAGE_STATUSES.has(event.status)) return null
  const agentID = agentIDForEvent(event)
  if (!agentID) return null
  return [
    {
      agentID,
      apply: (state) => applyQueueMessageEvent(state, agentID, event),
    },
  ]
}
