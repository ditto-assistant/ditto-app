import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js"
import { FLAG_GEN_UI } from "@/api/features"
import { isActiveSearchCardSession } from "@/api/sessions"
import { V2Icon } from "@/components/v2/V2Brand"
import V2LiquidNotificationOverlay, {
  V2IslandLiquidShoulders,
} from "@/components/v2/V2LiquidNotificationOverlay"
import {
  showV2Cards,
  showV2Chat,
  v2CardAttentionCount,
  type V2CardReturnSurface,
  v2CardSurfaceView,
  v2SelectedCardID,
} from "@/components/v2/v2CardSurfaceState"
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
export default function V2ActivityIsland() {
  const [expanded, setExpanded] = createSignal(false)
  const { count: runningJobCount } = useRunningJobCount()
  const genUIEnabled = useFeature(FLAG_GEN_UI)
  const surfaces = useSurfaceCoordinator()
  const { activeThreadId, sessions, setActiveThreadId } = useThreads()
  const deviceContext = getActivityIslandDeviceContext()
  const presentationMode = activityIslandPresentationMode
  const cardCount = () => (genUIEnabled() ? v2CardAttentionCount() : 0)
  const hasCards = () => cardCount() > 0
  const cardsActive = () => v2CardSurfaceView() === "cards"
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
      kicker: "Background work",
      title: `${count} ${count === 1 ? "task" : "tasks"} running`,
      detail: "Ditto is continuing the work without displacing this screen.",
      action: "Open tasks",
    }
  }

  const runAction = (): void => {
    surfaces.openAgentTasks()
    setExpanded(false)
  }

  const returnSurface = (): V2CardReturnSurface => {
    const surface = mainSurface()
    return surface === "search" ? "new-chat" : surface
  }

  // The Cards surface and selected card rehydrate from sessionStorage before
  // ViewUrlSync has a card-aware URL to restore. Once the backend session list
  // confirms that selection is an active Search card, make its stable session
  // ID the normal composer target again. Generated attention cards have no
  // session marker and must never be mistaken for conversation routes here.
  createEffect(() => {
    if (!cardsActive()) return
    const selectedCardID = v2SelectedCardID()
    if (!selectedCardID || selectedCardID === activeThreadId()) return
    if (
      !sessions().some(
        (session) =>
          session.id === selectedCardID && isActiveSearchCardSession(session)
      )
    ) {
      return
    }
    setMainSurface("chat")
    setActiveThreadId(selectedCardID)
  })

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

  const toggleCards = (): void => {
    if (cardsActive()) {
      const target = showV2Chat()
      if (target && target.threadId !== activeThreadId()) {
        setActiveThreadId(target.threadId)
      }
      if (target) setMainSurface(target.surface)
      return
    }

    showV2Cards({
      threadId: activeThreadId(),
      surface: returnSurface(),
    })
    setMainSurface("chat")
    const selectedCardID = v2SelectedCardID()
    if (selectedCardID && selectedCardID !== activeThreadId()) {
      setActiveThreadId(selectedCardID)
    }
  }

  return (
    <div
      ref={setRootRef}
      class="v2-card-indicator-anchor v2-island-anchor"
      classList={{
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
      <Show when={genUIEnabled() && presentationMode() === "software"}>
        <button
          type="button"
          class="v2-card-indicator-toggle"
          classList={{ "has-count": hasCards(), "is-active": cardsActive() }}
          aria-expanded={cardsActive()}
          aria-controls="v2-attention-card-surface"
          aria-label={
            cardsActive()
              ? "Show chat"
              : hasCards()
                ? `Show ${cardCount()} ${cardCount() === 1 ? "card" : "cards"} available`
                : "Show cards"
          }
          onClick={toggleCards}
        >
          <V2Icon name="card-stack-check" />
          <Show when={hasCards()}>
            <span class="v2-card-indicator-count" aria-hidden="true">
              {cardCount()}
            </span>
          </Show>
        </button>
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
                  <small>{taskContext().kicker}</small>
                  <strong>{taskContext().title}</strong>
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
