import { toast } from "sonner-solid"
import {
  enqueueActivityIslandNotification,
  liquidActivityIslandAlertsEnabled,
} from "@/lib/activityIslandNotifications"
import { isNativeIOSPlatform, isNativePlatform } from "@/lib/platform"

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
}

const presentedIDs = new Set<string>()
const presentedOrder: string[] = []
// The first native shell mount starts in the foreground. After cleanup, a
// remount waits for the controller's authoritative Capacitor lifecycle read.
let nativeAppActive = true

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
  nativeAppActive = isActive
}

export function suppressForegroundNotification(id: string): void {
  remember(id)
}

export function presentForegroundNotification(
  notification: ForegroundNotificationPresentation
): boolean {
  if (isNativePlatform() && !nativeAppActive) return false
  if (!remember(notification.id)) return false

  if (
    notification.preferLiquid !== false &&
    isNativeIOSPlatform() &&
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
  nativeAppActive = true
}
