import { toast } from "sonner-solid"
import {
  enqueueActivityIslandNotification,
  liquidActivityIslandAlertsEnabled,
} from "@/lib/activityIslandNotifications"
import { activityIslandPresentationMode } from "@/lib/activityIslandDevice"
import { isNativeIOSPlatform } from "@/lib/platform"
import {
  isViewedTurnCompletion,
  nativeNotificationAppIsActive,
  setNotificationAppActive,
} from "@/lib/notificationPresence"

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
 * `error` entry never pops up: the device where the error happened already
 * showed its toast, and the person's other devices should gain a drawer entry,
 * not an alert about something they were not doing.
 */
export function socketNotificationPresentsInForeground(type: string): boolean {
  return type !== "file_shared" && type !== "friend_request" && type !== "error"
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

  if (
    notification.preferLiquid !== false &&
    isNativeIOSPlatform() &&
    activityIslandPresentationMode() === "physical" &&
    liquidActivityIslandAlertsEnabled()
  ) {
    enqueueActivityIslandNotification({
      ...notification,
      eyebrow: notification.eyebrow ?? "Ditto",
    })
    return true
  }

  const options = {
    id: notification.id,
    description: notification.body,
    action:
      notification.actionLabel && notification.onAction
        ? {
            label: notification.actionLabel,
            onClick: notification.onAction,
          }
        : undefined,
    duration: notification.duration ?? 10_000,
  }
  if (notification.severity === "critical") {
    toast.error(notification.title, options)
  } else if (notification.severity === "warning") {
    toast.warning(notification.title, options)
  } else {
    toast(notification.title, options)
  }
  return true
}

/** Test-only reset. */
export function resetForegroundNotificationsForTest(): void {
  presentedIDs.clear()
  presentedOrder.splice(0)
  setNotificationAppActive(true)
}
