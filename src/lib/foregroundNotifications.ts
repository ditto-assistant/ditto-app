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
// A mounted native shell starts in the foreground. The controller narrows this
// from Capacitor lifecycle state and explicitly re-arms it on every remount.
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
 * can still arrive while a Capacitor app is backgrounded; remembering it but
 * refusing to render it prevents a stale in-app toast from appearing beside
 * the OS notification when the user returns.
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
  if (!remember(notification.id)) return false
  if (isNativePlatform() && !nativeAppActive) return false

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
