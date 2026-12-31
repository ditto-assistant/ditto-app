import {
  enqueueNotificationPeek,
  getNotification,
  kindFromServerKind,
  onNotificationScopeReset,
  setNotificationRuntime,
  suppressNotificationPeek,
  upsertNotification,
} from "@/components/notifications/notificationList"
import { plainText } from "@/lib/plainText"
import {
  isViewedTurnCompletion,
  nativeNotificationAppIsActive,
  setNotificationAppActive,
} from "@/lib/notificationPresence"

/** A toast's body: about two lines. */
const TOAST_BODY_MAX = 180

export interface ForegroundNotificationPresentation {
  id: string
  kind: string
  eyebrow?: string
  title: string
  body: string
  severity?: "info" | "warning" | "critical"
  actionLabel?: string
  onAction?: () => void
  duration?: number
  preferLiquid?: boolean
  graphId?: string
  sessionId?: string
  /**
   * Stand-in copy for a notification whose content has not arrived yet, such
   * as a redacted push the inbox could not resolve. It does not claim the id:
   * the real presentation for the same id still shows, and replaces this one
   * in place instead of being dropped as its duplicate.
   */
  provisional?: boolean
  /**
   * The inbox row this presentation stands for, when it has one. With it the
   * drawer entry is server-backed: a later list reconciles it (keeping it only
   * while that list predates its arrival) and reading it syncs to the server.
   * Without it, a stand-in entry is local, so it outlives a dismissal made on
   * another device and its read never leaves this one.
   */
  serverId?: string
}

/**
 * Whether a realtime `notification` frame should also pop up as a foreground
 * alert. File shares and friend requests have their own presentation, and an
 * Billing lifecycle events are presented by the app-wide notification handler,
 * which also respects their read state when no chat feed is mounted. An
 * `error` entry never pops up: the device where the error happened already
 * showed its toast, and the person's other devices should gain a drawer entry,
 * not an alert about something they were not doing.
 */
export function socketNotificationPresentsInForeground(type: string): boolean {
  return ![
    "file_shared",
    "friend_request",
    "error",
    "billing_low_balance",
    "auto_topup_started",
    "auto_topup_succeeded",
    "auto_topup_needs_attention",
  ].includes(type)
}

const presentedIDs = new Set<string>()
const presentedOrder: string[] = []
/** Ids showing stand-in copy only; see `provisional`. */
const provisionalIDs = new Set<string>()
const provisionalOrder: string[] = []

const remember = (id: string): boolean => {
  if (!id || presentedIDs.has(id)) return false
  presentedIDs.add(id)
  presentedOrder.push(id)
  if (presentedOrder.length > 500) {
    const oldest = presentedOrder.shift()
    if (oldest) presentedIDs.delete(oldest)
  }
  return true
}

const rememberProvisional = (id: string): boolean => {
  if (!id || presentedIDs.has(id) || provisionalIDs.has(id)) return false
  provisionalIDs.add(id)
  provisionalOrder.push(id)
  if (provisionalOrder.length > 500) {
    const oldest = provisionalOrder.shift()
    if (oldest) provisionalIDs.delete(oldest)
  }
  return true
}

/**
 * Native lifecycle truth shared by the FCM and WebSocket paths. A socket frame
 * can still arrive while a Capacitor app is backgrounded; leave its id
 * unconsumed so a foreground redelivery can render when no OS push existed.
 * Call suppressForegroundNotification explicitly when native delivery is
 * known to have shown the notification.
 */
export function setNativeNotificationAppActive(isActive: boolean): void {
  setNotificationAppActive(isActive)
}

export function suppressForegroundNotification(id: string): void {
  remember(id)
  suppressNotificationPeek(`srv:${id}`)
}

export function presentForegroundNotification(
  notification: ForegroundNotificationPresentation
): boolean {
  if (!nativeNotificationAppIsActive()) return false
  if (notification.provisional) {
    if (!rememberProvisional(notification.id)) return false
  } else if (!remember(notification.id)) return false
  // The real content for an id showing stand-in copy replaces that copy
  // rather than deferring to it as an existing entry's text.
  const upgrading =
    !notification.provisional && provisionalIDs.delete(notification.id)
  const id = `srv:${notification.id}`
  const existing = getNotification(id)
  const kept = upgrading ? undefined : existing
  const body = notification.body
    ? plainText(notification.body, TOAST_BODY_MAX) ||
      notification.body.trim().slice(0, TOAST_BODY_MAX)
    : ""
  // Consume witnessed deliveries too: an FCM/socket duplicate must not become
  // a new alert just because the user navigated away between deliveries.
  if (
    isViewedTurnCompletion(
      notification.kind,
      notification.graphId ?? "",
      notification.sessionId ?? ""
    )
  ) {
    // This was the last delivery that could replace the stand-in copy, so
    // correct the drawer entry. Its thread is on screen, so naming that thread
    // makes the store record it as seen, with no new alert.
    if (upgrading && existing) {
      upsertNotification({
        ...existing,
        kind: kindFromServerKind(notification.kind),
        serverKind: notification.kind,
        threadKey: `${notification.graphId ?? ""}:${notification.sessionId}`,
        // Where tapping the entry goes. Only a reply opens a conversation.
        thread:
          notification.kind === "turn_completed" && notification.sessionId
            ? {
                graphId: notification.graphId ?? "",
                sessionId: notification.sessionId,
              }
            : existing.thread,
        title: notification.title,
        body,
      })
    }
    return false
  }

  const hasAction = !!notification.actionLabel && !!notification.onAction
  if (hasAction) {
    setNotificationRuntime(id, {
      actions: { open: () => notification.onAction?.() },
    })
  }
  const serverId = existing?.serverId ?? notification.serverId
  upsertNotification({
    ...existing,
    id,
    ...(serverId ? { serverId } : {}),
    kind: kept?.kind ?? kindFromServerKind(notification.kind),
    serverKind: notification.kind,
    title: kept?.title ?? notification.title,
    body: kept?.body ?? body,
    timestamp: existing?.timestamp ?? Date.now(),
    severity: notification.severity ?? existing?.severity ?? "info",
    feedback: {
      status:
        notification.severity === "critical"
          ? "error"
          : notification.severity === "warning"
            ? "warning"
            : "info",
      retention: "history",
      duration: notification.duration ?? 8000,
      dismissible: true,
      actions: hasAction
        ? [{ id: "open", label: notification.actionLabel!, role: "primary" }]
        : kept?.feedback?.actions,
    },
  })
  enqueueNotificationPeek(id)
  return true
}

/** Test-only reset. */
export function resetForegroundNotificationsForTest(): void {
  presentedIDs.clear()
  presentedOrder.splice(0)
  provisionalIDs.clear()
  provisionalOrder.splice(0)
  setNotificationAppActive(true)
}

onNotificationScopeReset(resetForegroundNotificationsForTest)
