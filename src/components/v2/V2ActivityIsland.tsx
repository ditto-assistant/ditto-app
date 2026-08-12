import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { useRunningJobCount } from "@/hooks/useAgentJobs"
import { FLAG_GEN_UI } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import { getActivityIslandDeviceContext } from "@/lib/activityIslandDevice"
import { V2Icon } from "@/components/v2/V2Brand"
import V2IslandDeck, { useIslandDeck } from "@/components/v2/V2IslandDeck"
import {
  toggleV2CardSurface,
  v2CardAttentionCount,
  v2CardSurfaceView,
} from "@/components/v2/v2CardSurfaceState"

export default function V2ActivityIsland() {
  const [expanded, setExpanded] = createSignal(false)
  const { count: runningJobCount } = useRunningJobCount()
  // Backend-authored attention cards (real gen_ui tool calls, flagged
  // `attention`) own the pill when there are any: a badge count and a toggle
  // into the full-screen cards surface, gated behind the flag so rollout is
  // controlled and fails closed while unresolved.
  const genUIEnabled = useFeature(FLAG_GEN_UI)
  const deck = useIslandDeck()
  const deviceContext = getActivityIslandDeviceContext()
  const hasCardAttention = () => genUIEnabled() && v2CardAttentionCount() > 0
  const cardsActive = () =>
    hasCardAttention() && v2CardSurfaceView() === "cards"
  let rootRef: HTMLDivElement | undefined
  const setRootRef = (element: HTMLDivElement): void => {
    rootRef = element
  }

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
      classList={{ "is-expanded": expanded() }}
      data-device-context={deviceContext.runtime}
      data-native-runtime={deviceContext.isNative ? "true" : "false"}
      data-safe-area-aware={deviceContext.safeAreaAware ? "true" : "false"}
      data-hardware-replica="false"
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
              ? `${runningJobCount()} active`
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
        {/* Backend-attention cards own the pill above when there are any (see
            hasCardAttention). This panel is the fallback: real cards built
            from the user's own state (settings, tasks, capabilities) rather
            than a status sentence — see V2IslandDeck. */}
        <Show
          when={deck().length > 0}
          fallback={<p class="v2-island-empty">Nothing needs you right now.</p>}
        >
          <V2IslandDeck cards={deck()} />
        </Show>
      </section>
    </div>
  )
}
