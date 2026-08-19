import {
  createEffect,
  createMemo,
  createSignal,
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
  liquidActivityIslandAlertsEnabled,
} from "@/lib/activityIslandNotifications"
import {
  activityIslandPresentationMode,
  getActivityIslandDeviceContext,
} from "@/lib/activityIslandDevice"
import { V2Icon } from "@/components/v2/V2Brand"
import V2LiquidNotificationOverlay, {
  V2IslandLiquidShoulders,
} from "@/components/v2/V2LiquidNotificationOverlay"
import {
  toggleV2CardSurface,
  v2CardAttentionCount,
  v2CardSurfaceView,
} from "@/components/v2/v2CardSurfaceState"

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
  const { count: runningJobCount } = useRunningJobCount()
  const genUIEnabled = useFeature(FLAG_GEN_UI)
  const surfaces = useSurfaceCoordinator()
  const deviceContext = getActivityIslandDeviceContext()
  const presentationMode = activityIslandPresentationMode
  const showsSoftwareIsland = () => presentationMode() === "software"
  const hasLiquidNotification = () =>
    presentationMode() !== "resolving" &&
    deviceContext.runtime === "native-ios" &&
    liquidActivityIslandAlertsEnabled() &&
    activityIslandNotifications().length > 0
  const hasPhysicalActivity = () =>
    presentationMode() === "physical" &&
    runningJobCount() > 0 &&
    !hasLiquidNotification()
  const hasCardAttention = () =>
    showsSoftwareIsland() && genUIEnabled() && v2CardAttentionCount() > 0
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
      class="v2-island-anchor"
      classList={{
        "is-expanded": expanded(),
        "is-physical": presentationMode() === "physical",
        "is-software": presentationMode() === "software",
        "is-resolving": presentationMode() === "resolving",
        "has-liquid-notification": hasLiquidNotification(),
        "has-foreground-activity": hasPhysicalActivity(),
      }}
      data-device-context={deviceContext.runtime}
      data-native-runtime={deviceContext.isNative ? "true" : "false"}
      data-safe-area-aware={deviceContext.safeAreaAware ? "true" : "false"}
      data-island-presentation={presentationMode()}
    >
      <Show when={showsSoftwareIsland()}>
        <button
          type="button"
          class="v2-island-toggle"
          classList={{ "is-cards-active": cardsActive() }}
          aria-expanded={hasCardAttention() ? cardsActive() : expanded()}
          aria-controls={
            hasCardAttention() ? "v2-attention-card-surface" : "v2-island-panel"
          }
          aria-label={
            hasCardAttention()
              ? cardsActive()
                ? "Show chat"
                : `Show ${v2CardAttentionCount()} ${v2CardAttentionCount() === 1 ? "card" : "cards"} needing attention`
              : expanded()
                ? "Close Ditto activity"
                : "Open Ditto activity"
          }
          onClick={() => {
            if (hasCardAttention()) {
              setExpanded(false)
              toggleV2CardSurface()
              return
            }
            setExpanded((value) => !value)
          }}
        >
          <span class="v2-island-mark" aria-hidden="true">
            <V2Icon name="bolt" />
          </span>
          <span class="v2-island-summary">
            {hasCardAttention()
              ? "@ditto"
              : runningJobCount() > 0
                ? runningJobCount() === 1
                  ? "Working"
                  : `${runningJobCount()} working`
                : "@ditto"}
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
      </Show>

      <Show when={hasPhysicalActivity()}>
        <section
          class="v2-island-task-activity"
          classList={{ "is-expanded": expanded() }}
          data-island-presentation="physical"
          aria-live="polite"
        >
          <V2IslandLiquidShoulders presentationMode="physical" />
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
            <div id="v2-island-task-detail" class="v2-island-task-detail">
              <div class="v2-island-panel-heading">
                <span>
                  <small>{context().kicker}</small>
                  <strong>{context().title}</strong>
                </span>
                <button
                  type="button"
                  class="v2-island-notification-close"
                  aria-label="Collapse task activity"
                  onClick={() => setExpanded(false)}
                >
                  <V2Icon name="close" />
                </button>
              </div>
              <p>{context().detail}</p>
              <button
                type="button"
                class="v2-island-action"
                onClick={runAction}
              >
                <span>{context().action}</span>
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
