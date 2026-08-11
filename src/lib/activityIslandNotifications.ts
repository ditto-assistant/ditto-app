import { createSignal } from "solid-js"

const LIQUID_ALERTS_STORAGE_KEY = "ditto.notifications.liquid-island"
const MAX_REMEMBERED_NOTIFICATION_IDS = 200

export interface ActivityIslandNotification {
  id: string
  kind: string
  eyebrow: string
  title: string
  body: string
  actionLabel?: string
  onAction?: () => void
}

const [activityIslandNotifications, setActivityIslandNotifications] =
  createSignal<ActivityIslandNotification[]>([])
const [liquidAlertsEnabled, setLiquidAlertsEnabledSignal] = createSignal(
  readLiquidAlertsEnabled()
)

const rememberedNotificationIDs = new Set<string>()
const rememberedNotificationIDOrder: string[] = []

function readLiquidAlertsEnabled(): boolean {
  if (typeof window === "undefined") return true
  try {
    return window.localStorage.getItem(LIQUID_ALERTS_STORAGE_KEY) !== "false"
  } catch {
    return true
  }
}

function rememberNotificationID(id: string): void {
  rememberedNotificationIDs.add(id)
  rememberedNotificationIDOrder.push(id)
  if (rememberedNotificationIDOrder.length <= MAX_REMEMBERED_NOTIFICATION_IDS)
    return

  const oldest = rememberedNotificationIDOrder.shift()
  if (oldest) rememberedNotificationIDs.delete(oldest)
}

export function enqueueActivityIslandNotification(
  notification: ActivityIslandNotification
): boolean {
  const id = notification.id.trim()
  if (!id || rememberedNotificationIDs.has(id)) return false

  rememberNotificationID(id)
  setActivityIslandNotifications((current) => [
    ...current,
    { ...notification, id },
  ])
  return true
}

export function dismissActivityIslandNotification(id: string): void {
  setActivityIslandNotifications((current) =>
    current.filter((notification) => notification.id !== id)
  )
}

export function liquidActivityIslandAlertsEnabled(): boolean {
  return liquidAlertsEnabled()
}

export function setLiquidActivityIslandAlertsEnabled(enabled: boolean): void {
  setLiquidAlertsEnabledSignal(enabled)
  if (!enabled) setActivityIslandNotifications([])
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(LIQUID_ALERTS_STORAGE_KEY, String(enabled))
  } catch {
    // The in-memory preference still applies when storage is unavailable.
  }
}

/** Test-only reset for this module-level notification coordinator. */
export function resetActivityIslandNotificationsForTests(): void {
  setActivityIslandNotifications([])
  rememberedNotificationIDs.clear()
  rememberedNotificationIDOrder.splice(0)
  setLiquidAlertsEnabledSignal(true)
}

export { activityIslandNotifications }
