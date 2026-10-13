import type { V2Notification } from "@/components/v2/v2Notifications"

/**
 * The full-screen notification center's filters.
 *
 * The panel's icon families (V2NotificationKind) are too fine for this: nobody
 * thinks "show me share-family rows". These are the questions people actually
 * open the center with — what's new, what is waiting on me, what did my agents
 * do, who reached out, what went wrong — and each maps onto the families and
 * server kinds that answer it.
 */
export type NotificationFilter =
  | "all"
  | "unread"
  | "waiting"
  | "tasks"
  | "people"
  | "problems"

export interface NotificationFilterOption {
  id: NotificationFilter
  label: string
}

export const NOTIFICATION_FILTERS: readonly NotificationFilterOption[] = [
  { id: "all", label: "All" },
  { id: "unread", label: "Unread" },
  { id: "waiting", label: "Waiting on you" },
  { id: "tasks", label: "Agents & workflows" },
  { id: "people", label: "People & sharing" },
  { id: "problems", label: "Problems" },
] as const

const FILTER_IDS = new Set<string>(NOTIFICATION_FILTERS.map((f) => f.id))

export function isNotificationFilter(
  value: unknown
): value is NotificationFilter {
  return typeof value === "string" && FILTER_IDS.has(value)
}

/**
 * Server kinds that leave something for the person to decide. A parked
 * workflow and a tool approval are blocking; a transfer or a friend request
 * is an offer that sits until it is answered.
 */
const WAITING_SERVER_KINDS = new Set([
  "agent_job_awaiting_approval",
  "workflow_needs_you",
  "tool_approval_requested",
  "friend_request",
  "graph_transfer_requested",
  "agent_transfer_requested",
  "memory_merge_pending",
])

/**
 * Whether `entry` belongs under `filter`. `isUnread` is passed in rather than
 * imported so this stays a pure function of its arguments: the store's unread
 * rule reads two signals, and the caller already has them in scope.
 */
export function matchesNotificationFilter(
  entry: V2Notification,
  filter: NotificationFilter,
  isUnread: (id: string) => boolean
): boolean {
  switch (filter) {
    case "all":
      return true
    case "unread":
      return isUnread(entry.id)
    case "waiting":
      // A local Gen UI card is waiting by construction: it leaves the feed
      // when it is answered. A server row is waiting only while not done.
      if (entry.kind === "gen_ui") return !entry.done
      if (entry.approvalId) return true
      return (
        !entry.done &&
        (entry.kind === "workflow" ||
          entry.kind === "tool_approval" ||
          WAITING_SERVER_KINDS.has(entry.serverKind ?? ""))
      )
    case "tasks":
      return entry.kind === "agent_job" || entry.kind === "workflow"
    case "people":
      return entry.kind === "friend" || entry.kind === "share"
    case "problems":
      return (
        entry.kind === "error" ||
        entry.severity === "warning" ||
        entry.severity === "critical"
      )
  }
}

/**
 * What the server can narrow for us when loading older rows. Only Unread has a
 * server-side counterpart (`unreadOnly=true`); every other filter is applied
 * here, over whatever pages have been loaded.
 */
export function serverQueryForFilter(filter: NotificationFilter): {
  unreadOnly: boolean
} {
  return { unreadOnly: filter === "unread" }
}

// ---------------------------------------------------------------------------
// The chosen filter survives a reload. It follows the account, not the graph,
// for the same reason the seen-set does (v2Notifications.ts): the feed itself
// is per account, so a per-graph choice would change under the person every
// time they switched workspace without the list changing at all.
// ---------------------------------------------------------------------------

const FILTER_STORAGE_PREFIX = "ditto:v2-notifications-filter"

export function notificationFilterStorageKey(uid: string): string {
  return `${FILTER_STORAGE_PREFIX}:${encodeURIComponent(uid)}`
}

export function readNotificationFilter(uid: string): NotificationFilter {
  if (!uid || typeof localStorage === "undefined") return "all"
  try {
    const stored = localStorage.getItem(notificationFilterStorageKey(uid))
    return isNotificationFilter(stored) ? stored : "all"
  } catch {
    return "all"
  }
}

export function writeNotificationFilter(
  uid: string,
  filter: NotificationFilter
): void {
  if (!uid || typeof localStorage === "undefined") return
  try {
    if (filter === "all") {
      localStorage.removeItem(notificationFilterStorageKey(uid))
    } else {
      localStorage.setItem(notificationFilterStorageKey(uid), filter)
    }
  } catch {
    // Blocked storage only costs the remembered choice.
  }
}

/** Empty-state copy for a filter that matched nothing. */
export function emptyHintForFilter(filter: NotificationFilter): string {
  switch (filter) {
    case "unread":
      return "Nothing new since you last looked."
    case "waiting":
      return "Nothing is waiting on you right now."
    case "tasks":
      return "No agent or workflow updates yet."
    case "people":
      return "No friend requests or shares yet."
    case "problems":
      return "No problems to look at."
    default:
      return "When Ditto has something for you — an agent finishing, a card to answer, a new connection — it appears here."
  }
}
