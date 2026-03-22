import {
  type Component,
  createEffect,
  createSignal,
  JSX,
  on,
  Show,
} from "solid-js"
import "./ChatFeed.css"
import { ChevronDown } from "lucide-solid"
import { useReducedMotion } from "@/hooks/useMediaQuery"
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
  }

  const handleScroll = checkOverflow

  // Check overflow on content size changes (e.g., welcome dashboard loads, messages arrive)
  // This ensures the button appears even before the user scrolls
  createEffect(() => {
    const el = scrollContainerRef
    if (!el) return
    const observer = new ResizeObserver(() => checkOverflow())
    // Observe both the container and its first child (content) for size changes
    observer.observe(el)
    if (el.firstElementChild) {
      observer.observe(el.firstElementChild)
    }
    return () => observer.disconnect()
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
  }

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
      // Primarily vertical gesture = scroll intent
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
    return () => {
      window.removeEventListener("resize", handleResize)
    }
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
