import { createMemo, createSignal } from "solid-js"

/**
 * The v2 notification center's store. One in-memory feed the bell, the
 * flush-top popover, and the full-screen surface all read.
 *
 * Sources (v1, kept deliberately simple — see the Aug 28 meeting decision):
 * - Gen UI cards that need a decision, pushed by ChatFeed's collector.
 * - Live `notification` and `agent.job` events riding the existing chat
 *   WebSocket user topic (the same pipeline agent_job_realtime.go already
 *   publishes on) — no new transport, no new table.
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
  | "system"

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
  /** True once the underlying thing no longer needs the user. */
  done?: boolean
}

const [entries, setEntries] = createSignal<ReadonlyMap<string, V2Notification>>(
  new Map()
)
const [seenIds, setSeenIds] = createSignal<ReadonlySet<string>>(new Set())
const [popoverOpen, setPopoverOpen] = createSignal(false)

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

export function upsertV2Notification(entry: V2Notification): void {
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

export const v2UnreadNotificationCount = createMemo(
  () =>
    v2Notifications().filter((entry) => !seenIds().has(entry.id) && !entry.done)
      .length
)

export function markAllV2NotificationsSeen(): void {
  setSeenIds((seen) => {
    const next = new Set<string>(seen)
    for (const entry of v2Notifications()) next.add(entry.id)
    return next
  })
  persistSeen()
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
export function ingestV2SocketNotification(event: {
  type: string
  id?: string
  eventID?: string
  data?: unknown
  createdAt?: string | Date
}): void {
  const at = event.createdAt ? new Date(event.createdAt).getTime() : Date.now()
  if (event.type === "notification") {
    const data = (event.data ?? {}) as {
      kind?: string
      title?: string
      body?: string
      href?: string
      // The server sends refId; refID was accepted but never populated, so every
      // server notification fell through to keying on its TITLE — two alerts
      // with the same title collapsed into one row.
      refId?: string
      refID?: string
    }
    if (!data.title) return
    const ref = data.refId || data.refID
    upsertV2Notification({
      id: `srv:${ref || event.eventID || event.id || data.title}`,
      kind: (data.kind as V2NotificationKind) || "system",
      title: data.title,
      body: data.body ?? "",
      href: data.href,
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
      href: "/tasks",
    })
  }
}

/** Test-only reset. */
export function resetV2NotificationsForTest(): void {
  seenScope = ""
  setEntries(new Map())
  setSeenIds(new Set<string>())
  setPopoverOpen(false)
}
