import {
  type Component,
  createEffect,
  createSignal,
  JSX,
  on,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import "./ChatFeed.css"
import { ChevronDown } from "@/components/v2/V2AppIcons"
import { useReducedMotion } from "@/hooks/useMediaQuery"
import { msg, useT } from "@/i18n"
import { cn } from "@/lib/utils"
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

// Re-pin tuning for the fresh-load bottom latch (see scheduleReadyScrollToBottom).
// After the initial pin settles we keep nudging to the bottom while the feed is
// still growing, then retire once it has been stable for SETTLE_MS — or after
// MAX_MS no matter what, so a perpetually-growing feed can't trap the latch.
const READY_REPIN_SETTLE_MS = 600
const READY_REPIN_MAX_MS = 4000
const SCROLL_DIRECTION_THRESHOLD_PX = 2

type ReaderScrollDirection = "toward-history" | "toward-latest"

interface CustomScrollToBottomProps {
  children: JSX.Element
  class?: string
  style?: JSX.CSSProperties
  scrollViewClassName?: string
  role?: JSX.AriaAttributes["role"]
  "aria-label"?: JSX.AriaAttributes["aria-label"]
  /** When this changes from false to true, scroll to bottom once (initial load). */
  scrollOnReady?: boolean
  /** Unique identifier that resets the once-per-mount scroll guard when it changes. */
  resetKey?: string | null
  /** A changing value requests a fresh, guarded scroll to the latest content. */
  scrollRequestKey?: string | number | null
  /**
   * Whether the assistant is currently streaming a reply. When true and the
   * reader starts scrolling back toward the latest message, the jump button
   * signals that a response is in progress out of view.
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
 * lives in chat-scroll.ts and call sites — not here.
 *
 * Responsibilities:
 * 1. Initial scroll to bottom after content loads (scrollOnReady false→true)
 * 2. Scroll-to-bottom button after an away reader starts scrolling back down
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
  let readerScrollDirection: ReaderScrollDirection | null = null
  let touchDirectionY: number | undefined
  let pointerScrollActive = false
  let pointerScrollTop = 0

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

  const resetReaderScrollDirection = () => {
    readerScrollDirection = null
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

  onMount(() => {
    scrollResetGuard = installScrollResetGuard(scrollContainerRef, {
      restoreFrames: 1,
      restoreWindowFrames: 180,
    })
    checkOverflow()
  })

  onCleanup(() => {
    cancelReadyScroll()
    scrollResetGuard?.dispose()
    scrollResetGuard = undefined
  })

  createEffect(
    on(
      () => [props.scrollOnReady, props.resetKey ?? null] as const,
      ([isReady, resetKey], was) => {
        const [, prevResetKey] = was ?? [false, undefined]

        if (resetKey !== prevResetKey && resetKey !== undefined) {
          resetReaderScrollDirection()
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
  )

  createEffect(
    on(
      () => props.scrollRequestKey ?? null,
      (requestKey) => {
        if (requestKey === null || !scrollContainerRef) return

        hasScrolledOnReady = false
        resetReaderScrollDirection()
        cancelReadyScroll()
        scrollResetGuard?.reset(0)
        scheduleReadyScrollToBottom()
      }
    )
  )

  const checkOverflow = () => {
    if (!scrollContainerRef) return
    const { scrollTop, scrollHeight, clientHeight } = scrollContainerRef
    const distanceFromBottom = scrollHeight - scrollTop - clientHeight
    const isAtBottom =
      distanceFromBottom < SCROLL_CONSTANTS.DISTANCE_FROM_BOTTOM_TOLERANCE
    const hasOverflow = scrollHeight > clientHeight
    setIsAtTop(scrollTop < SCROLL_CONSTANTS.DISTANCE_FROM_BOTTOM_TOLERANCE)
    if (!hasOverflow || isAtBottom) {
      resetReaderScrollDirection()
      return
    }
    setShowScrollToBottom(readerScrollDirection === "toward-latest")
  }

  const setReaderScrollDirection = (direction: ReaderScrollDirection) => {
    readerScrollDirection = direction
    checkOverflow()
  }

  const handleWheel = (event: WheelEvent) => {
    if (
      Math.abs(event.deltaY) < SCROLL_DIRECTION_THRESHOLD_PX ||
      Math.abs(event.deltaY) <= Math.abs(event.deltaX)
    ) {
      return
    }
    setReaderScrollDirection(
      event.deltaY > 0 ? "toward-latest" : "toward-history"
    )
  }

  const handleTouchStart = (event: TouchEvent) => {
    if (event.touches.length !== 1) return
    touchDirectionY = event.touches[0].clientY
  }

  const handleTouchMove = (event: TouchEvent) => {
    if (event.touches.length !== 1 || touchDirectionY === undefined) return
    const currentY = event.touches[0].clientY
    const deltaY = touchDirectionY - currentY
    if (Math.abs(deltaY) < SCROLL_DIRECTION_THRESHOLD_PX) return
    touchDirectionY = currentY
    setReaderScrollDirection(deltaY > 0 ? "toward-latest" : "toward-history")
  }

  const clearTouchDirection = () => {
    touchDirectionY = undefined
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null
    const tag = target?.tagName
    if (tag === "INPUT" || tag === "TEXTAREA" || target?.isContentEditable) {
      return
    }

    if (
      event.key === "ArrowDown" ||
      event.key === "PageDown" ||
      event.key === "End" ||
      ((event.key === " " || event.key === "Spacebar") && !event.shiftKey)
    ) {
      setReaderScrollDirection("toward-latest")
      return
    }

    if (
      event.key === "ArrowUp" ||
      event.key === "PageUp" ||
      event.key === "Home" ||
      ((event.key === " " || event.key === "Spacebar") && event.shiftKey)
    ) {
      setReaderScrollDirection("toward-history")
    }
  }

  const handlePointerDown = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") return
    pointerScrollActive = true
    pointerScrollTop = scrollContainerRef.scrollTop
  }

  const handleScroll = () => {
    if (pointerScrollActive) {
      const delta = scrollContainerRef.scrollTop - pointerScrollTop
      if (Math.abs(delta) >= SCROLL_DIRECTION_THRESHOLD_PX) {
        readerScrollDirection = delta > 0 ? "toward-latest" : "toward-history"
        pointerScrollTop = scrollContainerRef.scrollTop
      }
    }
    checkOverflow()
  }

  createEffect(() => {
    const finishPointerScroll = () => {
      pointerScrollActive = false
    }
    document.addEventListener("pointerup", finishPointerScroll)
    document.addEventListener("pointercancel", finishPointerScroll)
    onCleanup(() => {
      document.removeEventListener("pointerup", finishPointerScroll)
      document.removeEventListener("pointercancel", finishPointerScroll)
    })
  })

  createEffect(() => {
    const el = scrollContainerRef
    if (!el) return
    let resizeFrame: number | undefined
    const observer = new ResizeObserver(() => {
      // Measure/update outside ResizeObserver delivery: hidden-to-visible
      // startup layout can otherwise feed back into WebKit's resize loop.
      if (resizeFrame !== undefined) return
      resizeFrame = requestAnimationFrame(() => {
        resizeFrame = undefined
        checkOverflow()
      })
    })
    let mutationDebounceTimer: ReturnType<typeof setTimeout> | null = null
    const mutationObserver = new MutationObserver(() => {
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
    mutationObserver.observe(el, {
      childList: true,
      characterData: true,
      subtree: true,
    })
    onCleanup(() => {
      if (mutationDebounceTimer) clearTimeout(mutationDebounceTimer)
      if (resizeFrame !== undefined) cancelAnimationFrame(resizeFrame)
      observer.disconnect()
      mutationObserver.disconnect()
    })
  })

  const scrollToBottom = () => {
    if (!scrollContainerRef) return
    resetReaderScrollDirection()
    const behavior = prefersReducedMotion() ? "auto" : "smooth"
    scrollContainerRef.scrollTo({
      top: scrollContainerRef.scrollHeight,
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

  createEffect(() => {
    if (!props.onScrollControlChange) return

    props.onScrollControlChange({
      visible: showScrollToBottom(),
      isStreaming: !!props.isStreaming,
      label: scrollControlLabel(),
      description: scrollControlDescription(),
      activate: activateScrollToBottom,
    })
  })

  createEffect(() => props.onAtTopChange?.(isAtTop()))

  onCleanup(() => {
    props.onScrollControlChange?.(null)
    props.onAtTopChange?.(false)
  })

  // Mobile scroll selection fix (#549)
  createEffect(() => {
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
    onCleanup(() => {
      el.removeEventListener("touchstart", handleTouchStart)
      el.removeEventListener("touchmove", handleTouchMove)
    })
  })

  createEffect(() => {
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
    onCleanup(() => {
      window.removeEventListener("resize", handleResize)
    })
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
        onWheel={handleWheel}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={clearTouchDirection}
        onTouchCancel={clearTouchDirection}
        onKeyDown={handleKeyDown}
        onPointerDown={handlePointerDown}
        style={{
          "overflow-y": "auto",
          height: "100%",
          position: "relative",
        }}
      >
        {props.children}
      </div>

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
