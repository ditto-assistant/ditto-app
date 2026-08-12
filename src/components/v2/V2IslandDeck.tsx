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

export default function V2IslandDeck(props: { cards: GenUICardValue[] }) {
  const [index, setIndex] = createSignal(0)
  let track: HTMLDivElement | undefined

  /**
   * Height the panel to the card you are actually looking at.
   *
   * A flex scroller is as tall as its tallest child, so a short card sat above
   * a large empty panel. Following the active slide keeps the panel the size
   * of its contents; the transition stops it snapping between heights.
   */
  const fitHeight = (): void => {
    if (!track) return
    const slide = track.children[index()] as HTMLElement | undefined
    // Guard the zero: running before layout once pinned the track to 0px and
    // it never recovered, because nothing re-measured until a scroll.
    if (slide && slide.offsetHeight > 0) {
      track.style.height = `${slide.offsetHeight}px`
    }
  }

  /** Which card is centred, derived from scroll position. */
  const syncIndex = (): void => {
    if (!track) return
    const width = track.clientWidth
    if (width === 0) return
    const next = Math.round(track.scrollLeft / width)
    if (next !== index()) setIndex(next)
    fitHeight()
  }

  const goTo = (next: number): void => {
    if (!track) return
    const clamped = Math.max(0, Math.min(next, props.cards.length - 1))
    track.scrollTo({ left: clamped * track.clientWidth, behavior: "smooth" })
    setIndex(clamped)
    fitHeight()
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    // Swipe is the primary gesture; arrows are the keyboard equivalent, so the
    // deck is not mouse/touch-only.
    if (event.key === "ArrowRight") {
      event.preventDefault()
      goTo(index() + 1)
    } else if (event.key === "ArrowLeft") {
      event.preventDefault()
      goTo(index() - 1)
    }
  }

  let raf = 0
  const onScroll = (): void => {
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(syncIndex)
  }
  onCleanup(() => cancelAnimationFrame(raf))

  return (
    <Show when={props.cards.length > 0}>
      <div class="v2-island-deck">
        <div
          ref={(el) => {
            track = el
            // Cards lay out after this ref runs, and their height can change
            // again as content settles — so measure on the next frame AND
            // whenever a slide resizes, rather than once and hopefully.
            requestAnimationFrame(fitHeight)
            // Absent in jsdom and on the server; the rAF measure above is the
            // baseline and this only keeps it honest as content settles.
            if (typeof ResizeObserver === "undefined") return
            const observer = new ResizeObserver(fitHeight)
            for (const child of Array.from(el.children)) observer.observe(child)
            onCleanup(() => observer.disconnect())
          }}
          class="v2-island-deck-track"
          role="group"
          aria-label={`${props.cards.length} cards`}
          tabindex="0"
          onScroll={onScroll}
          onKeyDown={onKeyDown}
        >
          <For each={props.cards}>
            {(card, i) => (
              <div
                class="v2-island-deck-slide"
                role="group"
                aria-roledescription="slide"
                aria-label={`${i() + 1} of ${props.cards.length}`}
              >
                <DeckCard card={card} />
              </div>
            )}
          </For>
        </div>

        {/* Position is otherwise invisible in a snap scroller: without this a
            deck of three looks like one card that mysteriously changes. */}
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
                  onClick={() => goTo(i())}
                />
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  )
}
