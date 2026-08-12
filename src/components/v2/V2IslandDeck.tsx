/**
 * The swipeable card deck behind the activity pill.
 *
 * Pressing the pill used to open a status blurb — "Chats is up to date" — a
 * sentence about the absence of information, behind the one piece of
 * always-visible chrome. It opens the work itself now.
 *
 * A deck, not a list: one card at a time, swiped horizontally. A vertical
 * stack makes the second card a scroll target you have to discover; a deck
 * says "there are three of these" and moves between them with a flick.
 *
 * Every card is built from REAL state by the same providers the conversation
 * uses, through the same bridge, renderer and action boundary. Nothing is
 * restated or summarised for this context.
 */

import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { toast } from "sonner-solid"
import { findAction, runAction } from "@/a2ui/actions/registry"
import { genUIToA2UI } from "@/a2ui/bridge/genUIBridge"
import { A2UISurface } from "@/a2ui/render/A2UIRenderer"
import { createSurface } from "@/a2ui/runtime/surface"
import type { GenUICardValue } from "@/components/chat-message/genUIProtocol"
import { useActionHost } from "@/components/chat-message/useActionHost"
import { useGenUIFileHost } from "@/components/chat-message/useGenUIFileHost"
import { useTaskCards } from "@/components/chat-message/useTaskCards"

/** One card, rendered through the shared A2UI pipeline. */
function DeckCard(props: { card: GenUICardValue }) {
  const files = useGenUIFileHost()
  const actionHost = useActionHost()

  const surface = createSurface({
    onEvent: async (event) => {
      if (event.name !== "invoke") return
      const key = String(event.context?.invoke ?? "")
      const args = (event.context?.args ?? {}) as Record<string, string>
      const outcome = await runAction(actionHost, key, args)
      if (outcome.status === "needs-confirmation") {
        // A glanceable deck has no room for an inline confirmation step, so a
        // destructive action deliberately does NOT run from here — it stays in
        // the conversation, where the card can ask properly.
        toast.info(
          `${findAction(key)?.label ?? "That"} can't be undone — open the chat to confirm it.`
        )
        return
      }
      if (outcome.status !== "ran") {
        toast.error("Ditto can't do that from here.")
      }
    },
  })

  const bridged = genUIToA2UI(props.card)
  surface.beginStream()
  surface.apply({
    version: "v0.9",
    createSurface: { surfaceId: props.card.uiId, catalogId: "deck" },
  })
  for (const [key, value] of Object.entries(bridged.data)) {
    surface.apply({
      version: "v0.9",
      updateDataModel: { surfaceId: props.card.uiId, path: `/${key}`, value },
    })
  }
  surface.apply({
    version: "v0.9",
    updateComponents: {
      surfaceId: props.card.uiId,
      components: bridged.components,
    },
  })
  surface.finalize()

  return (
    <A2UISurface
      surface={surface}
      files={files}
      conversation
      placement={props.card.placement}
      presentation={props.card.presentation}
      class="dt-pad-md"
    />
  )
}

/** The cards worth showing right now, most-urgent first. */
export function useIslandDeck() {
  const { attentionCard, statusCard, usageCard } = useTaskCards()
  return createMemo(() =>
    [attentionCard(), statusCard(), usageCard()].filter(
      (card): card is GenUICardValue => card !== null
    )
  )
}

/**
 * Depth for the cards behind the front one.
 *
 * Same idea as the reference stack: each card back is a little smaller and
 * peeks above, so the deck reads as "there are more of these" at a glance
 * rather than as one card that mysteriously changes.
 */
const DEPTH = [
  { scale: 1, y: 0 },
  { scale: 0.95, y: -14 },
  { scale: 0.9, y: -26 },
]

export default function V2IslandDeck(props: { cards: GenUICardValue[] }) {
  const [index, setIndex] = createSignal(0)
  const [drag, setDrag] = createSignal(0)
  const [height, setHeight] = createSignal(0)
  let frontRef: HTMLDivElement | undefined

  /** Cards from the current one back, at most three deep. */
  const visible = createMemo(() => {
    const cards = props.cards
    return cards.map((card, i) => ({ card, i })).slice(index(), index() + 3)
  })

  const advance = (step: number): void => {
    const next = index() + step
    setIndex(Math.max(0, Math.min(next, props.cards.length - 1)))
  }

  /** The deck is as tall as its front card, so the panel never has a void. */
  const fit = (): void => {
    if (frontRef && frontRef.offsetHeight > 0) setHeight(frontRef.offsetHeight)
  }

  let startX = 0
  let dragging = false
  const onPointerDown = (event: PointerEvent): void => {
    dragging = true
    startX = event.clientX
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  }
  const onPointerMove = (event: PointerEvent): void => {
    if (dragging) setDrag(event.clientX - startX)
  }
  const onPointerUp = (): void => {
    if (!dragging) return
    dragging = false
    // A flick past a quarter of the card commits; anything less springs back.
    const threshold = (frontRef?.offsetWidth ?? 300) / 4
    if (drag() < -threshold) advance(1)
    else if (drag() > threshold) advance(-1)
    setDrag(0)
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "ArrowRight") {
      event.preventDefault()
      advance(1)
    } else if (event.key === "ArrowLeft") {
      event.preventDefault()
      advance(-1)
    }
  }

  return (
    <Show when={props.cards.length > 0}>
      <div class="v2-island-deck">
        <div
          class="v2-island-deck-stack"
          style={{ height: height() > 0 ? `${height()}px` : undefined }}
          role="group"
          aria-label={`${props.cards.length} cards`}
          tabindex="0"
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <For each={visible()}>
            {(entry, depth) => {
              const style = () => {
                const d = DEPTH[depth()] ?? DEPTH[2]
                const isFront = depth() === 0
                const x = isFront ? drag() : 0
                return {
                  transform: `translate3d(calc(-50% + ${x}px), ${d.y}px, 0) scale(${d.scale})`,
                  "z-index": String(10 - depth()),
                  // Only the front card animates back from a drag; the others
                  // would judder as the stack re-indexes under them.
                  transition: dragging && isFront ? "none" : undefined,
                }
              }
              return (
                <div
                  class="v2-island-deck-card"
                  data-front={depth() === 0 ? "" : undefined}
                  aria-hidden={depth() === 0 ? undefined : "true"}
                  style={style()}
                  ref={(el) => {
                    if (depth() === 0) {
                      frontRef = el
                      requestAnimationFrame(fit)
                      if (typeof ResizeObserver === "undefined") return
                      const observer = new ResizeObserver(fit)
                      observer.observe(el)
                      onCleanup(() => observer.disconnect())
                    }
                  }}
                >
                  <DeckCard card={entry.card} />
                </div>
              )
            }}
          </For>
        </div>

        {/* Position is otherwise invisible in a stack: without this a deck of
            three looks like one card that changes when you touch it. */}
        <Show when={props.cards.length > 1}>
          <div class="v2-island-deck-dots">
            <For each={props.cards}>
              {(_card, i) => (
                <button
                  type="button"
                  class="v2-island-deck-dot"
                  data-active={i() === index() ? "" : undefined}
                  aria-label={`Card ${i() + 1} of ${props.cards.length}`}
                  aria-current={i() === index() ? "true" : undefined}
                  onClick={() => setIndex(i())}
                />
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  )
}
