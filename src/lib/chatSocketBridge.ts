/**
 * Pure bridge logic between chat-socket server events and solid-query cache
 * invalidations. Kept free of Solid/context imports so ChatSocketContext can
 * stay a thin wiring layer and this logic stays unit-testable.
 *
 * This wave the bridge produces INVALIDATIONS ONLY — no cache writes. The chat
 * scroll surface anchors on cached pages, so refetch-via-invalidation is the
 * safe refresh primitive until a dedicated cache-write wave lands.
 */

import type { QueryKey } from "@tanstack/solid-query"
import { type ChatSocketEvent, threadTopic, userTopic } from "@/api/chatSocket"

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
