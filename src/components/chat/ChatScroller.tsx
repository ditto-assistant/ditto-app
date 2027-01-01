import {
  type Component,
  createEffect,
  createSignal,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import "../ChatFeed.css"
import { ChevronDown } from "@/components/shell/AppIcons"
import { useAndroidRenderingStability } from "@/lib/androidRenderingStability"
import { useReducedMotion } from "@/hooks/useMediaQuery"
import { msg, useT } from "@/i18n"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { createJumpLatestPress } from "@/lib/chat/jumpLatestPress"
import { nextJumpToLatestVisible } from "@/lib/chat/jumpLatestVisibility"
import { isScrollbarPointerDown } from "@/lib/chat/scrollbarGesture"
import {
  type ChatScrollController,
  type ChatScrollPosition,
  createChatScrollController,
  readChatScroll,
} from "@/lib/chat/scrollController"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

export interface ScrollOverlayControls {
  container: () => HTMLElement | undefined
  /** Move to a native scrollTop (<= 0 in this column-reverse scroller). */
  scrollToOffset: (nativeTop: number) => void
  /** The same action as the "Jump to latest" control. */
  scrollToLatest: () => void
}

interface ChatScrollerProps {
  children: JSX.Element
  class?: string
  style?: JSX.CSSProperties
  scrollViewClassName?: string
  role?: JSX.AriaAttributes["role"]
  "aria-label"?: JSX.AriaAttributes["aria-label"]
  /** Feed identity: a change opens the feed at its latest message. */
  resetKey?: string | null
  /** Consulted once per resetKey: a saved position to resume instead. */
  resumeReadingPosition?: () => ChatScrollPosition | null
  isStreaming?: boolean
  /** Refreshing the latest page over a visible cached transcript. */
  loadingNewer?: boolean
  /** Looking further back for a message the reader asked to see. */
  loadingOlder?: boolean
  /** Hide the jump control (e.g. while another surface covers the feed). */
  jumpHidden?: boolean
  onAtTopChange?: (atTop: boolean) => void
  /** A scroll toward older content is nearing the loaded edge. */
  onApproachingOlder?: () => void
  /** A nonempty feed does not fill its viewport, so it cannot be scrolled. */
  onUnderfilled?: () => void
  /** The reader is back at the latest message after being away from it. */
  onReturnedToLatest?: () => void
  onController?: (controller: ChatScrollController | null) => void
  /** Chrome floating over the feed (the time-position bar). */
  overlay?: (controls: ScrollOverlayControls) => JSX.Element
}

/**
 * Foundation B chat scroller. The scroll view is `column-reverse` with one
 * inner wrapper in normal order (see src/lib/chat/scrollController.ts), so
 * the browser keeps the latest message pinned through streaming, keyboard
 * and composer height changes, and history prepends without any script.
 *
 * This component never writes the scroll position itself; it only reads it
 * (for the Jump-to-latest overlay and the at-top signal) and hands the
 * controller the few intentional moves.
 */
const ChatScroller: Component<ChatScrollerProps> = (props) => {
  const t = useT()
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let scrollRef!: HTMLDivElement
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let contentRef!: HTMLDivElement
  const prefersReducedMotion = useReducedMotion()
  const androidRenderingStability = useAndroidRenderingStability()
  const [awayFromLatest, setAwayFromLatest] = createSignal(false)
  const [atTop, setAtTop] = createSignal(false)
  let controller: ChatScrollController | undefined

  let measureFrame: number | undefined
  let scrollPending = false
  let lastFromLatest = 0
  let wasAwayFromLatest = false
  let lastScrollHeight = 0
  // Set when this scroller asks for older history, cleared by the next
  // content growth: only growth that can be the requested page follows up.
  let olderRequested = false
  const requestOlder = () => {
    olderRequested = true
    props.onApproachingOlder?.()
  }
  let olderIntentUntil = 0
  const nearOldest = (
    metrics: ReturnType<typeof readChatScroll>,
    movingOlder: boolean
  ) => {
    // A refresh can hold the older-page request behind several reads.
    // Allow one more screen for deep scrolling, without extending
    // the automatic follow-up range on page growth or a peek at recent turns.
    const deepScroll = movingOlder && metrics.fromLatest >= metrics.clientHeight
    return (
      metrics.maxScroll > 0 &&
      metrics.fromOldest <= metrics.clientHeight * (deepScroll ? 3 : 2)
    )
  }
  const noteOlderIntent = () => {
    // Covers a touch fling after the finger lifts, without interpreting later
    // programmatic scroll or layout changes as a request for older history.
    olderIntentUntil = performance.now() + 3000
    if (!scrollRef) return
    // A feed that cannot scroll, or a reader already parked at the oldest
    // edge, gets no scroll event from this gesture: the browser has nowhere
    // to move. Ask for older history directly.
    const metrics = readChatScroll(scrollRef)
    if (metrics.maxScroll === 0 || metrics.atOldest) {
      queueMicrotask(requestOlder)
    }
  }
  const measure = () => {
    measureFrame = undefined
    if (!scrollRef) return
    const metrics = readChatScroll(scrollRef)
    const movingOlder = scrollPending && metrics.fromLatest > lastFromLatest
    // Content grew (an older page landed, or a page that was in flight while
    // the reader reached the top). Without this, a reader still near the
    // oldest edge would need to scroll away and back to ask for the next page.
    const grew = olderRequested && metrics.scrollHeight > lastScrollHeight
    if (grew) olderRequested = false
    scrollPending = false
    lastFromLatest = metrics.fromLatest
    lastScrollHeight = metrics.scrollHeight
    const away = metrics.maxScroll > 0 && !metrics.atLatest
    if (wasAwayFromLatest && !away) props.onReturnedToLatest?.()
    wasAwayFromLatest = away
    // The pill needs a real distance to appear and hides only back at the
    // live edge, so a few pixels of drift while a reply streams cannot flash
    // it over the thinking row (FB-105).
    setAwayFromLatest((current) =>
      nextJumpToLatestVisible({
        currentlyVisible: current,
        fromLatest: metrics.fromLatest,
        maxScroll: metrics.maxScroll,
        clientHeight: metrics.clientHeight,
        isStreaming: !!props.isStreaming,
      })
    )
    // A single gallery can overflow by only a few pixels. Load enough
    // history for a real scroll gesture without treating it as the top.
    const underfilled =
      metrics.maxScroll <= 16 &&
      (metrics.maxScroll === 0
        ? !!contentRef.querySelector(".message-pair[data-message-id]")
        : contentRef.querySelectorAll(".message-pair[data-message-id]")
            .length === 1)
    setAtTop(metrics.atOldest || (underfilled && metrics.maxScroll === 0))
    if (underfilled) props.onUnderfilled?.()
    if (
      (movingOlder || grew) &&
      performance.now() <= olderIntentUntil &&
      nearOldest(metrics, movingOlder && !grew)
    ) {
      requestOlder()
    }
  }
  const scheduleMeasure = () => {
    if (measureFrame !== undefined) return
    measureFrame = requestAnimationFrame(measure)
  }

  onSettled(() => {
    controller = createChatScrollController(scrollRef, contentRef, {
      reducedMotion: () => prefersReducedMotion() === true,
      // Only the main feed resumes a reading position, so only it is the
      // primary controller a surface departure saves.
      primary: !!props.resumeReadingPosition,
      onResize: scheduleMeasure,
    })
    props.onController?.(controller)
    flushOpen()
    scheduleMeasure()
    return () => {
      if (measureFrame !== undefined) cancelAnimationFrame(measureFrame)
      props.onController?.(null)
      controller?.dispose()
      controller = undefined
    }
  })

  // Open (or switch to) a feed at its latest message, or resume where the
  // reader left it. One write at most; no re-pin latch: content that grows
  // after the open grows away from the origin.
  let openPending = false
  const flushOpen = () => {
    const current = controller
    if (!current || !openPending) return
    openPending = false
    const resume = props.resumeReadingPosition?.() ?? null
    if (resume) void current.restore(resume)
    else current.toLatest({ reason: "thread-open" })
    scheduleMeasure()
  }
  createEffect(
    () => props.resetKey ?? null,
    () => {
      // An old gesture must not page history in the newly opened thread.
      olderIntentUntil = 0
      scrollPending = false
      lastFromLatest = 0
      lastScrollHeight = 0
      olderRequested = false
      // Opening another feed at its latest message is not a return to it.
      wasAwayFromLatest = false
      setAwayFromLatest(false)
      openPending = true
      // Before the first settle there is no controller yet; onSettled flushes.
      // Let sibling effects finish their queued DOM writes before the
      // controller reads scrollTop. Still restore before the first paint.
      queueMicrotask(() => queueMicrotask(flushOpen))
    }
  )

  createEffect(atTop, (value) => {
    props.onAtTopChange?.(value)
  })
  onCleanup(() => props.onAtTopChange?.(false))

  const jumpToLatest = () => {
    triggerHaptic(HapticPattern.Light)
    controller?.toLatest({ smooth: true })
  }

  const jumpPress = createJumpLatestPress()

  // Fast cache checks should not flash a status. Reset the delay on a
  // thread change even when the next conversation is refreshing too.
  const refreshKey = () => {
    if (props.jumpHidden) return null
    if (props.loadingOlder) return `older:${props.resetKey ?? ""}`
    return props.loadingNewer && !props.isStreaming
      ? `newer:${props.resetKey ?? ""}`
      : null
  }
  const [delayedKey, setDelayedKey] = createSignal<string | null>(null)
  createEffect(refreshKey, (key) => {
    setDelayedKey(null)
    if (key === null) return
    const timer = setTimeout(() => setDelayedKey(key), 120)
    return () => clearTimeout(timer)
  })
  // Delay only the entrance. Remove the status in the same render as
  // the new messages, without waiting for the timer effect to reset.
  const showRefresh = () =>
    delayedKey() !== null && delayedKey() === refreshKey()

  const jumpLabel = () =>
    props.isStreaming
      ? t(msg("Assistant is responding — jump to latest"))
      : t(msg("Jump to latest"))

  // Mobile scroll selection fix (#549): a drag that scrolls clears a stray
  // text selection instead of extending it.
  onSettled(() => {
    const el = scrollRef
    let startX = 0
    let startY = 0
    let lastX = 0
    let lastY = 0
    let cleared = false
    let olderIntentNoted = false
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return
      startX = event.touches[0].clientX
      startY = event.touches[0].clientY
      lastX = startX
      lastY = startY
      cleared = false
      olderIntentNoted = false
    }
    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length !== 1) return
      const touch = event.touches[0]
      if (androidRenderingStability()) {
        const stepY = touch.clientY - lastY
        const stepX = touch.clientX - lastX
        if (stepY > 8 && Math.abs(stepY) > Math.abs(stepX)) {
          olderIntentUntil = performance.now() + 3000
          if (!olderIntentNoted) {
            noteOlderIntent()
            olderIntentNoted = true
          }
          lastX = touch.clientX
          lastY = touch.clientY
        } else {
          if (stepY < -8 && Math.abs(stepY) > Math.abs(stepX)) {
            olderIntentNoted = false
          }
          if (Math.abs(stepY) > 8 || Math.abs(stepX) > 8) {
            lastX = touch.clientX
            lastY = touch.clientY
          }
        }
        if (cleared) return
        const dy = Math.abs(touch.clientY - startY)
        const dx = Math.abs(touch.clientX - startX)
        if (dy > 8 && dy > dx) {
          const selection = window.getSelection()
          if (selection && selection.toString().length > 0) {
            selection.removeAllRanges()
          }
          cleared = true
        }
        return
      }
      if (cleared) return
      const dy = Math.abs(touch.clientY - startY)
      const dx = Math.abs(touch.clientX - startX)
      if (touch.clientY - startY > 8 && dy > dx) noteOlderIntent()
      if (dy > 8 && dy > dx) {
        const selection = window.getSelection()
        if (selection && selection.toString().length > 0) {
          selection.removeAllRanges()
        }
        cleared = true
      }
    }
    el.addEventListener("touchstart", onTouchStart, { passive: true })
    el.addEventListener("touchmove", onTouchMove, { passive: true })
    return () => {
      el.removeEventListener("touchstart", onTouchStart)
      el.removeEventListener("touchmove", onTouchMove)
    }
  })

  return (
    <div
      class={props.class}
      style={props.style}
      role={props.role}
      aria-label={props["aria-label"]}
      // role="log" is implicitly aria-live; while streaming, hold
      // announcements until the completed reply instead of per token.
      aria-busy={props.isStreaming ? "true" : undefined}
    >
      <div
        ref={scrollRef}
        class={cn("chat-scroll-view", props.scrollViewClassName)}
        onScroll={() => {
          scrollPending = true
          scheduleMeasure()
        }}
        onPointerDown={(event) => {
          // A scrollbar drag starts on the scroll container itself. Wait for
          // actual movement before requesting history.
          if (isScrollbarPointerDown(event, event.currentTarget))
            olderIntentUntil = performance.now() + 3000
        }}
        onWheel={(event) => {
          if (event.deltaY < 0) noteOlderIntent()
        }}
        onKeyDown={(event) => {
          if (
            ["ArrowUp", "PageUp", "Home"].includes(event.key) ||
            (event.key === " " && event.shiftKey)
          )
            noteOlderIntent()
        }}
      >
        <div ref={contentRef} class="chat-scroll-content">
          {props.children}
        </div>
      </div>

      {props.overlay?.({
        container: () => scrollRef,
        scrollToOffset: (nativeTop) =>
          controller?.toOffset(nativeTop, { smooth: true }),
        scrollToLatest: jumpToLatest,
      })}

      <Show when={showRefresh()}>
        <div class="chat-refresh-status" role="status" aria-atomic="true">
          {props.loadingOlder
            ? t(msg("Loading older messages…"))
            : t(msg("Loading newer messages…"))}
        </div>
      </Show>

      <Show when={awayFromLatest() && !props.jumpHidden}>
        <button
          type="button"
          class={cn(
            "chat-jump-latest",
            props.isStreaming && "chat-jump-latest--streaming"
          )}
          data-testid="chat-jump-to-latest"
          aria-label={jumpLabel()}
          // Leaves the soft keyboard as it was: open stays open, hidden
          // stays hidden (see jumpLatestPress).
          onPointerDown={jumpPress.onPointerDown}
          onMouseDown={jumpPress.onMouseDown}
          onClick={(event) => {
            event.preventDefault()
            jumpToLatest()
            jumpPress.release(event.currentTarget)
          }}
        >
          <ChevronDown size={16} aria-hidden="true" />
          <span>{t(msg("Jump to latest"))}</span>
        </button>
      </Show>
    </div>
  )
}

export default ChatScroller
