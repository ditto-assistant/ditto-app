import {
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  Show,
} from "solid-js"
import { V2Icon } from "@/components/v2/V2Brand"
import {
  activityIslandNotifications,
  dismissActivityIslandNotification,
  liquidActivityIslandAlertsEnabled,
} from "@/lib/activityIslandNotifications"
import type { ActivityIslandPresentationMode } from "@/lib/activityIslandDevice"
import { getActivityIslandDeviceContext } from "@/lib/activityIslandDevice"

const NOTIFICATION_VISIBLE_MS = 8_000

interface V2LiquidNotificationOverlayProps {
  presentationMode: ActivityIslandPresentationMode
}

export default function V2LiquidNotificationOverlay(
  props: V2LiquidNotificationOverlayProps
) {
  const [autoDismissPaused, setAutoDismissPaused] = createSignal(false)
  const deviceContext = getActivityIslandDeviceContext()
  const visibleNotification = createMemo(() => {
    if (
      props.presentationMode === "resolving" ||
      deviceContext.runtime !== "native-ios" ||
      !liquidActivityIslandAlertsEnabled()
    ) {
      return undefined
    }
    return activityIslandNotifications()[0]
  })

  const dismissNotification = (): void => {
    const notification = visibleNotification()
    if (notification) dismissActivityIslandNotification(notification.id)
  }

  const runNotificationAction = (): void => {
    const notification = visibleNotification()
    if (!notification) return
    dismissActivityIslandNotification(notification.id)
    notification.onAction?.()
  }

  createEffect(
    on(
      () => [visibleNotification()?.id, autoDismissPaused()] as const,
      ([notificationID, paused]) => {
        if (!notificationID || paused) return
        const timeout = window.setTimeout(() => {
          dismissActivityIslandNotification(notificationID)
        }, NOTIFICATION_VISIBLE_MS)
        onCleanup(() => window.clearTimeout(timeout))
      }
    )
  )

  return (
    <Show when={visibleNotification()}>
      {(notification) => (
        <section
          class="v2-island-notification"
          data-island-presentation={props.presentationMode}
          role="status"
          aria-live="polite"
          aria-atomic="true"
          onPointerEnter={() => setAutoDismissPaused(true)}
          onPointerLeave={() => setAutoDismissPaused(false)}
          onFocusIn={() => setAutoDismissPaused(true)}
          onFocusOut={(event) => {
            if (
              !event.currentTarget.contains(event.relatedTarget as Node | null)
            ) {
              setAutoDismissPaused(false)
            }
          }}
        >
          <span class="v2-island-liquid-neck" aria-hidden="true" />
          <div class="v2-island-notification-heading">
            <span>
              <small>{notification().eyebrow}</small>
              <strong>{notification().title}</strong>
            </span>
            <button
              type="button"
              class="v2-island-notification-close"
              aria-label="Dismiss notification"
              onClick={dismissNotification}
            >
              <V2Icon name="close" />
            </button>
          </div>
          <p>{notification().body}</p>
          <Show when={notification().actionLabel}>
            <button
              type="button"
              class="v2-island-notification-action"
              onClick={runNotificationAction}
            >
              <span>{notification().actionLabel}</span>
              <V2Icon name="forward" />
            </button>
          </Show>
        </section>
      )}
    </Show>
  )
}
