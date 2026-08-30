import { Show } from "solid-js"
import { Bell } from "lucide-solid"
import { FLAG_GEN_UI, FLAG_NOTIFICATIONS } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import { V2NotificationsPopover } from "@/components/v2/V2NotificationsPanel"
import {
  toggleV2NotificationsPopover,
  v2NotificationsPopoverOpen,
  v2UnreadNotificationCount,
} from "@/components/v2/v2Notifications"

/**
 * The top-right control is the notification bell (Aug 28 redesign — it was
 * the swipe-deck toggle). Tap opens the flush-top popover; "View all" inside
 * it expands to the full-screen surface.
 */
export default function V2ActivityIsland() {
  const genUIEnabled = useFeature(FLAG_GEN_UI)
  const notificationsEnabled = useFeature(FLAG_NOTIFICATIONS)
  // The bell serves two independent features: Gen UI cards awaiting an answer,
  // and the durable inbox. Either one on is reason enough to show it; both off
  // and the header looks exactly as it does today.
  const visible = () => genUIEnabled() || notificationsEnabled()
  const unread = () => (visible() ? v2UnreadNotificationCount() : 0)

  return (
    <Show when={visible()}>
      <div class="v2-card-indicator-anchor">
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
      </div>
    </Show>
  )
}
