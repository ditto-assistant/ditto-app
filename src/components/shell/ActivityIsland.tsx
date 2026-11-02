import {
  createEffect,
  createSignal,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import { Bell } from "lucide-solid"
import { FLAG_GEN_UI, FLAG_NOTIFICATIONS } from "@/api/features"
import { BrandIcon } from "@/components/shell/Brand"
import {
  notificationList,
  notificationPeek,
  notificationsPopoverOpen,
  toggleNotificationsPopover,
  unreadNotificationCount,
} from "@/components/notifications/notificationList"
import { useRunningJobCount } from "@/hooks/useAgentJobs"
import { useFeature } from "@/hooks/useFeatures"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  activityIslandPresentationMode,
  getActivityIslandDeviceContext,
} from "@/lib/activityIslandDevice"

const COMPACT_TASK_INK_PATH =
  "M19 0C19 8 0 10 0 22C0 30.3 6.7 37 15 37H145C153.3 37 160 30.3 160 22C160 10 141 8 141 0Z"
const EXPANDED_TASK_INK_PATH =
  "M85 0C85 15 73 22 56 26C43 28 29 28 20 28C9 28 0 37 0 48V126C0 139.3 10.7 150 24 150H268C281.3 150 292 139.3 292 126V48C292 37 283 28 272 28C263 28 249 28 236 26C219 22 207 15 207 0Z"

/**
 * The top-right control is the notification bell (Aug 28 redesign — it was
 * the swipe-deck toggle). Native iOS also shows ongoing task activity by the
 * physical island; notification feedback is owned by the shared top drawer.
 */
export default function ActivityIsland() {
  const [expanded, setExpanded] = createSignal(false)
  const [freshNotification, setFreshNotification] = createSignal(false)
  const { count: runningJobCount } = useRunningJobCount()
  const genUIEnabled = useFeature(FLAG_GEN_UI)
  const notificationsEnabled = useFeature(FLAG_NOTIFICATIONS)
  const surfaces = useSurfaceCoordinator()
  const deviceContext = getActivityIslandDeviceContext()
  const presentationMode = activityIslandPresentationMode
  const hasPendingAppUpdate = () =>
    notificationList().some((entry) => entry.action === "apply_update")
  const visible = () =>
    genUIEnabled() ||
    notificationsEnabled() ||
    hasPendingAppUpdate() ||
    notificationList().length > 0
  const unread = () => (visible() ? unreadNotificationCount() : 0)
  const hasPhysicalActivity = () =>
    presentationMode() === "physical" && runningJobCount() > 0
  let rootRef: HTMLDivElement | undefined
  let bellRingTimeout: number | undefined
  const setRootRef = (element: HTMLDivElement): void => {
    rootRef = element
  }

  createEffect(
    () => {
      const entry = notificationPeek()
      return entry?.feedback?.retention === "transient" ? undefined : entry?.id
    },
    (id) => {
      if (!id) return
      setFreshNotification(true)
      if (bellRingTimeout !== undefined) window.clearTimeout(bellRingTimeout)
      bellRingTimeout = window.setTimeout(() => {
        setFreshNotification(false)
        bellRingTimeout = undefined
      }, 520)
    }
  )
  createEffect(unreadNotificationCount, (count, previousCount) => {
    const arrived = previousCount !== undefined && count > previousCount
    if (!arrived) return

    setFreshNotification(true)
    if (bellRingTimeout !== undefined) window.clearTimeout(bellRingTimeout)
    bellRingTimeout = window.setTimeout(() => {
      bellRingTimeout = undefined
      setFreshNotification(false)
    }, 520)
  })
  onCleanup(() => {
    if (bellRingTimeout !== undefined) window.clearTimeout(bellRingTimeout)
  })

  const taskContext = () => {
    const count = runningJobCount()
    return {
      title: `${count} ${count === 1 ? "task" : "tasks"} running`,
      detail: "Ditto is continuing the work without displacing this screen.",
      action: "Open tasks",
    }
  }

  const runAction = (): void => {
    surfaces.openAgentTasks()
    setExpanded(false)
  }

  onSettled(() => {
    const handlePointerDown = (event: PointerEvent): void => {
      if (expanded() && rootRef && !rootRef.contains(event.target as Node)) {
        setExpanded(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (
        event.key === "Escape" &&
        expanded() &&
        !event.isComposing &&
        !event.defaultPrevented
      ) {
        event.preventDefault()
        setExpanded(false)
        queueMicrotask(() =>
          rootRef
            ?.querySelector<HTMLElement>(".island-task-preview")
            ?.focus({ preventScroll: true })
        )
      }
    }
    document.addEventListener("pointerdown", handlePointerDown)
    document.addEventListener("keydown", handleKeyDown)
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown)
      document.removeEventListener("keydown", handleKeyDown)
    }
  })

  return (
    <div
      ref={setRootRef}
      class={[
        "card-indicator-anchor island-anchor",
        {
          "is-physical": presentationMode() === "physical",
          "is-software": presentationMode() === "software",
          "is-resolving": presentationMode() === "resolving",
          "has-notification-control": visible(),
          "has-notification-drawer": visible() && notificationsPopoverOpen(),
          "has-foreground-activity": hasPhysicalActivity(),
          "has-fresh-notification": freshNotification(),
        },
      ]}
      data-device-context={deviceContext.runtime}
      data-native-runtime={deviceContext.isNative ? "true" : "false"}
      data-safe-area-aware={deviceContext.safeAreaAware ? "true" : "false"}
      data-island-presentation={presentationMode()}
    >
      <Show when={visible()}>
        <button
          type="button"
          class={[
            "card-indicator-toggle",
            {
              "has-count": unread() > 0,
              "is-active": notificationsPopoverOpen(),
            },
          ]}
          aria-expanded={notificationsPopoverOpen() ? "true" : "false"}
          aria-haspopup="dialog"
          aria-controls="header-notifications-drawer"
          aria-label={
            unread() > 0 ? `Notifications, ${unread()} unread` : "Notifications"
          }
          onClick={() => toggleNotificationsPopover()}
        >
          <Bell size={24} strokeWidth={1.5} aria-hidden="true" />
          <Show when={unread() > 0}>
            <span class="card-indicator-count" aria-hidden="true">
              {unread()}
            </span>
          </Show>
        </button>
      </Show>

      <Show when={hasPhysicalActivity()}>
        <section
          class={["island-task-activity", { "is-expanded": expanded() }]}
          data-island-presentation="physical"
          aria-live="polite"
        >
          <svg
            class="island-task-compact-ink"
            viewBox="0 0 160 37"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path d={COMPACT_TASK_INK_PATH} />
          </svg>
          <svg
            class="island-task-expanded-ink"
            viewBox="0 0 292 150"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path d={EXPANDED_TASK_INK_PATH} />
          </svg>
          <Show
            when={expanded()}
            fallback={
              <button
                type="button"
                class="island-task-preview"
                aria-label={`Open activity for ${runningJobCount()} ${runningJobCount() === 1 ? "running task" : "running tasks"}`}
                aria-expanded="false"
                aria-controls="island-task-detail"
                onClick={() => {
                  setExpanded(true)
                  queueMicrotask(() =>
                    rootRef
                      ?.querySelector<HTMLElement>(".island-action")
                      ?.focus({ preventScroll: true })
                  )
                }}
              >
                <span class="island-mark" aria-hidden="true">
                  <BrandIcon name="bolt" />
                </span>
                <span class="island-summary">
                  {runningJobCount() === 1
                    ? "Working"
                    : `${runningJobCount()} working`}
                </span>
                <span class="island-live-dot" aria-hidden="true" />
              </button>
            }
          >
            <div
              id="island-task-detail"
              class="island-task-detail"
              role="region"
              aria-label="Running task activity"
            >
              <strong class="island-task-title">{taskContext().title}</strong>
              <p>{taskContext().detail}</p>
              <button type="button" class="island-action" onClick={runAction}>
                <span>{taskContext().action}</span>
                <BrandIcon name="forward" />
              </button>
            </div>
          </Show>
        </section>
      </Show>
    </div>
  )
}
