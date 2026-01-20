import {
  type Component,
  createEffect,
  createSignal,
  JSX,
  type Ref,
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

// Custom hook for timeout cleanup management
export function useTimeoutCleanup() {
  let timeoutsRef: Set<NodeJS.Timeout> = new Set()
  const addTimeout = (timeout: NodeJS.Timeout) => {
    timeoutsRef.add(timeout)
  }
  const clearAllTimeouts = () => {
    timeoutsRef.forEach((timeout) => clearTimeout(timeout))
    timeoutsRef.clear()
  }
  createEffect(() => {
    return () => {
      clearAllTimeouts()
    }
  })
  return { addTimeout, clearAllTimeouts }
}

// Simplified CustomScrollToBottom props
export interface CustomScrollToBottomProps {
  children: JSX.Element
  onScroll?: (e: Event) => void
  class?: string
  style?: JSX.CSSProperties
  scrollViewClassName?: string
  // Optional: expose internal scroll container ref to parent
  scrollContainerRefExternal?: Ref<HTMLDivElement>
  // Messages array to detect optimistic state (for button appearance)
  hasOptimisticMessages?: boolean
  // ARIA attributes for accessibility
  role?: JSX.AriaAttributes["role"]
  "aria-label"?: string
}

/**
 * Simplified CustomScrollToBottom - ChatGPT-style architecture
 *
 * Relies on CSS `overflow-anchor: auto` (in ChatFeed.css) for scroll anchoring.
 * Only responsibilities:
 * 1. Track if user scrolled away from bottom → show scroll-to-bottom button
 * 2. Handle scroll button click
 * 3. Handle mobile keyboard offset for button positioning
 */
const CustomScrollToBottom: Component<CustomScrollToBottomProps> = (props) => {
  let scrollContainerRef!: HTMLDivElement
  let scrollButtonRef!: HTMLButtonElement
  const prefersReducedMotion = useReducedMotion()

  const [showScrollToBottom, setShowScrollToBottom] = createSignal(false)

  // Simple scroll handler - just check distance from bottom for button visibility
  // With column-reverse: scrollTop near 0 = at visual bottom
  const handleScroll = (e: Event) => {
    if (!scrollContainerRef) return

    const { scrollTop } = scrollContainerRef
    // With column-reverse, scrollTop = 0 is visual bottom, negative values scroll up
    const distanceFromBottom = Math.abs(scrollTop)
    const isNearBottom =
      distanceFromBottom < SCROLL_CONSTANTS.DISTANCE_FROM_BOTTOM_TOLERANCE

    setShowScrollToBottom(!isNearBottom)

    props.onScroll?.(e)
  }

  // Scroll to bottom on button click
  // With column-reverse: scrollTop = 0 is visual bottom
  const scrollToBottom = () => {
    if (!scrollContainerRef) return

    const behavior = prefersReducedMotion() ? "auto" : "smooth"
    scrollContainerRef.scrollTo({
      top: 0,
      behavior,
    })
  }

  // Initial scroll to bottom
  // With column-reverse: scrollTop = 0 is visual bottom (start position)
  createEffect(() => {
    if (scrollContainerRef) {
      // Scroll to bottom immediately on mount
      scrollContainerRef.scrollTop = 0
    }
  })

  // Expose scroll container ref to parent
  createEffect(() => {
    if (props.scrollContainerRefExternal) {
      props.scrollContainerRefExternal = scrollContainerRef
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
