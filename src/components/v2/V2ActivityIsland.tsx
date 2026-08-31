import { Show } from "solid-js"
import { Bell } from "lucide-solid"
import { FLAG_GEN_UI, FLAG_NOTIFICATIONS } from "@/api/features"
import V2LiquidNotificationOverlay from "@/components/v2/V2LiquidNotificationOverlay"
import { V2NotificationsPopover } from "@/components/v2/V2NotificationsPanel"
import {
  toggleV2NotificationsPopover,
  v2NotificationsPopoverOpen,
  v2UnreadNotificationCount,
} from "@/components/v2/v2Notifications"
import { useFeature } from "@/hooks/useFeatures"
import {
  activityIslandNotifications,
  liquidActivityIslandAlertsEnabled,
} from "@/lib/activityIslandNotifications"
import {
  activityIslandPresentationMode,
  getActivityIslandDeviceContext,
} from "@/lib/activityIslandDevice"

/**
 * The top-right control is the notification bell (Aug 28 redesign — it was
 * the swipe-deck toggle). Native iOS can also grow a transient liquid alert
 * from the software or physical island without replacing the durable inbox.
 */
export default function V2ActivityIsland() {
  const genUIEnabled = useFeature(FLAG_GEN_UI)
  const notificationsEnabled = useFeature(FLAG_NOTIFICATIONS)
  const deviceContext = getActivityIslandDeviceContext()
  const presentationMode = activityIslandPresentationMode
  const visible = () => genUIEnabled() || notificationsEnabled()
  const unread = () => (visible() ? v2UnreadNotificationCount() : 0)
  const hasLiquidNotification = () =>
    presentationMode() !== "resolving" &&
    deviceContext.runtime === "native-ios" &&
    liquidActivityIslandAlertsEnabled() &&
    activityIslandNotifications().length > 0

  return (
    <div
      class="v2-card-indicator-anchor v2-island-anchor"
      classList={{
        "is-physical": presentationMode() === "physical",
        "is-software": presentationMode() === "software",
        "is-resolving": presentationMode() === "resolving",
        "has-liquid-notification": hasLiquidNotification(),
      }}
      data-device-context={deviceContext.runtime}
      data-native-runtime={deviceContext.isNative ? "true" : "false"}
      data-safe-area-aware={deviceContext.safeAreaAware ? "true" : "false"}
      data-island-presentation={presentationMode()}
    >
      <Show when={visible() && presentationMode() === "software"}>
        <button
          type="button"
          class="v2-card-indicator-toggle"
          classList={{
            "has-count": unread() > 0,
            "is-active": v2NotificationsPopoverOpen(),
          }}
          aria-expanded={v2NotificationsPopoverOpen()}
          aria-haspopup="dialog"
          aria-label={
            unread() > 0 ? `Notifications, ${unread()} unread` : "Notifications"
          }
          onClick={() => toggleV2NotificationsPopover()}
        >
          <Bell aria-hidden="true" />
          <Show when={unread() > 0}>
            <span class="v2-card-indicator-count" aria-hidden="true">
              {unread()}
            </span>
          </Show>
        </button>
        <V2NotificationsPopover />
      </Show>

      <V2LiquidNotificationOverlay presentationMode={presentationMode()} />
    </div>
  )
}
