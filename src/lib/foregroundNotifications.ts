import {
  enqueueV2NotificationPeek,
  getV2Notification,
  onV2NotificationScopeReset,
  setV2NotificationRuntime,
  suppressV2NotificationPeek,
  upsertV2Notification,
  v2KindFromServerKind,
} from "@/components/v2/v2Notifications"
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
  suppressV2NotificationPeek(`srv:${id}`)
}

export function presentForegroundNotification(
  notification: ForegroundNotificationPresentation
): boolean {
  if (!nativeNotificationAppIsActive()) return false
  if (!remember(notification.id)) return false
  // Consume witnessed deliveries too: an FCM/socket duplicate must not become
  // a new alert just because the user navigated away between deliveries.
  if (
    isViewedTurnCompletion(
      notification.kind,
      notification.graphId ?? "",
      notification.sessionId ?? ""
    )
  )
    return false

  const id = `srv:${notification.id}`
  const existing = getV2Notification(id)
  const body = notification.body
    ? plainText(notification.body, TOAST_BODY_MAX) ||
      notification.body.trim().slice(0, TOAST_BODY_MAX)
    : ""
  const hasAction = !!notification.actionLabel && !!notification.onAction
  if (hasAction) {
    setV2NotificationRuntime(id, {
      actions: { open: () => notification.onAction?.() },
    })
  }
  upsertV2Notification({
    ...existing,
    id,
    kind: existing?.kind ?? v2KindFromServerKind(notification.kind),
    serverKind: notification.kind,
    title: existing?.title ?? notification.title,
    body: existing?.body ?? body,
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
        : existing?.feedback?.actions,
    },
  })
  enqueueV2NotificationPeek(id)
  return true
}

/** Test-only reset. */
export function resetForegroundNotificationsForTest(): void {
  presentedIDs.clear()
  presentedOrder.splice(0)
  setNotificationAppActive(true)
}

onV2NotificationScopeReset(resetForegroundNotificationsForTest)
