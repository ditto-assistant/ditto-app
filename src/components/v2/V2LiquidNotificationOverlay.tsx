import {
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  Show,
} from "solid-js"
import { Bell } from "lucide-solid"
import { V2Icon } from "@/components/v2/V2Brand"
import { msg, useT } from "@/i18n"
import {
  activityIslandNotifications,
  dismissActivityIslandNotification,
  liquidActivityIslandAlertsEnabled,
} from "@/lib/activityIslandNotifications"
import type { ActivityIslandPresentationMode } from "@/lib/activityIslandDevice"
import { getActivityIslandDeviceContext } from "@/lib/activityIslandDevice"

const NOTIFICATION_VISIBLE_MS = 8_000
const LIQUID_GROW_MS = 2_000
// Preserve the Working island's 122px neck and shoulder curve. Notifications
// extend only the outer width and lower depth so both states share one profile.
const COMPACT_NOTIFICATION_INK_PATH =
  "M27 0C27 9 0 12 0 26C0 35.4 7.6 43 17 43H159C168.4 43 176 35.4 176 26C176 12 149 9 149 0Z"
const LIQUID_SHOULDER_BODY_PATH = "M50 24C77.6 24 100 13.3 100 0V28H50Z"
const LIQUID_SHOULDER_OUTLINE_PATH = "M50 24C77.6 24 100 13.3 100 0"

type LiquidNotificationPhase = "growing" | "preview" | "expanded"

interface V2LiquidNotificationOverlayProps {
  presentationMode: ActivityIslandPresentationMode
}

export function activityIslandNotificationPreviewLabel(kind: string): string {
  switch (kind) {
    case "file_shared":
      return "File shared"
    case "friend_request":
      return "Friend request"
    case "friend_accepted":
      return "Friend accepted"
    case "agent_job_completed":
      return "Task completed"
    case "agent_job_failed":
      return "Task failed"
    case "turn_completed":
      return "Reply ready"
    case "workflow_run_finished":
      return "Workflow finished"
    case "workflow_draft_ready":
      return "Workflow draft ready"
    case "workflow_needs_you":
      return "Workflow needs you"
    case "graph_transfer_requested":
      return "Graph transfer"
    case "folder_merge_suggested":
    case "memory_merge_pending":
      return "Merge suggested"
    default:
      return "Ditto update"
  }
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
  const t = useT()
  const [autoDismissPaused, setAutoDismissPaused] = createSignal(false)
  const [phase, setPhase] = createSignal<LiquidNotificationPhase>("growing")
  let autoDismissTimeout: number | undefined
  let notificationRef: HTMLElement | undefined
  const setNotificationRef = (element: HTMLElement): void => {
    notificationRef = element
  }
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

  createEffect(() => {
    if (phase() !== "expanded" || !visibleNotification()) return

    const dismissFromOutside = (event: PointerEvent): void => {
      const target = event.target
      if (target instanceof Node && notificationRef?.contains(target)) return
      dismissNotification()
    }

    document.addEventListener("pointerdown", dismissFromOutside)
    onCleanup(() =>
      document.removeEventListener("pointerdown", dismissFromOutside)
    )
  })

  return (
    <Show when={visibleNotification()}>
      {(notification) => (
        <section
          ref={setNotificationRef}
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
          <Show when={props.presentationMode === "physical"}>
            <V2IslandLiquidShoulders
              presentationMode={props.presentationMode}
            />
            <svg
              class="v2-island-notification-compact-ink"
              viewBox="0 0 176 43"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <path d={COMPACT_NOTIFICATION_INK_PATH} />
            </svg>
          </Show>
          <Show
            when={phase() === "expanded"}
            fallback={
              <button
                type="button"
                class="v2-island-notification-preview"
                aria-label={`Open notification: ${activityIslandNotificationPreviewLabel(notification().kind)}`}
                aria-expanded="false"
                aria-controls="v2-island-notification-detail"
                onClick={openNotification}
              >
                <span
                  class="v2-island-mark v2-island-notification-mark"
                  aria-hidden="true"
                >
                  <Bell />
                </span>
                <span class="v2-island-summary">
                  {activityIslandNotificationPreviewLabel(notification().kind)}
                </span>
                <span class="v2-island-live-dot" aria-hidden="true" />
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
                  aria-label={t(msg("Dismiss notification"))}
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
          <Show
            when={
              props.presentationMode === "software" && phase() !== "expanded"
            }
          >
            <button
              type="button"
              class="v2-island-notification-close v2-island-notification-preview-close"
              aria-label={t(msg("Dismiss notification"))}
              onClick={dismissNotification}
            >
              <V2Icon name="close" />
            </button>
          </Show>
        </section>
      )}
    </Show>
  )
}
