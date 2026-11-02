import {
  type Component,
  createEffect,
  createSignal,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import "./ChatFeed.css"
import { ChevronDown } from "@/components/shell/AppIcons"
import { useReducedMotion } from "@/hooks/useMediaQuery"
import { msg, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import { createIOSFeedResizePreserver } from "@/lib/iosFeedResize"
import { isNativePlatform } from "@/lib/platform"
import {
  type ChatScrollSnapshot,
  clearChatStreamReaderSnapshot,
  restoreChatScrollState,
  scrollChatFeedToBottom,
} from "@/lib/chat-scroll"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import {
  installScrollResetGuard,
  type ScrollResetGuard,
} from "@/lib/scroll-reset-guard"
import {
  A11Y_CONSTANTS,
  SCROLL_CONSTANTS,
  UI_CONSTANTS,
} from "./ChatFeed/constants"
import type { JSX } from "@solidjs/web"

// Jump-control settle (see checkOverflow): how long an away state the reader
// did not cause must hold before the control shows, and how long after a
// wheel/touch/pointer/key the scroll still counts as the reader's own.
const JUMP_CONTROL_SETTLE_MS = 160
const READER_SCROLL_WINDOW_MS = 400

// Re-pin tuning for the fresh-load bottom latch (see scheduleReadyScrollToBottom).
// After the initial pin settles we keep nudging to the bottom while the feed is
// still growing, then retire once it has been stable for SETTLE_MS — or after
// MAX_MS no matter what, so a perpetually-growing feed can't trap the latch.
const READY_REPIN_SETTLE_MS = 600
const READY_REPIN_MAX_MS = 4000

interface CustomScrollToBottomProps {
  children: JSX.Element
  class?: string
  style?: JSX.CSSProperties
  scrollViewClassName?: string
  role?: JSX.AriaAttributes["role"]
  "aria-label"?: JSX.AriaAttributes["aria-label"]
  /** When this changes from false to true, scroll to bottom once (initial load). */
  scrollOnReady?: boolean
  /** Consume the next ready transition without moving the reader. */
  skipReadyScroll?: boolean
  /** Unique identifier that resets the once-per-mount scroll guard when it changes. */
  resetKey?: string | null
  /** A changing value requests a fresh, guarded scroll to the latest content. */
  scrollRequestKey?: string | number | null
  /**
   * Whether the assistant is currently streaming a reply. When true and the
   * reader is scrolled away, the jump button signals that a response is in
   * progress out of view.
   */
  isStreaming?: boolean
  /**
   * Moves the jump affordance into an external owner such as the composer
   * shelf. The scroll wrapper still owns the geometry and activation behavior.
   */
  externalScrollControl?: boolean
  onScrollControlChange?: (control: ScrollToBottomControl | null) => void
  /** Reports whether the reader is at the oldest visible edge of the feed. */
  onAtTopChange?: (atTop: boolean) => void
  /**
   * Consulted once per fresh-load scroll. Returning a snapshot resumes that
   * reading position instead of pinning to the bottom — the leave-and-return
   * case, where the owner re-mounts a transcript the reader was already partway
   * through. The owner decides *whether* there is a position worth resuming
   * (see chat-scroll.ts); this component only executes it.
   */
  resumeReadingPosition?: () => ChatScrollSnapshot | null
  /**
   * Chrome that floats over the feed without scrolling with it. It is handed
   * the scroller and the two ways to move it that the guards here know about,
   * so a deliberate jump is never mistaken for a reset and reverted.
   */
  overlay?: (controls: ScrollOverlayControls) => JSX.Element
}

export interface ScrollOverlayControls {
  container: () => HTMLElement | undefined
  /** Bring this scroll offset to the top of the feed, as the reader's choice. */
  scrollToOffset: (top: number) => void
  /** The same action as the "Jump to latest" control. */
  scrollToLatest: () => void
}

export interface ScrollToBottomControl {
  visible: boolean
  isStreaming: boolean
  label: string
  description: string
  activate: () => void
}

/**
 * CustomScrollToBottom - Geometry-only scroll wrapper
 *
 * Scroll preservation for layout mutations (finalize, buffer collapse, pagination)
 * lives in chat-scroll.ts and call sites. Native viewport-height changes also
 * preserve the previous reading intent as the keyboard/composer animates.
 *
 * Responsibilities:
 * 1. Initial scroll to bottom after content loads (scrollOnReady false→true)
 * 2. Scroll-to-bottom button when an away reader has more content below
 * 3. Mobile keyboard offset for button positioning
 * 4. Text-selection fix during touch scroll (#549)
 */
const CustomScrollToBottom: Component<CustomScrollToBottomProps> = (props) => {
  const t = useT()
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let scrollContainerRef!: HTMLDivElement
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let scrollButtonRef!: HTMLButtonElement
  const prefersReducedMotion = useReducedMotion()
  const [showScrollToBottom, setShowScrollToBottom] = createSignal(false)
  const [isAtTop, setIsAtTop] = createSignal(true)

  // scrollOnReady can flicker false during surface/thread transitions before a
  // queued RAF runs; only spend the guard after the ready scroll actually runs.
  let hasScrolledOnReady = false
  let readyScrollPending = false
  let readyScrollRun = 0
  let readyScrollFrame: number | undefined
  let scrollResetGuard: ScrollResetGuard | undefined

  // After the initial ready-pin lands, keep re-pinning to the bottom while
  // late-loading content (tall messages, images that resolve after first paint)
  // grows the feed. A fixed frame budget retires too early, so such threads can
  // open at scrollTop=0. We disengage the moment the user scrolls (never fight
  // an intentional scroll-up) or once the feed has been stable for a settle
  // window. See: tall/image thread fresh-load regression.
  let readyRepinObserver: ResizeObserver | undefined
  let readyRepinSettleTimer: ReturnType<typeof setTimeout> | undefined
  let readyRepinMaxTimer: ReturnType<typeof setTimeout> | undefined
  let readyRepinAbort: AbortController | undefined
  let userScrolledDuringReady = false

  const teardownReadyRepin = () => {
    if (readyRepinObserver) {
      readyRepinObserver.disconnect()
      readyRepinObserver = undefined
    }
    if (readyRepinSettleTimer !== undefined) {
      clearTimeout(readyRepinSettleTimer)
      readyRepinSettleTimer = undefined
    }
    if (readyRepinMaxTimer !== undefined) {
      clearTimeout(readyRepinMaxTimer)
      readyRepinMaxTimer = undefined
    }
    readyRepinAbort?.abort()
    readyRepinAbort = undefined
  }

  const startReadyRepin = (runId: number) => {
    teardownReadyRepin()
    if (!scrollContainerRef || userScrolledDuringReady) return

    const scheduleSettle = () => {
      if (readyRepinSettleTimer !== undefined) {
        clearTimeout(readyRepinSettleTimer)
      }
      readyRepinSettleTimer = setTimeout(
        teardownReadyRepin,
        READY_REPIN_SETTLE_MS
      )
    }

    // A genuine user scroll (wheel / touch drag / keyboard) retires the latch —
    // we never yank a reader who chose to scroll up back down to the bottom. We
    // key off input events rather than the scroll event because our own
    // re-pinning emits scroll events that would otherwise self-disengage.
    const abort = new AbortController()
    readyRepinAbort = abort
    const onUserScroll = () => {
      userScrolledDuringReady = true
      teardownReadyRepin()
    }
    scrollContainerRef.addEventListener("wheel", onUserScroll, {
      passive: true,
      signal: abort.signal,
    })
    scrollContainerRef.addEventListener("touchmove", onUserScroll, {
      passive: true,
      signal: abort.signal,
    })
    scrollContainerRef.addEventListener("keydown", onUserScroll, {
      signal: abort.signal,
    })

    readyRepinObserver = new ResizeObserver(() => {
      if (
        runId !== readyScrollRun ||
        userScrolledDuringReady ||
        !scrollContainerRef
      ) {
        teardownReadyRepin()
        return
      }
      // Self-guard: only re-pin when the reader is still effectively at the
      // bottom. Input-event detection above can miss a programmatic or
      // momentum scroll-up mid-load; this geometry check guarantees we never
      // yank a reader who has moved away from the bottom back down.
      const distanceFromBottom =
        scrollContainerRef.scrollHeight -
        scrollContainerRef.clientHeight -
        scrollContainerRef.scrollTop
      if (
        distanceFromBottom > SCROLL_CONSTANTS.DISTANCE_FROM_BOTTOM_TOLERANCE
      ) {
        teardownReadyRepin()
        return
      }
      scrollChatFeedToBottom(scrollContainerRef)
      scrollResetGuard?.remember()
      scheduleSettle()
    })
    readyRepinObserver.observe(scrollContainerRef)
    if (scrollContainerRef.firstElementChild) {
      readyRepinObserver.observe(scrollContainerRef.firstElementChild)
    }

    // Hard cap so a feed that never stops growing can't trap the latch forever.
    readyRepinMaxTimer = setTimeout(teardownReadyRepin, READY_REPIN_MAX_MS)
    scheduleSettle()
  }

  const cancelReadyScroll = () => {
    readyScrollRun += 1
    readyScrollPending = false
    if (readyScrollFrame !== undefined) {
      cancelAnimationFrame(readyScrollFrame)
      readyScrollFrame = undefined
    }
    teardownReadyRepin()
  }

  // The jump control is for a reader who is away from the latest message, and
  // the composer swaps its context deck for it (on a phone the drawer also
  // changes height). Layout the app causes on its own — a send appending the
  // prompt, the streaming gesture buffer collapsing at the end of a reply, a
  // programmatic follow-scroll — crosses the at-bottom tolerance for a frame
  // or two and comes back. Measured on the simulator (DITTO-1241), the control
  // flipped on and off on alternate painted frames for ~250 ms after each
  // reply, so the composer flashed between its two decks. Hiding stays
  // immediate; showing waits for the away state to settle, unless the reader
  // is scrolling themselves, which shows it at once.
  let lastReaderScrollAt = Number.NEGATIVE_INFINITY
  let jumpControlSettleTimer: ReturnType<typeof setTimeout> | undefined
  const cancelJumpControlSettle = () => {
    if (jumpControlSettleTimer === undefined) return
    clearTimeout(jumpControlSettleTimer)
    jumpControlSettleTimer = undefined
  }
  const markReaderScroll = () => {
    lastReaderScrollAt = performance.now()
  }
  const readerIsScrolling = () =>
    performance.now() - lastReaderScrollAt < READER_SCROLL_WINDOW_MS

  const hideScrollToBottom = () => {
    cancelJumpControlSettle()
    setShowScrollToBottom(false)
  }

  const scheduleReadyScrollToBottom = () => {
    const runId = ++readyScrollRun
    readyScrollPending = true
    userScrolledDuringReady = false
    teardownReadyRepin()
    let attempts = 0
    // `undefined` = not asked yet. Asked once, on the first frame rather than at
    // schedule time: a caller that both selects a thread and changes surface
    // writes those signals in some order, and only by the frame boundary have
    // both landed. Asked once, not once per frame, because consuming the
    // position is a one-shot and the retry loop re-applies the same one.
    let resumeTarget: ChatScrollSnapshot | null | undefined

    const finishReadyScroll = () => {
      hasScrolledOnReady = true
      readyScrollPending = false
      readyScrollFrame = undefined
    }

    const run = () => {
      if (runId !== readyScrollRun || !scrollContainerRef) return

      if (resumeTarget === undefined) {
        resumeTarget = props.resumeReadingPosition?.() ?? null
      }

      if (resumeTarget) {
        // Anchor-only: re-seat the same message row the reader left on. Repeated
        // for a few frames because late-resolving rows (images, tall blocks)
        // keep shifting it; each pass is idempotent as the delta converges.
        const restored = restoreChatScrollState(resumeTarget, {
          container: scrollContainerRef,
          mode: "anchor-only",
        })
        scrollResetGuard?.remember()
        attempts += 1
        if (attempts < 8 && !(restored && attempts >= 4)) {
          readyScrollFrame = requestAnimationFrame(run)
          return
        }
        // No bottom re-pin latch here: the reader is deliberately mid-history.
        finishReadyScroll()
        return
      }

      scrollChatFeedToBottom(scrollContainerRef)
      scrollResetGuard?.remember()

      const maxScroll = Math.max(
        0,
        scrollContainerRef.scrollHeight - scrollContainerRef.clientHeight
      )
      const distanceFromBottom = maxScroll - scrollContainerRef.scrollTop
      const reachedBottom =
        distanceFromBottom < SCROLL_CONSTANTS.DISTANCE_FROM_BOTTOM_TOLERANCE

      attempts += 1
      if (attempts < 8 && (maxScroll === 0 || !reachedBottom)) {
        readyScrollFrame = requestAnimationFrame(run)
        return
      }

      finishReadyScroll()
      // Hand off to the resize-driven re-pin so content that grows after this
      // initial settle (images, lazy blocks) still lands at the bottom.
      startReadyRepin(runId)
    }

    readyScrollFrame = requestAnimationFrame(run)
  }

  onSettled(() => {
    scrollResetGuard = installScrollResetGuard(scrollContainerRef, {
      restoreFrames: 1,
      restoreWindowFrames: 180,
    })
    checkOverflow()
  })

  // Passive, like ChatFeed's own reader-intent listeners: a non-passive wheel
  // listener moves when Chromium applies the scroll, and the stream reader's
  // position is captured on the frame after the wheel.
  onSettled(() => {
    const el = scrollContainerRef
    if (!el) return
    const events = ["wheel", "touchmove", "pointerdown", "keydown"] as const
    for (const type of events)
      el.addEventListener(type, markReaderScroll, { passive: true })
    return () => {
      for (const type of events)
        el.removeEventListener(type, markReaderScroll)
    }
  })

  onCleanup(() => {
    cancelJumpControlSettle()
    cancelReadyScroll()
    scrollResetGuard?.dispose()
    scrollResetGuard = undefined
  })

  createEffect(
    () => [props.scrollOnReady, props.resetKey ?? null] as const,
    ([isReady, resetKey], was) => {
      const [, prevResetKey] = was ?? [false, undefined]

      if (resetKey !== prevResetKey && resetKey !== undefined) {
        hideScrollToBottom()
        hasScrolledOnReady = false
        cancelReadyScroll()
        scrollResetGuard?.reset(0)
      }

      if (!isReady) {
        if (readyScrollPending) {
          hasScrolledOnReady = false
        }
        cancelReadyScroll()
        scrollResetGuard?.reset(0)
        return
      }

      if (scrollContainerRef && !hasScrolledOnReady && !readyScrollPending) {
        if (props.skipReadyScroll) {
          hasScrolledOnReady = true
          scrollResetGuard?.remember()
          checkOverflow()
          return
        }
        // Pin synchronously first: effects run after the DOM swap and before
        // the browser paints, so a cached thread's first painted frame is
        // already at the bottom instead of one frame at the top followed by a
        // jump. The RAF chain below then settles late layout (images, fonts).
        scrollChatFeedToBottom(scrollContainerRef)
        scrollResetGuard?.remember()
        checkOverflow()
        scheduleReadyScrollToBottom()
      }
    }
  )

  createEffect(
    () => props.scrollRequestKey ?? null,
    (requestKey) => {
      if (requestKey === null || !scrollContainerRef) return

      hasScrolledOnReady = false
      hideScrollToBottom()
      cancelReadyScroll()
      scrollResetGuard?.reset(0)
      scheduleReadyScrollToBottom()
    }
  )

  /** The empty space below the last message while a reply streams, in px. */
  const gestureBufferPx = () => {
    const list = scrollContainerRef?.firstElementChild as HTMLElement | null
    return Math.max(
      0,
      parseFloat(list?.style.getPropertyValue("--gesture-buffer") ?? "") || 0
    )
  }

  /** `settled`: the away state has held for the settle window; show it. */
  const checkOverflow = (settled = false) => {
    if (!scrollContainerRef) return
    const { scrollTop, scrollHeight, clientHeight } = scrollContainerRef
    // The gesture buffer (and what is retained of it under a short exchange)
    // is empty space below the last message. With the last message in view
    // there is nothing later to jump to, however much of it is left below.
    // Read from the inline custom property: no style recalc on scroll.
    const bufferPx = gestureBufferPx()
    const distanceFromBottom =
      scrollHeight - scrollTop - clientHeight - bufferPx
    const isAtBottom =
      distanceFromBottom < SCROLL_CONSTANTS.DISTANCE_FROM_BOTTOM_TOLERANCE
    const hasOverflow = scrollHeight - bufferPx > clientHeight
    setIsAtTop(scrollTop < SCROLL_CONSTANTS.DISTANCE_FROM_BOTTOM_TOLERANCE)
    const away = hasOverflow && !isAtBottom
    if (!away) {
      hideScrollToBottom()
      return
    }
    if (settled || readerIsScrolling()) {
      cancelJumpControlSettle()
      setShowScrollToBottom(true)
      return
    }
    if (jumpControlSettleTimer !== undefined || showScrollToBottom()) return
    jumpControlSettleTimer = setTimeout(() => {
      jumpControlSettleTimer = undefined
      checkOverflow(true)
    }, JUMP_CONTROL_SETTLE_MS)
  }

  const handleScroll = () => checkOverflow()

  onSettled(() => {
    const el = scrollContainerRef
    if (!el) return
    const nativeResize = isNativePlatform()
      ? createIOSFeedResizePreserver(el, () => props.resetKey)
      : undefined
    let resizeFrame: number | undefined
    const observer = new ResizeObserver(() => {
      // Scroll-only writes settle native height changes before this frame is
      // painted. Reactive overflow controls still update outside RO delivery.
      nativeResize?.resize()
      // Measure/update outside ResizeObserver delivery: hidden-to-visible
      // startup layout can otherwise feed back into WebKit's resize loop.
      if (resizeFrame !== undefined) return
      resizeFrame = requestAnimationFrame(() => {
        resizeFrame = undefined
        checkOverflow()
      })
    })
    // The streaming gesture buffer is the list's padding-bottom. A content-box
    // observer never sees it change, and collapsing it leaves scrollTop where
    // it was, so no scroll event fires either: the reader ends up at the
    // bottom with "Jump to latest" still showing. Watch the list's border box
    // for that, and only re-measure (the iOS resize preserver above stays on
    // content-box changes, as before).
    const bufferObserver = new ResizeObserver(() => {
      if (resizeFrame !== undefined) return
      resizeFrame = requestAnimationFrame(() => {
        resizeFrame = undefined
        checkOverflow()
      })
    })
    let mutationDebounceTimer: ReturnType<typeof setTimeout> | null = null
    // The list can be swapped under the scroller (a skeleton, then the
    // thread), so follow whichever element is its first child now.
    let bufferTarget: Element | null = null
    const followList = () => {
      const list = el.firstElementChild
      if (list === bufferTarget) return
      if (bufferTarget) bufferObserver.unobserve(bufferTarget)
      bufferTarget = list
      if (list) bufferObserver.observe(list, { box: "border-box" })
    }
    const mutationObserver = new MutationObserver(() => {
      followList()
      if (mutationDebounceTimer) clearTimeout(mutationDebounceTimer)
      mutationDebounceTimer = setTimeout(() => {
        mutationDebounceTimer = null
        checkOverflow()
      }, 80)
    })
    observer.observe(el)
    if (el.firstElementChild) {
      observer.observe(el.firstElementChild)
    }
    followList()
    mutationObserver.observe(el, {
      childList: true,
      characterData: true,
      subtree: true,
    })
    return () => {
      if (mutationDebounceTimer) clearTimeout(mutationDebounceTimer)
      if (resizeFrame !== undefined) cancelAnimationFrame(resizeFrame)
      observer.disconnect()
      bufferObserver.disconnect()
      nativeResize?.dispose()
      mutationObserver.disconnect()
    }
  })

  const scrollToBottom = () => {
    if (!scrollContainerRef) return
    hideScrollToBottom()
    const behavior = prefersReducedMotion() ? "auto" : "smooth"
    // The latest message, not the end of the scroller: while a reply streams
    // the list ends in a viewport of empty buffer, and landing at its end
    // shows nothing at all until the reply has grown past it. This is the
    // same bottom checkOverflow measures the control's visibility against.
    const { scrollHeight, clientHeight } = scrollContainerRef
    scrollContainerRef.scrollTo({
      top: Math.max(0, scrollHeight - clientHeight - gestureBufferPx()),
      behavior,
    })
    if (behavior === "auto") {
      scrollResetGuard?.remember()
    }
    // Resume following: clear any mid-stream reader anchor so the per-token
    // restore stops yanking the reader back to where they had scrolled. Without
    // this, tapping "jump to latest" during a stream scrolls down and then the
    // next token snaps the reader back up — the affordance silently fails at the
    // exact moment it's needed. The listener lives in ChatFeed's MessagesList.
    clearChatStreamReaderSnapshot()
    document.dispatchEvent(new CustomEvent("ditto:resume-follow"))
  }

  // Beyond this many viewports a smooth scroll is a long blurred flight that
  // lands wherever late-sizing rows leave it; jump there instead.
  const SMOOTH_JUMP_MAX_VIEWPORTS = 3

  const scrollToOffset = (top: number) => {
    if (!scrollContainerRef) return
    cancelReadyScroll()
    const maxScroll = Math.max(
      0,
      scrollContainerRef.scrollHeight - scrollContainerRef.clientHeight
    )
    const target = Math.min(Math.max(0, top), maxScroll)
    const distance = Math.abs(target - scrollContainerRef.scrollTop)
    // An arrival at the very top is what the reset guard exists to revert, and
    // its grace for intended ones is shorter than a smooth scroll can take.
    const instant =
      prefersReducedMotion() ||
      target <= 2 ||
      distance > scrollContainerRef.clientHeight * SMOOTH_JUMP_MAX_VIEWPORTS
    scrollResetGuard?.reset(target)
    scrollContainerRef.scrollTo({
      top: target,
      behavior: instant ? "auto" : "smooth",
    })
  }

  const activateScrollToBottom = () => {
    triggerHaptic(HapticPattern.Light)
    scrollToBottom()
  }

  const scrollControlLabel = () =>
    props.isStreaming
      ? t(msg("Assistant is responding — jump to latest"))
      : A11Y_CONSTANTS.SCROLL_TO_BOTTOM_LABEL

  const scrollControlDescription = () =>
    props.isStreaming
      ? t(
          msg(
            "A response is still streaming below. Activates to jump to the latest message and resume following."
          )
        )
      : A11Y_CONSTANTS.SCROLL_TO_BOTTOM_DESCRIPTION

  createEffect(
    () => ({
      notify: props.onScrollControlChange,
      control: {
        visible: showScrollToBottom(),
        isStreaming: !!props.isStreaming,
        label: scrollControlLabel(),
        description: scrollControlDescription(),
        activate: activateScrollToBottom,
      },
    }),
    ({ notify, control }) => {
      notify?.(control)
    }
  )

  createEffect(
    () => [props.onAtTopChange, isAtTop()] as const,
    ([notify, atTop]) => {
      notify?.(atTop)
    }
  )

  onCleanup(() => {
    props.onScrollControlChange?.(null)
    props.onAtTopChange?.(false)
  })

  // Mobile scroll selection fix (#549)
  onSettled(() => {
    const el = scrollContainerRef
    if (!el) return

    let touchStartY = 0
    let touchStartX = 0
    let selectionCleared = false
    const SCROLL_INTENT_THRESHOLD = 8

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        touchStartY = e.touches[0].clientY
        touchStartX = e.touches[0].clientX
        selectionCleared = false
      }
    }

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1 || selectionCleared) return
      const dy = Math.abs(e.touches[0].clientY - touchStartY)
      const dx = Math.abs(e.touches[0].clientX - touchStartX)
      if (dy > SCROLL_INTENT_THRESHOLD && dy > dx) {
        const sel = window.getSelection()
        if (sel && sel.toString().length > 0) {
          sel.removeAllRanges()
        }
        selectionCleared = true
      }
    }

    el.addEventListener("touchstart", handleTouchStart, { passive: true })
    el.addEventListener("touchmove", handleTouchMove, { passive: true })
    return () => {
      el.removeEventListener("touchstart", handleTouchStart)
      el.removeEventListener("touchmove", handleTouchMove)
    }
  })

  onSettled(() => {
    const initialHeight = window.innerHeight
    let isKeyboardVisible = false
    let previousDiff = 0

    const handleResize = () => {
      const currentHeight = window.innerHeight
      const heightDiff = initialHeight - currentHeight

      if (
        Math.abs(heightDiff - previousDiff) <
        SCROLL_CONSTANTS.KEYBOARD_HEIGHT_CHANGE_THRESHOLD
      ) {
        return
      }
      previousDiff = heightDiff

      if (heightDiff > SCROLL_CONSTANTS.MIN_KEYBOARD_HEIGHT) {
        if (!isKeyboardVisible) {
          isKeyboardVisible = true
          if (scrollButtonRef) {
            scrollButtonRef.style.bottom = `${heightDiff + UI_CONSTANTS.KEYBOARD_BUTTON_OFFSET}px`
            scrollButtonRef.style.transition = UI_CONSTANTS.BUTTON_TRANSITION_UP
          }
        }
      } else if (isKeyboardVisible) {
        isKeyboardVisible = false
        if (scrollButtonRef) {
          scrollButtonRef.style.bottom = ""
          scrollButtonRef.style.transition = UI_CONSTANTS.BUTTON_TRANSITION_DOWN
        }
      }
    }

    window.addEventListener("resize", handleResize)
    return () => window.removeEventListener("resize", handleResize)
  })

  return (
    <div
      class={props.class}
      style={props.style}
      role={props.role}
      aria-label={props["aria-label"]}
      // role="log" carries an implicit aria-live="polite"; without this, the
      // streaming message's per-token innerHTML churn is announced token-by-token
      // ("spamming on every token"). Marking the log busy while streaming makes
      // assistive tech withhold updates and present the COMPLETED response once
      // when busy clears.
      aria-busy={props.isStreaming ? "true" : undefined}
    >
      <div
        ref={scrollContainerRef}
        class={props.scrollViewClassName || "custom-scroll-view"}
        onScroll={handleScroll}
        style={{
          "overflow-y": "auto",
          height: "100%",
          position: "relative",
        }}
      >
        {props.children}
      </div>

      {props.overlay?.({
        container: () => scrollContainerRef,
        scrollToOffset,
        scrollToLatest: activateScrollToBottom,
      })}

      <Show when={showScrollToBottom() && !props.externalScrollControl}>
        <button
          ref={scrollButtonRef}
          class={cn(
            "follow-button",
            props.isStreaming && "follow-button--streaming"
          )}
          onClick={(e) => {
            e.stopPropagation()
            e.preventDefault()
            activateScrollToBottom()
          }}
          aria-label={scrollControlLabel()}
          aria-describedby="scroll-to-bottom-description"
          style={{
            visibility: "visible",
            display: "flex",
            "pointer-events": "auto",
            "box-shadow": "0 2px 10px rgba(0, 0, 0, 0.3)",
            "touch-action": "none",
            "font-size": "var(--font-size-default)",
          }}
          onTouchStart={(e) => {
            e.stopPropagation()
          }}
        >
          {/* Always just the chevron in a circle. While streaming the button
              stays fully opaque and its label/description change, but it shows
              no typing indicator. */}
          <ChevronDown size={18} class="shrink-0" />
          <span id="scroll-to-bottom-description" class="sr-only">
            {scrollControlDescription()}
          </span>
        </button>
      </Show>
    </div>
  )
}

export default CustomScrollToBottom
