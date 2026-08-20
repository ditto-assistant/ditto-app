import { Show } from "solid-js"
import { FLAG_GEN_UI } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import { V2Icon } from "@/components/v2/V2Brand"
import {
  toggleV2CardSurface,
  v2CardAttentionCount,
  v2CardSurfaceView,
} from "@/components/v2/v2CardSurfaceState"

export default function V2ActivityIsland() {
  const genUIEnabled = useFeature(FLAG_GEN_UI)
  const cardCount = () => (genUIEnabled() ? v2CardAttentionCount() : 0)
  const hasCards = () => cardCount() > 0
  const cardsActive = () => hasCards() && v2CardSurfaceView() === "cards"

  return (
    <div class="v2-card-indicator-anchor">
      <button
        type="button"
        class="v2-card-indicator-toggle"
        classList={{ "has-count": hasCards(), "is-active": cardsActive() }}
        aria-expanded={hasCards() ? cardsActive() : undefined}
        aria-controls={hasCards() ? "v2-attention-card-surface" : undefined}
        aria-label={
          hasCards()
            ? cardsActive()
              ? "Show chat"
              : `Show ${cardCount()} ${cardCount() === 1 ? "card" : "cards"} available`
            : "No cards available"
        }
        disabled={!hasCards()}
        onClick={() => {
          if (hasCards()) toggleV2CardSurface()
        }}
      >
        <V2Icon name="card-stack-check" />
        <Show when={hasCards()}>
          <span class="v2-card-indicator-count" aria-hidden="true">
            {cardCount()}
          </span>
        </Show>
      </button>
    </div>
  )
}
