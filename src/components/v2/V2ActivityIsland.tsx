import {
  batch,
  createEffect,
  createSignal,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { Bell } from "lucide-solid"
import { FLAG_GEN_UI, FLAG_NOTIFICATIONS } from "@/api/features"
import { V2Icon } from "@/components/v2/V2Brand"
import V2LiquidNotificationOverlay from "@/components/v2/V2LiquidNotificationOverlay"
import { V2NotificationsPopover } from "@/components/v2/V2NotificationsPanel"
import { showV2Cards } from "@/components/v2/v2CardSurfaceState"
import {
  toggleV2NotificationsPopover,
  v2NotificationsPopoverOpen,
  v2UnreadNotificationCount,
} from "@/components/v2/v2Notifications"
import { useRunningJobCount } from "@/hooks/useAgentJobs"
import { useFeature } from "@/hooks/useFeatures"
import { mainSurface, setMainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import {
  activityIslandNotifications,
  liquidActivityIslandAlertsEnabled,
} from "@/lib/activityIslandNotifications"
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
 * the swipe-deck toggle). Native iOS can also grow a transient liquid alert
 * from the software or physical island without replacing the durable inbox.
 */
export default function V2ActivityIsland() {
  const [expanded, setExpanded] = createSignal(false)
  const { count: runningJobCount } = useRunningJobCount()
  const genUIEnabled = useFeature(FLAG_GEN_UI)
  const notificationsEnabled = useFeature(FLAG_NOTIFICATIONS)
  const { activeThreadId, setActiveThreadId } = useThreads()
  const surfaces = useSurfaceCoordinator()
  const deviceContext = getActivityIslandDeviceContext()
  const presentationMode = activityIslandPresentationMode
  const visible = () => genUIEnabled() || notificationsEnabled()
  const unread = () => (visible() ? v2UnreadNotificationCount() : 0)
  const hasLiquidNotification = () =>
    presentationMode() !== "resolving" &&
    deviceContext.runtime === "native-ios" &&
    liquidActivityIslandAlertsEnabled() &&
    activityIslandNotifications().length > 0
  const hasPhysicalActivity = () =>
    presentationMode() === "physical" &&
    runningJobCount() > 0 &&
    !hasLiquidNotification()
  let rootRef: HTMLDivElement | undefined
  const setRootRef = (element: HTMLDivElement): void => {
    rootRef = element
  }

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

  const openAllNotifications = (): void => {
    // The full inbox occupies the shared card pane, which lives under the
    // chat branch of ChatFeed's surface switch. Capture the current surface
    // and thread first so Done can restore both, then move to that owning
    // branch atomically. Clearing the active thread is also load-bearing for
    // connector chats: their dedicated surface precedes the card pane in the
    // switch and would otherwise keep covering Notifications.
    batch(() => {
      showV2Cards({
        threadId: activeThreadId(),
        surface: mainSurface(),
      })
      setActiveThreadId(null)
      setMainSurface("chat")
    })
  }

  createEffect(() => {
    if (hasLiquidNotification()) setExpanded(false)
  })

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
      class="v2-card-indicator-anchor v2-island-anchor"
      classList={{
        "is-physical": presentationMode() === "physical",
        "is-software": presentationMode() === "software",
        "is-resolving": presentationMode() === "resolving",
        "has-notification-control": visible(),
        "has-liquid-notification": hasLiquidNotification(),
        "has-foreground-activity": hasPhysicalActivity(),
      }}
      data-device-context={deviceContext.runtime}
      data-native-runtime={deviceContext.isNative ? "true" : "false"}
      data-safe-area-aware={deviceContext.safeAreaAware ? "true" : "false"}
      data-island-presentation={presentationMode()}
    >
      <Show when={visible()}>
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
        <V2NotificationsPopover onViewAll={openAllNotifications} />
      </Show>

      <Show when={hasPhysicalActivity()}>
        <section
          class="v2-island-task-activity"
          classList={{ "is-expanded": expanded() }}
          data-island-presentation="physical"
          aria-live="polite"
        >
          <svg
            class="v2-island-task-compact-ink"
            viewBox="0 0 160 37"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path d={COMPACT_TASK_INK_PATH} />
          </svg>
          <svg
            class="v2-island-task-expanded-ink"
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
                class="v2-island-task-preview"
                aria-label={`Open activity for ${runningJobCount()} ${runningJobCount() === 1 ? "running task" : "running tasks"}`}
                aria-expanded="false"
                aria-controls="v2-island-task-detail"
                onClick={() => setExpanded(true)}
              >
                <span class="v2-island-mark" aria-hidden="true">
                  <V2Icon name="bolt" />
                </span>
                <span class="v2-island-summary">
                  {runningJobCount() === 1
                    ? "Working"
                    : `${runningJobCount()} working`}
                </span>
                <span class="v2-island-live-dot" aria-hidden="true" />
              </button>
            }
          >
            <div
              id="v2-island-task-detail"
              class="v2-island-task-detail"
              role="region"
              aria-label="Running task activity"
            >
              <strong class="v2-island-task-title">
                {taskContext().title}
              </strong>
              <p>{taskContext().detail}</p>
              <button
                type="button"
                class="v2-island-action"
                onClick={runAction}
              >
                <span>{taskContext().action}</span>
                <V2Icon name="forward" />
              </button>
            </div>
          </Show>
        </section>
      </Show>

      <V2LiquidNotificationOverlay presentationMode={presentationMode()} />
    </div>
  )
}
