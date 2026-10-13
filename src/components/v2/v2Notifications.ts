import { createMemo, createSignal } from "solid-js"
import { notificationEventData } from "@/api/notifications"
import {
  CompactionStatusPayloadSchema,
  hasCompactedContent,
} from "@/api/threadCompaction"
import type { AgentTaskTarget } from "@/hooks/useAgentTaskNavigation"
import {
  isVisibleNotificationThread,
  setVisibleNotificationThread,
} from "@/lib/notificationPresence"

/**
 * The v2 notification center's store. One in-memory feed the bell, the
 * flush-top popover, and the full-screen surface all read.
 *
 * Sources (v1, kept deliberately simple — see the Aug 28 meeting decision):
 * - Gen UI cards that need a decision, pushed by ChatFeed's collector.
 * - Live `notification`, `agent.job`, and completed `compaction.status` events
 *   riding the existing chat WebSocket user topic (the same pipeline
 *   agent_job_realtime.go already publishes on) — no new transport or table.
 *
 * Read state is per-browser (localStorage), scoped by user id. Cross-device
 * read sync is an explicit later step, not a prerequisite.
 */
export type V2NotificationKind =
  | "gen_ui"
  | "agent_job"
  // A workflow run paused waiting for the user to approve a gated action. It
  // makes no progress until they act, so it is the one kind that is genuinely
  // blocking rather than informational.
  | "workflow"
  | "friend"
  | "share"
  | "memory"
  | "mcp"
  // A destructive tool call is waiting for the user to allow or refuse it. Like
  // "workflow" this is blocking rather than informational — nothing happens
  // until they act — but it is answered IN the row rather than by navigating
  // somewhere, so the panel needs to tell the two apart.
  | "tool_approval"
  // An error the app showed as a toast. The toast is gone in seconds; this is
  // the copy the person can come back to and act on (see errorInbox.ts).
  | "error"
  | "system"

/**
 * Map a server notification `kind` onto the icon/grouping bucket the panel
 * renders. The server's vocabulary is finer-grained than the panel's on
 * purpose — it needs one mute key per event type, the panel needs one icon per
 * family — and an unrecognized kind degrades to "system" rather than
 * disappearing.
 */
export function v2KindFromServerKind(kind: string): V2NotificationKind {
  switch (kind) {
    case "agent_job_awaiting_approval":
    case "agent_job_completed":
    case "agent_job_failed":
    case "turn_completed":
    case "workflow_run_finished":
      return "agent_job"
    // A parked run is blocking: it makes no progress until the user approves,
    // so it gets its own kind rather than falling through to system noise.
    case "workflow":
    // The inbox copy of the same thing: a run stopped on a question or an
    // approval. It is what a phone is told about.
    case "workflow_needs_you":
    // A workflow drafted from a chat is kept and waiting to be reviewed. It
    // is about a workflow, so it shares the icon; it does not block anything.
    case "workflow_draft_ready":
      return "workflow"
    case "friend_request":
    case "friend_accepted":
      return "friend"
    case "file_shared":
    case "graph_transfer_requested":
    case "agent_transfer_requested":
      return "share"
    case "folder_merge_suggested":
    case "memory_merge_pending":
      return "memory"
    case "tool_approval_requested":
      return "tool_approval"
    case "error":
      return "error"
    default:
      return "system"
  }
}

export type V2Notification = {
  id: string
  kind: V2NotificationKind
  title: string
  body: string
  timestamp: number
  /** Open this Gen UI card (modal, resolved by uiId at tap time). */
  cardUI?: string
  /** Navigate here when tapped (kinds without a card). */
  href?: string
  /**
   * A direct action the row performs instead of navigating.
   *
   * `apply_update` activates a waiting app update. It lives here so an update
   * the user deferred stays findable in the notification center rather than
   * disappearing with the toast — deferring must be cheap, but it must not
   * mean "never mention it again".
   */
  action?: "apply_update"
  /** Exact task destination for completed/failed agent-job notifications. */
  taskTarget?: AgentTaskTarget
  /** Graph-scoped batch of pending file-organization proposals to review. */
  fileSuggestionTarget?: { kgID: string }
  /** True once the underlying thing no longer needs the user. */
  done?: boolean
  /**
   * Set for entries backed by a `user_notifications` row. Its presence is what
   * makes read-state DURABLE and cross-device: marking such an entry seen also
   * POSTs `/notifications/{id}/read`, so opening the bell on your laptop
   * clears the badge on your phone. Local-only entries (Gen UI cards) have no
   * id and keep the per-browser localStorage read state.
   */
  serverId?: string
  /** The server's fine-grained kind, for filtering and per-kind mutes. */
  serverKind?: string
  /**
   * `${graphId}:${sessionId}` for entries about one conversation. Compared
   * against the thread on screen to decide whether the user already saw this.
   */
  threadKey?: string
  /**
   * The conversation this entry is about, for the row's tap target. Kept as
   * its own fields rather than parsed back out of threadKey: a graph id can
   * contain a colon, so splitting that string is not safe.
   */
  thread?: { graphId: string; sessionId: string }
  severity?: "info" | "warning" | "critical"
  /**
   * The gated tool call this row is asking about. Its presence is what makes
   * the row answerable in place: approve and decline are rendered inline
   * because sending someone elsewhere to answer a blocking question is how a
   * queue stops getting cleared.
   */
  approvalId?: string
  /** The tool being asked about, for the row's buttons and confirmation copy. */
  approvalTool?: string
  /**
   * Set on error entries: the client-safe facts behind the row's detail view
   * and its buttons. Never raw error text — only what the toast could show.
   */
  error?: V2NotificationError
}

/**
 * What an error entry keeps. Mirrors the server's error-entry metadata
 * (backend pkg/services/notifications/error_inbox.go): the machine fields the
 * app classified the error with, where it happened and the reference. The
 * title and message live on the entry itself.
 */
export type V2NotificationError = {
  /** The error reference; what the team looks up. */
  ref?: string
  code?: string
  /** The go-kit errs action the entry's primary button performs. */
  action?: string
  /** The app surface it happened on ("Chats › rename"). */
  where?: string
  status?: number
  /** Nothing the user can do fixes it: offer Send feedback. */
  reportable: boolean
  retryable: boolean
}

/**
 * Read an error entry's facts from a notification's string metadata. Every
 * field is optional on the wire; `fallbackRef` is the row's resource id, which
 * carries the ref even for a producer that did not echo it in metadata.
 */
export function errorDetailFromMetadata(
  metadata: Record<string, unknown> | undefined,
  fallbackRef?: string
): V2NotificationError {
  const meta = metadata ?? {}
  const str = (key: string): string | undefined => {
    const value = meta[key]
    return typeof value === "string" && value !== "" ? value : undefined
  }
  const status = Number(str("status"))
  return {
    ref: str("ref") ?? (fallbackRef || undefined),
    code: str("code"),
    action: str("action"),
    where: str("where"),
    status: Number.isFinite(status) && status > 0 ? status : undefined,
    reportable: str("reportable") === "true",
    retryable: str("retryable") === "true",
  }
}

export function fileSuggestionTargetFromNotification(data: {
  kind?: string
  type?: string
  kgId?: string
}): { kgID: string } | undefined {
  const kind = data.kind || data.type
  return kind === "folder_merge_suggested"
    ? { kgID: typeof data.kgId === "string" ? data.kgId : "" }
    : undefined
}

const [entries, setEntries] = createSignal<ReadonlyMap<string, V2Notification>>(
  new Map()
)
const [seenIds, setSeenIds] = createSignal<ReadonlySet<string>>(new Set())
const [popoverOpen, setPopoverOpen] = createSignal(false)

/**
 * Pushes durable read-state to the server. Installed by the inbox hook rather
 * than imported here: this module is a plain store with no network of its own,
 * and its unit tests must not need a fetch mock.
 */
type ReadSync = (serverIds: string[]) => void
let readSync: ReadSync | null = null

export function setV2NotificationReadSync(sync: ReadSync | null): void {
  readSync = sync
}

let seenScope = ""

const seenStorageKey = (scope: string): string =>
  `ditto:v2-notifications-seen:${encodeURIComponent(scope)}`

function loadSeen(scope: string): Set<string> {
  if (!scope || typeof localStorage === "undefined") return new Set()
  try {
    const raw = localStorage.getItem(seenStorageKey(scope))
    if (!raw) return new Set()
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed)
      ? new Set(parsed.filter((id): id is string => typeof id === "string"))
      : new Set()
  } catch {
    return new Set()
  }
}

function persistSeen(): void {
  if (!seenScope || typeof localStorage === "undefined") return
  try {
    // Cap what we persist: ancient ids belong to entries that will never be
    // derived again, so they are dead weight in the quota.
    localStorage.setItem(
      seenStorageKey(seenScope),
      JSON.stringify([...seenIds()].slice(-500))
    )
  } catch {
    // Full or blocked storage must not break notifications.
  }
}

/** Bind read-state to a user. Switching accounts swaps the seen set. */
export function setV2NotificationScope(scope: string): void {
  if (scope === seenScope) return
  seenScope = scope
  setSeenIds(loadSeen(scope))
  setEntries(new Map())
  setPopoverOpen(false)
}

/**
 * The thread the user is currently looking at, as `${graphId}:${sessionId}`.
 * "" = not on a conversation.
 *
 * This is the client half of the turn_completed contract. The server writes
 * that row unconditionally — it cannot tell whether you are watching, because
 * the chat broker's subscriber registry is per-replica and your WebSocket is
 * often on a different instance than the worker running your turn. The client
 * CAN tell, exactly and cheaply, so the decision lives here.
 */
export function setV2VisibleThread(graphId: string, sessionId: string): void {
  setVisibleNotificationThread(graphId, sessionId)
}

/**
 * True when this entry announces something the user is already watching, so it
 * should land already-read rather than lighting the bell. Today that is only a
 * finished turn on the open thread: everything else (a friend request, a
 * finished agent task) is worth a badge even while you are in the app.
 */
function isAlreadyWitnessed(entry: V2Notification): boolean {
  if (entry.serverKind !== "turn_completed") return false
  return isVisibleNotificationThread(entry.threadKey)
}

export function upsertV2Notification(entry: V2Notification): void {
  // Arriving for the thread on screen: record it (so it is still in the
  // history) but never as unread. The read is pushed to the server too, so the
  // badge doesn't light up on the user's other devices either.
  if (isAlreadyWitnessed(entry)) {
    setEntries((current) => {
      const next = new Map(current)
      next.set(entry.id, entry)
      return next
    })
    setSeenIds((seen) => {
      if (seen.has(entry.id)) return seen
      const nextSeen = new Set<string>(seen)
      nextSeen.add(entry.id)
      return nextSeen
    })
    persistSeen()
    if (entry.serverId) readSync?.([entry.serverId])
    return
  }
  setEntries((current) => {
    const existing = current.get(entry.id)
    if (
      existing &&
      existing.title === entry.title &&
      existing.body === entry.body &&
      existing.done === entry.done
    ) {
      return current
    }
    const next = new Map(current)
    // A meaningful update makes the entry new again.
    if (
      existing &&
      (existing.body !== entry.body || existing.done !== entry.done)
    ) {
      setSeenIds((seen) => {
        if (!seen.has(entry.id)) return seen
        const nextSeen = new Set<string>(seen)
        nextSeen.delete(entry.id)
        return nextSeen
      })
      persistSeen()
    }
    next.set(entry.id, entry)
    return next
  })
}

export function removeV2Notification(id: string): void {
  setEntries((current) => {
    if (!current.has(id)) return current
    const next = new Map(current)
    next.delete(id)
    return next
  })
}

export const v2Notifications = createMemo<V2Notification[]>(() =>
  [...entries().values()].sort((a, b) => b.timestamp - a.timestamp)
)

/** Whether one entry still counts as new. Mirrors the badge's own rule. */
export function isV2NotificationUnread(id: string): boolean {
  const entry = entries().get(id)
  if (!entry) return false
  return !seenIds().has(id) && !entry.done
}

export const v2UnreadNotificationCount = createMemo(
  () =>
    v2Notifications().filter((entry) => !seenIds().has(entry.id) && !entry.done)
      .length
)

export function markAllV2NotificationsSeen(): void {
  markV2NotificationsSeen(v2Notifications().map((entry) => entry.id))
}

/**
 * Mark exactly these entries seen: the filtered center's "Mark these read",
 * which must leave everything outside the filter alone. Ids not in the feed
 * are ignored.
 */
export function markV2NotificationsSeen(ids: readonly string[]): void {
  const current = entries()
  const marked = ids
    .map((id) => current.get(id))
    .filter((entry): entry is V2Notification => !!entry)
  if (marked.length === 0) return
  setSeenIds((seen) => {
    const next = new Set<string>(seen)
    for (const entry of marked) next.add(entry.id)
    return next
  })
  persistSeen()
  // Server-backed entries also get a durable read: the localStorage set alone
  // is per-browser, so without this the badge would come back on every other
  // device the user owns. A `done` row is already read on the server.
  const serverIds = marked
    .filter((entry) => entry.serverId && !entry.done)
    .map((entry) => entry.serverId as string)
  if (serverIds.length > 0) readSync?.(serverIds)
}

/** Mark ONE entry seen — the row-tap path, so opening a row clears its badge. */
export function markV2NotificationSeen(id: string): void {
  const entry = entries().get(id)
  setSeenIds((seen) => {
    if (seen.has(id)) return seen
    const next = new Set<string>(seen)
    next.add(id)
    return next
  })
  persistSeen()
  if (entry?.serverId) readSync?.([entry.serverId])
}

/**
 * Replace every server-backed entry with `rows`, leaving local entries (Gen UI
 * cards) untouched. A wholesale replace rather than a merge so a dismissal or
 * a read made on another device converges on the next fetch instead of leaving
 * a ghost row behind forever.
 */
export function replaceV2ServerNotifications(rows: V2Notification[]): void {
  setEntries((current) => {
    const next = new Map<string, V2Notification>()
    for (const [id, entry] of current) {
      if (!entry.serverId) next.set(id, entry)
    }
    for (const row of rows) next.set(row.id, row)
    return next
  })
  // Rows the server already considers read must not light up the badge. Seed
  // them into the seen set so a reload doesn't resurrect a cleared count.
  const alreadyRead = rows.filter((row) => row.done)
  if (alreadyRead.length > 0) {
    setSeenIds((seen) => {
      const next = new Set<string>(seen)
      for (const row of alreadyRead) next.add(row.id)
      return next
    })
    persistSeen()
  }
}

export const v2NotificationsPopoverOpen = popoverOpen

export function toggleV2NotificationsPopover(force?: boolean): void {
  setPopoverOpen((open) => force ?? !open)
}

/**
 * Map a chat-socket event into the feed. `notification` is the generic
 * envelope future backend producers publish; `agent.job` already flows today
 * and needs no backend change at all.
 */
export function ingestV2SocketNotification(
  event: {
    type: string
    id?: string
    eventID?: string
    graphID?: string
    threadID?: string
    agentID?: string
    status?: string
    data?: unknown
    createdAt?: string | Date
  },
  taskScope?: { userId: string }
): void {
  const at = event.createdAt ? new Date(event.createdAt).getTime() : Date.now()
  if (event.type === "compaction.status") {
    const parsed = CompactionStatusPayloadSchema.safeParse(event.data ?? {})
    if (!parsed.success) return
    const data = parsed.data
    const status = data.status || event.status || ""
    const threadID = data.sessionID || event.threadID || event.agentID || ""
    if (
      status !== "completed" ||
      !threadID ||
      !hasCompactedContent(data.compactedState)
    ) {
      return
    }
    const compactedAt = Date.parse(data.lastCompactedAt ?? "")
    const timestamp = Number.isFinite(compactedAt)
      ? compactedAt
      : Number.isFinite(at)
        ? at
        : Date.now()
    const identity =
      (data.compactionID > 0 && String(data.compactionID)) ||
      data.anchorPairID ||
      data.lastCompactedAt ||
      event.eventID ||
      event.id ||
      String(timestamp)
    const count = data.foldedPairs
    upsertV2Notification({
      id: `compaction:${event.graphID ?? ""}:${threadID}:${identity}`,
      kind: "memory",
      serverKind: "thread_compacted",
      title: "Conversation summarized",
      body:
        count > 0
          ? `Ditto folded ${count} earlier ${count === 1 ? "turn" : "turns"} into a working summary.`
          : "Ditto folded the earlier conversation into a working summary.",
      threadKey: `${event.graphID ?? ""}:${threadID}`,
      thread: { graphId: event.graphID ?? "", sessionId: threadID },
      timestamp,
    })
    return
  }
  if (event.type === "notification") {
    const data = (notificationEventData(event) ?? {}) as {
      notificationId?: string
      kind?: string
      type?: string
      title?: string
      body?: string
      href?: string
      severity?: string
      // The server's JSON tag is `refId`; `refID` was the client's original
      // spelling and never matched, so an alert with no notificationId fell
      // through to keying on its TITLE and two same-title alerts collapsed
      // into one row. Read both: the durable inbox always sends
      // notificationId, but workflow alerts identify themselves by ref.
      refId?: string
      refID?: string
      agentId?: string
      kgId?: string
      resourceType?: string
      resourceId?: string
      metadata?: Record<string, unknown>
    }
    if (!data.title) return
    // The durable inbox always sends a notificationId; it is the id the
    // read/dismiss endpoints take. Only fall back to the frame's own id for
    // legacy producers (workflow alerts) that carry no row.
    const serverId = data.notificationId ?? ""
    const serverKind = data.kind || data.type || "system"
    const graphId = data.kgId ?? ""
    upsertV2Notification({
      id: `srv:${serverId || data.refId || data.refID || event.eventID || event.id || data.title}`,
      kind: v2KindFromServerKind(serverKind),
      serverKind,
      serverId: serverId || undefined,
      title: data.title,
      body: data.body ?? "",
      href: data.href,
      taskTarget:
        taskScope?.userId &&
        data.resourceType === "agent_job" &&
        data.resourceId &&
        typeof data.kgId === "string"
          ? {
              jobId: data.resourceId,
              userId: taskScope.userId,
              kgID: data.kgId,
            }
          : undefined,
      fileSuggestionTarget: fileSuggestionTargetFromNotification(data),
      severity:
        data.severity === "warning" || data.severity === "critical"
          ? data.severity
          : "info",
      threadKey:
        data.agentId || data.kgId
          ? `${graphId}:${data.agentId ?? ""}`
          : undefined,
      thread:
        serverKind === "turn_completed" && data.agentId
          ? { graphId, sessionId: data.agentId }
          : undefined,
      // An error filed from another device (or this one: the frame and the
      // report's response land on the same `srv:` id) carries its facts in
      // metadata, so the row opens the same detail everywhere.
      error:
        serverKind === "error"
          ? errorDetailFromMetadata(data.metadata, data.resourceId)
          : undefined,
      timestamp: at,
    })
    return
  }
  if (event.type === "agent.job") {
    const data = (event.data ?? {}) as {
      id?: string
      title?: string
      name?: string
      status?: string
      kgId?: string
    }
    const jobID = data.id || event.id
    if (!jobID) return
    const status = data.status ?? ""
    upsertV2Notification({
      id: `job:${jobID}`,
      kind: "agent_job",
      title: data.title || data.name || "Agent task",
      body: status ? `Task ${status}` : "Task updated",
      timestamp: at,
      done: status === "completed" || status === "failed" ? false : undefined,
      href: "/agents",
      taskTarget:
        taskScope?.userId && typeof data.kgId === "string"
          ? {
              jobId: jobID,
              userId: taskScope.userId,
              kgID: data.kgId,
            }
          : undefined,
    })
  }
}

/** Test-only reset. */
export function resetV2NotificationsForTest(): void {
  seenScope = ""
  setVisibleNotificationThread("", "")
  readSync = null
  setEntries(new Map())
  setSeenIds(new Set<string>())
  setPopoverOpen(false)
}
