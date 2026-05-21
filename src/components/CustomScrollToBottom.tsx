import {
  type Component,
  createEffect,
  createSignal,
  JSX,
  on,
  onCleanup,
  Show,
} from "solid-js"
import "./ChatFeed.css"
import { ChevronDown } from "lucide-solid"
import { useReducedMotion } from "@/hooks/useMediaQuery"
import {
  captureChatScrollState,
  type ChatScrollSnapshot,
  restoreChatScrollState,
} from "@/lib/chat-scroll"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import {
  A11Y_CONSTANTS,
  SCROLL_CONSTANTS,
  UI_CONSTANTS,
} from "./ChatFeed/constants"

// Simplified CustomScrollToBottom props
interface CustomScrollToBottomProps {
  children: JSX.Element
  class?: string
  style?: JSX.CSSProperties
  scrollViewClassName?: string
  // ARIA attributes for accessibility
  role?: JSX.AriaAttributes["role"]
  "aria-label"?: JSX.AriaAttributes["aria-label"]
  /** When this changes from false to true, scroll to bottom. Use for content transitions (e.g., skeleton → messages) */
  scrollOnReady?: boolean
  /** Resets same-container scroll stability history when the logical feed changes. */
  scrollStabilityKey?: string
}

/**
 * CustomScrollToBottom - Geometry-only scroll wrapper
 *
 * Design invariants:
 * - NO auto-scroll during streaming - user scroll always wins
 * - NO "stickiness" logic - pure geometry check for button visibility
 * - Browser scroll anchoring DISABLED (overflow-anchor: none in ChatFeed.css)
 *   to prevent fighting with JS scroll during boot/streaming
 *
 * Responsibilities:
 * 1. Initial scroll to bottom after content loads (runs once)
 * 2. Show scroll-to-bottom button when: overflow exists AND user scrolled away from bottom
 * 3. Handle user-triggered scroll-to-bottom on button click
 * 4. Handle mobile keyboard offset for button positioning
 */
const CustomScrollToBottom: Component<CustomScrollToBottomProps> = (props) => {
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let scrollContainerRef!: HTMLDivElement
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let scrollButtonRef!: HTMLButtonElement
  const prefersReducedMotion = useReducedMotion()
  const [showScrollToBottom, setShowScrollToBottom] = createSignal(false)
  let lastStableSnapshot: ChatScrollSnapshot | null = null
  let userScrollIntentUntil = 0
  let restoreQueued = false

  const markUserScrollIntent = () => {
    userScrollIntentUntil = Date.now() + 1000
  }

  const shouldTreatAsGhostTopReset = (snapshot: ChatScrollSnapshot) => {
    if (!lastStableSnapshot) return false
    if (Date.now() <= userScrollIntentUntil) return false
    if (!snapshot.wasAtTop) return false
    if (snapshot.maxScroll < 300) return false
    if (lastStableSnapshot.wasAtTop) return false
    return lastStableSnapshot.scrollTop > 120
  }

  const shouldTreatAsTransientCollapse = (snapshot: ChatScrollSnapshot) => {
    if (!lastStableSnapshot) return false
    if (Date.now() <= userScrollIntentUntil) return false
    if (lastStableSnapshot.wasAtTop) return false
    if (lastStableSnapshot.maxScroll < 300) return false
    return snapshot.maxScroll < lastStableSnapshot.maxScroll * 0.25
  }

  const queueGhostTopRestore = () => {
    if (restoreQueued || !lastStableSnapshot?.anchor || !scrollContainerRef) {
      return
    }

    restoreQueued = true
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        restoreQueued = false
        if (!scrollContainerRef || !lastStableSnapshot) return

        const currentSnapshot = captureChatScrollState(scrollContainerRef)
        if (!currentSnapshot || !shouldTreatAsGhostTopReset(currentSnapshot)) {
          return
        }

        const restored = restoreChatScrollState(lastStableSnapshot, {
          container: scrollContainerRef,
          mode: "anchor-only",
        })
        if (restored) {
          lastStableSnapshot = captureChatScrollState(scrollContainerRef)
          checkOverflow()
        }
      })
    })
  }

  const recordStableSnapshot = () => {
    if (!scrollContainerRef) return
    const snapshot = captureChatScrollState(scrollContainerRef)
    if (!snapshot) return

    if (shouldTreatAsGhostTopReset(snapshot)) {
      queueGhostTopRestore()
      return
    }

    if (shouldTreatAsTransientCollapse(snapshot)) {
      return
    }

    lastStableSnapshot = snapshot
  }

  // Scroll to bottom when scrollOnReady transitions from false to true (e.g., messages finish loading)
  // Uses requestAnimationFrame to ensure DOM has updated before scrolling
  // Only triggers on false→true transitions to prevent unnecessary scrolls during reactive updates
  createEffect(
    on(
      () => props.scrollOnReady,
      (isReady, wasReady) => {
        // Only scroll when transitioning from false to true
        if (isReady && !wasReady) {
          const el = scrollContainerRef
          if (!el) return

          requestAnimationFrame(() => {
            // Instant scroll (no animation) for initial load
            el.scrollTop = el.scrollHeight
            lastStableSnapshot = captureChatScrollState(el)
          })
        }
      }
    )
  )

  // Pure geometry check - show button only when overflow exists AND user scrolled away from bottom
  // With normal column flow: scrollTop = 0 is visual top, scrollHeight - clientHeight is max scroll
  const checkOverflow = () => {
    if (!scrollContainerRef) return
    const { scrollTop, scrollHeight, clientHeight } = scrollContainerRef
    // Natural scroll math: distance from bottom = total scrollable - current scroll position
    const distanceFromBottom = scrollHeight - scrollTop - clientHeight
    const isAtBottom =
      distanceFromBottom < SCROLL_CONSTANTS.DISTANCE_FROM_BOTTOM_TOLERANCE
    const hasOverflow = scrollHeight > clientHeight
    // Only show button when there's overflow AND user is not at bottom
    setShowScrollToBottom(hasOverflow && !isAtBottom)
    recordStableSnapshot()
  }

  const handleScroll = checkOverflow

  // Check overflow on content size changes (e.g., welcome dashboard loads, messages arrive)
  // This ensures the button appears even before the user scrolls
  createEffect(() => {
    const el = scrollContainerRef
    if (!el) return
    const observer = new ResizeObserver(() => checkOverflow())
    const mutationObserver = new MutationObserver(() => checkOverflow())
    // Observe both the container and its first child (content) for size changes
    observer.observe(el)
    if (el.firstElementChild) {
      observer.observe(el.firstElementChild)
    }
    mutationObserver.observe(el, {
      childList: true,
      subtree: true,
    })
    onCleanup(() => {
      observer.disconnect()
      mutationObserver.disconnect()
    })
  })

  // Scroll to bottom on button click
  // With normal column flow: scrollHeight is visual bottom
  const scrollToBottom = () => {
    if (!scrollContainerRef) return
    const behavior = prefersReducedMotion() ? "auto" : "smooth"
    scrollContainerRef.scrollTo({
      top: scrollContainerRef.scrollHeight,
      behavior,
    })
    requestAnimationFrame(() => {
      if (scrollContainerRef) {
        lastStableSnapshot = captureChatScrollState(scrollContainerRef)
      }
    })
  }

  createEffect(
    on(
      () => props.scrollStabilityKey,
      () => {
        lastStableSnapshot = null
        restoreQueued = false
        requestAnimationFrame(() => {
          if (scrollContainerRef) {
            lastStableSnapshot = captureChatScrollState(scrollContainerRef)
          }
        })
      }
    )
  )

  // Mobile scroll selection fix (#549)
  // When a user starts selecting text and then scrolls, iOS/Android extend the
  // selection across all messages. We detect scroll intent (vertical movement > threshold)
  // and clear any active selection to prevent the "select all messages" bug.
  createEffect(() => {
    const el = scrollContainerRef
    if (!el) return

    let touchStartY = 0
    let touchStartX = 0
    // Only clear selection once per gesture to avoid fighting with intentional taps
    let selectionCleared = false
    // Threshold (px) before we treat the gesture as a scroll vs a tap/select
    // Lowered from 8 to 5 to detect vertical scroll intent earlier, preventing
    // the browser from extending text selection to off-screen content (#762)
    const SCROLL_INTENT_THRESHOLD = 5

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        markUserScrollIntent()
        touchStartY = e.touches[0].clientY
        touchStartX = e.touches[0].clientX
        selectionCleared = false
      }
    }

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1 || selectionCleared) return
      const dy = Math.abs(e.touches[0].clientY - touchStartY)
      const dx = Math.abs(e.touches[0].clientX - touchStartX)
      // Primarily vertical gesture = scroll intent
      if (dy > SCROLL_INTENT_THRESHOLD && dy > dx) {
        markUserScrollIntent()
        const sel = window.getSelection()
        if (sel && sel.toString().length > 0) {
          sel.removeAllRanges()
        }
        selectionCleared = true
      }
    }

    const handlePointerDown = (event: PointerEvent) => {
      if (event.target === el) {
        markUserScrollIntent()
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.target !== el) return
      if (
        [
          "ArrowDown",
          "ArrowUp",
          "End",
          "Home",
          "PageDown",
          "PageUp",
          " ",
        ].includes(event.key)
      ) {
        markUserScrollIntent()
      }
    }

    el.addEventListener("touchstart", handleTouchStart, { passive: true })
    el.addEventListener("touchmove", handleTouchMove, { passive: true })
    el.addEventListener("wheel", markUserScrollIntent, { passive: true })
    el.addEventListener("pointerdown", handlePointerDown, { passive: true })
    el.addEventListener("keydown", handleKeyDown)
    onCleanup(() => {
      el.removeEventListener("touchstart", handleTouchStart)
      el.removeEventListener("touchmove", handleTouchMove)
      el.removeEventListener("wheel", markUserScrollIntent)
      el.removeEventListener("pointerdown", handlePointerDown)
      el.removeEventListener("keydown", handleKeyDown)
    })
  })

  // Mobile keyboard handling - adjust button position when keyboard appears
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
      } else {
        if (isKeyboardVisible) {
          isKeyboardVisible = false
          if (scrollButtonRef) {
            scrollButtonRef.style.bottom = ""
            scrollButtonRef.style.transition =
              UI_CONSTANTS.BUTTON_TRANSITION_DOWN
          }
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

      <Show when={showScrollToBottom()}>
        <button
          ref={scrollButtonRef}
          class="follow-button"
          onClick={(e) => {
            e.stopPropagation()
            e.preventDefault()
            triggerHaptic(HapticPattern.Light)
            scrollToBottom()
          }}
          role="button"
          aria-label={A11Y_CONSTANTS.SCROLL_TO_BOTTOM_LABEL}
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
          <ChevronDown size={18} />
          <span id="scroll-to-bottom-description" class="sr-only">
            {A11Y_CONSTANTS.SCROLL_TO_BOTTOM_DESCRIPTION}
          </span>
        </button>
      </Show>
    </div>
  )
}

export default CustomScrollToBottom
