import {
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { useRunningJobCount } from "@/hooks/useAgentJobs"
import { FLAG_GEN_UI } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  activityIslandNotifications,
  dismissActivityIslandNotification,
  liquidActivityIslandAlertsEnabled,
} from "@/lib/activityIslandNotifications"
import { getActivityIslandDeviceContext } from "@/lib/activityIslandDevice"
import { V2Icon } from "@/components/v2/V2Brand"
import {
  toggleV2CardSurface,
  v2CardAttentionCount,
  v2CardSurfaceView,
} from "@/components/v2/v2CardSurfaceState"

const NOTIFICATION_VISIBLE_MS = 8_000

const surfaceNames = {
  "agent-tasks": "Tasks",
  chat: "Chat",
  files: "Files",
  friends: "Friends",
  memories: "Memories",
  "new-chat": "Chats",
  search: "Search",
  settings: "Account",
} as const

export default function V2ActivityIsland() {
  const [expanded, setExpanded] = createSignal(false)
  const [autoDismissPaused, setAutoDismissPaused] = createSignal(false)
  const { count: runningJobCount } = useRunningJobCount()
  const genUIEnabled = useFeature(FLAG_GEN_UI)
  const surfaces = useSurfaceCoordinator()
  const deviceContext = getActivityIslandDeviceContext()
  const visibleNotification = createMemo(() => {
    if (
      expanded() ||
      deviceContext.runtime !== "native-ios" ||
      !liquidActivityIslandAlertsEnabled()
    ) {
      return undefined
    }
    return activityIslandNotifications()[0]
  })
  const hasCardAttention = () =>
    !visibleNotification() && genUIEnabled() && v2CardAttentionCount() > 0
  const cardsActive = () =>
    hasCardAttention() && v2CardSurfaceView() === "cards"
  let rootRef: HTMLDivElement | undefined
  const setRootRef = (element: HTMLDivElement): void => {
    rootRef = element
  }

  const context = createMemo(() => {
    const count = runningJobCount()
    if (count > 0) {
      return {
        kicker: "Background work",
        title: `${count} ${count === 1 ? "task" : "tasks"} running`,
        detail: "Ditto is continuing the work without displacing this screen.",
        action: "Open tasks",
        live: "Live",
      }
    }

    const surface = surfaceNames[mainSurface()]
    return {
      kicker: "Ready",
      title: `${surface} is up to date`,
      detail: "Ditto will surface relevant work here when something changes.",
      action:
        mainSurface() === "new-chat" ? "Message Ditto" : `Stay in ${surface}`,
      live: "Ready",
    }
  })

  const runAction = (): void => {
    if (runningJobCount() > 0) {
      surfaces.openAgentTasks()
    } else if (mainSurface() === "new-chat") {
      surfaces.openMainAgent()
    }
    setExpanded(false)
  }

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

  onMount(() => {
    const handlePointerDown = (event: PointerEvent): void => {
      if (expanded() && rootRef && !rootRef.contains(event.target as Node)) {
        setExpanded(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && expanded()) setExpanded(false)
    }
    document.addEventListener("pointerdown", handlePointerDown)
    document.addEventListener("keydown", handleKeyDown)
    onCleanup(() => {
      document.removeEventListener("pointerdown", handlePointerDown)
      document.removeEventListener("keydown", handleKeyDown)
    })
  })

  return (
    <div
      ref={setRootRef}
      class="v2-island-anchor"
      classList={{
        "is-expanded": expanded(),
        "is-notifying": Boolean(visibleNotification()),
      }}
      data-device-context={deviceContext.runtime}
      data-native-runtime={deviceContext.isNative ? "true" : "false"}
      data-safe-area-aware={deviceContext.safeAreaAware ? "true" : "false"}
      data-hardware-replica="false"
      onPointerEnter={() => setAutoDismissPaused(true)}
      onPointerLeave={() => setAutoDismissPaused(false)}
      onFocusIn={() => setAutoDismissPaused(true)}
      onFocusOut={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setAutoDismissPaused(false)
        }
      }}
    >
      <button
        type="button"
        class="v2-island-toggle"
        classList={{ "is-cards-active": cardsActive() }}
        aria-expanded={hasCardAttention() ? cardsActive() : expanded()}
        aria-controls={
          hasCardAttention() ? "v2-attention-card-surface" : "v2-island-panel"
        }
        aria-label={
          visibleNotification()
            ? visibleNotification()?.onAction
              ? `Open notification: ${visibleNotification()?.title}`
              : "Dismiss notification"
            : hasCardAttention()
              ? cardsActive()
                ? "Show chat"
                : `Show ${v2CardAttentionCount()} ${v2CardAttentionCount() === 1 ? "card" : "cards"} needing attention`
              : expanded()
                ? "Close Ditto activity"
                : "Open Ditto activity"
        }
        onClick={() => {
          if (visibleNotification()) {
            runNotificationAction()
            return
          }
          if (hasCardAttention()) {
            setExpanded(false)
            toggleV2CardSurface()
            return
          }
          setExpanded((value) => !value)
        }}
      >
        <span class="v2-island-mark" aria-hidden="true">
          <V2Icon name={visibleNotification() ? "bell" : "bolt"} />
        </span>
        <span class="v2-island-summary">
          {visibleNotification()?.title ??
            (hasCardAttention()
              ? "@ditto"
              : runningJobCount() > 0
                ? `${runningJobCount()} active`
                : "@ditto")}
        </span>
        <Show when={hasCardAttention()}>
          <span class="v2-island-card-count" aria-hidden="true">
            {v2CardAttentionCount()}
          </span>
        </Show>
        <Show when={runningJobCount() > 0 && !hasCardAttention()}>
          <span class="v2-island-live-dot" aria-hidden="true" />
        </Show>
      </button>

      <Show when={visibleNotification()}>
        {(notification) => (
          <section
            class="v2-island-notification"
            role="status"
            aria-live="polite"
            aria-atomic="true"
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

      <section
        id="v2-island-panel"
        class="v2-island-panel"
        aria-hidden={!expanded() || hasCardAttention()}
        inert={!expanded() || hasCardAttention() ? true : undefined}
        aria-live="polite"
      >
        <div class="v2-island-panel-heading">
          <span>
            <small>{context().kicker}</small>
            <strong>{context().title}</strong>
          </span>
          <b>{context().live}</b>
        </div>
        <p>{context().detail}</p>
        <button type="button" class="v2-island-action" onClick={runAction}>
          <span>{context().action}</span>
          <V2Icon name="forward" />
        </button>
      </section>
    </div>
  )
}
