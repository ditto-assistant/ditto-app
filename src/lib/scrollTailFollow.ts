import { createEffect, createMemo, createSignal, on, onCleanup } from "solid-js"
import { scrollChatFeedToBottom } from "@/lib/chat-scroll"

/** How far above the bottom still counts as "at the bottom" (ChatFeed's). */
export const TAIL_FOLLOW_TOLERANCE_PX = 24

/** How long after a wheel/touch/key a scroll counts as the reader's own. */
const SCROLL_INTENT_WINDOW_MS = 600

const SCROLL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
])

/** The nearest ancestor that scrolls vertically, or null. */
export function scrollParent(element: HTMLElement | null): HTMLElement | null {
  let node = element?.parentElement ?? null
  while (node) {
    const overflow = getComputedStyle(node).overflowY
    if (overflow === "auto" || overflow === "scroll") return node
    node = node.parentElement
  }
  return null
}

const distanceFromBottom = (container: HTMLElement) =>
  container.scrollHeight - container.clientHeight - container.scrollTop

/**
 * Keeps a growing run in view, with the rules the chat's live Router turn
 * follows (MessagesList in ChatFeed):
 * - a reader at the bottom is moved to the new bottom as the content grows;
 * - scrolling up by hand (wheel, touch, keys) stops following, and later
 *   growth leaves them where they are;
 * - coming back to the bottom — by hand or with `jumpToLatest` — follows
 *   again at once. Nothing is restored later, so there is no pending
 *   restore that could pull a returned reader back up.
 * "At the bottom" is judged against the height BEFORE the growth, as ChatFeed
 * does, so content that lands between two frames cannot strand the reader.
 *
 * `awayFromBottom` is for a "Jump to latest" control; it is only true while
 * `active`.
 */
export function createScrollTailFollow(options: {
  container: () => HTMLElement | null | undefined
  content: () => HTMLElement | null | undefined
  active: () => boolean
  /** A new value starts over (another task in the same view). */
  key?: () => unknown
  tolerancePx?: number
}) {
  const tolerance = options.tolerancePx ?? TAIL_FOLLOW_TOLERANCE_PX
  const [awayFromBottom, setAwayFromBottom] = createSignal(false)
  let readerAway = false
  let lastIntentAt = Number.NEGATIVE_INFINITY
  let pin: (() => void) | null = null

  // Start over only when a dependency's VALUE changes: a parent that passes
  // a fresh job object on every poll must not reset the reader's choice.
  const deps = createMemo(
    () =>
      [
        options.active(),
        options.container(),
        options.content(),
        options.key?.(),
      ] as const,
    undefined,
    { equals: (a, b) => a.every((value, index) => value === b[index]) }
  )
  createEffect(
    on(deps, ([active, container, content]) => {
      setAwayFromBottom(false)
      pin = null
      if (!active || !container || !content) return
      if (typeof ResizeObserver === "undefined") return
      readerAway = false
      let lastScrollHeight = container.scrollHeight
      pin = () => {
        scrollChatFeedToBottom(container)
        lastScrollHeight = container.scrollHeight
        setAwayFromBottom(false)
      }
      const observer = new ResizeObserver(() => {
        const wasAtBottom =
          lastScrollHeight - container.clientHeight - container.scrollTop <=
          tolerance
        lastScrollHeight = container.scrollHeight
        if (readerAway && !wasAtBottom) {
          setAwayFromBottom(distanceFromBottom(container) > tolerance)
          return
        }
        readerAway = false
        pin?.()
      })
      observer.observe(content)
      observer.observe(container)
      const markIntent = (event: Event) => {
        if (event instanceof KeyboardEvent) {
          if (!SCROLL_KEYS.has(event.key)) return
          const target = event.target as HTMLElement | null
          const tag = target?.tagName
          if (
            tag === "INPUT" ||
            tag === "TEXTAREA" ||
            target?.isContentEditable
          )
            return
        }
        lastIntentAt = performance.now()
      }
      const onScroll = () => {
        const distance = distanceFromBottom(container)
        if (distance <= tolerance) {
          // Back at the bottom (by hand, or a pin): following again.
          readerAway = false
          lastScrollHeight = container.scrollHeight
          setAwayFromBottom(false)
          return
        }
        if (performance.now() - lastIntentAt <= SCROLL_INTENT_WINDOW_MS)
          readerAway = true
        setAwayFromBottom(readerAway)
      }
      container.addEventListener("wheel", markIntent, { passive: true })
      container.addEventListener("touchstart", markIntent, { passive: true })
      container.addEventListener("pointerdown", markIntent, {
        passive: true,
      })
      document.addEventListener("keydown", markIntent, { passive: true })
      container.addEventListener("scroll", onScroll, { passive: true })
      // Start at the newest content.
      queueMicrotask(() => {
        if (!readerAway) pin?.()
      })
      onCleanup(() => {
        observer.disconnect()
        container.removeEventListener("wheel", markIntent)
        container.removeEventListener("touchstart", markIntent)
        container.removeEventListener("pointerdown", markIntent)
        document.removeEventListener("keydown", markIntent)
        container.removeEventListener("scroll", onScroll)
        pin = null
      })
    })
  )

  return {
    awayFromBottom,
    /** Back to the newest content, following again. */
    jumpToLatest: () => {
      readerAway = false
      pin?.()
    },
  }
}
