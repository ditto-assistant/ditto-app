import { createEffect, Show } from "solid-js"
import { FLAG_GEN_UI } from "@/api/features"
import { isActiveSearchCardSession } from "@/api/sessions"
import { V2Icon } from "@/components/v2/V2Brand"
import V2LiquidNotificationOverlay from "@/components/v2/V2LiquidNotificationOverlay"
import {
  showV2Cards,
  showV2Chat,
  v2CardAttentionCount,
  type V2CardReturnSurface,
  v2CardSurfaceView,
  v2SelectedCardID,
} from "@/components/v2/v2CardSurfaceState"
import { useFeature } from "@/hooks/useFeatures"
import { mainSurface, setMainSurface } from "@/hooks/useHomeScreen"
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
  const genUIEnabled = useFeature(FLAG_GEN_UI)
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

      <V2LiquidNotificationOverlay presentationMode={presentationMode()} />
    </div>
  )
}
