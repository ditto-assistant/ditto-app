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
const LIQUID_GROW_MS = 2_000
const LIQUID_SHOULDER_BODY_PATH = "M50 24C77.6 24 100 13.3 100 0V28H50Z"
const LIQUID_SHOULDER_OUTLINE_PATH = "M50 24C77.6 24 100 13.3 100 0"

type LiquidNotificationPhase = "growing" | "preview" | "expanded"

interface V2LiquidNotificationOverlayProps {
  presentationMode: ActivityIslandPresentationMode
}

export function V2IslandLiquidShoulders(
  props: Pick<V2LiquidNotificationOverlayProps, "presentationMode">
) {
  return (
    <span class="v2-island-liquid-shoulders" aria-hidden="true">
      <svg
        class="v2-island-liquid-shoulder is-left"
        viewBox="0 0 100 28"
        preserveAspectRatio="none"
      >
        <path
          class="v2-island-liquid-shoulder-body"
          d={LIQUID_SHOULDER_BODY_PATH}
        />
        <path
          class="v2-island-liquid-shoulder-outline"
          d={LIQUID_SHOULDER_OUTLINE_PATH}
        />
      </svg>
      <Show when={props.presentationMode === "physical"}>
        <span class="v2-island-physical-bridge" />
      </Show>
      <svg
        class="v2-island-liquid-shoulder is-right"
        viewBox="0 0 100 28"
        preserveAspectRatio="none"
      >
        <g transform="translate(100 0) scale(-1 1)">
          <path
            class="v2-island-liquid-shoulder-body"
            d={LIQUID_SHOULDER_BODY_PATH}
          />
          <path
            class="v2-island-liquid-shoulder-outline"
            d={LIQUID_SHOULDER_OUTLINE_PATH}
          />
        </g>
      </svg>
    </span>
  )
}

export default function V2LiquidNotificationOverlay(
  props: V2LiquidNotificationOverlayProps
) {
  const [autoDismissPaused, setAutoDismissPaused] = createSignal(false)
  const [phase, setPhase] = createSignal<LiquidNotificationPhase>("growing")
  let autoDismissTimeout: number | undefined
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

  const clearAutoDismissTimeout = (): void => {
    if (autoDismissTimeout === undefined) return
    window.clearTimeout(autoDismissTimeout)
    autoDismissTimeout = undefined
  }

  const dismissNotification = (): void => {
    clearAutoDismissTimeout()
    const notification = visibleNotification()
    if (notification) dismissActivityIslandNotification(notification.id)
  }

  const openNotification = (): void => {
    clearAutoDismissTimeout()
    setPhase("expanded")
  }

  const runNotificationAction = (): void => {
    const notification = visibleNotification()
    if (!notification) return
    clearAutoDismissTimeout()
    dismissActivityIslandNotification(notification.id)
    notification.onAction?.()
  }

  createEffect(
    on(
      () => visibleNotification()?.id,
      (notificationID) => {
        setPhase("growing")
        setAutoDismissPaused(false)
        if (!notificationID) return
        const timeout = window.setTimeout(() => {
          setPhase((current) => (current === "growing" ? "preview" : current))
        }, LIQUID_GROW_MS)
        onCleanup(() => window.clearTimeout(timeout))
      }
    )
  )

  createEffect(
    on(
      [() => visibleNotification()?.id, autoDismissPaused],
      ([notificationID, paused]) => {
        clearAutoDismissTimeout()
        if (!notificationID || phase() === "expanded" || paused) return
        autoDismissTimeout = window.setTimeout(() => {
          autoDismissTimeout = undefined
          dismissActivityIslandNotification(notificationID)
        }, NOTIFICATION_VISIBLE_MS)
        onCleanup(clearAutoDismissTimeout)
      }
    )
  )

  return (
    <Show when={visibleNotification()}>
      {(notification) => (
        <section
          class="v2-island-notification"
          data-island-presentation={props.presentationMode}
          data-island-phase={phase()}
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
          <V2IslandLiquidShoulders presentationMode={props.presentationMode} />
          <Show
            when={phase() === "expanded"}
            fallback={
              <button
                type="button"
                class="v2-island-notification-preview"
                aria-label={`Open notification from ${notification().eyebrow}: ${notification().title}. ${notification().body}`}
                aria-expanded="false"
                aria-controls="v2-island-notification-detail"
                onClick={openNotification}
              >
                <span class="v2-island-notification-preview-copy">
                  <strong>{notification().title}</strong>
                  <span>{notification().body}</span>
                </span>
                <span class="v2-island-ripple-edge" aria-hidden="true">
                  <svg viewBox="0 0 280 18" preserveAspectRatio="none">
                    <path d="M0 0H280V3C266 3 259 14 244 11C229 8 221 16 205 12C189 8 180 17 164 12C147 7 138 18 121 12C105 7 94 16 78 11C62 6 52 15 35 10C18 6 12 8 0 5Z" />
                  </svg>
                </span>
              </button>
            }
          >
            <div
              id="v2-island-notification-detail"
              class="v2-island-notification-detail"
            >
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
            </div>
          </Show>
        </section>
      )}
    </Show>
  )
}
