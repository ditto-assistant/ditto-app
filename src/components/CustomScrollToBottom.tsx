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
import { scrollChatFeedToBottom } from "@/lib/chat-scroll"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import {
  A11Y_CONSTANTS,
  SCROLL_CONSTANTS,
  UI_CONSTANTS,
} from "./ChatFeed/constants"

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
}

/**
 * CustomScrollToBottom - Geometry-only scroll wrapper
 *
 * Scroll preservation for layout mutations (finalize, buffer collapse, pagination)
 * lives in chat-scroll.ts and call sites — not here.
 *
 * Responsibilities:
 * 1. Initial scroll to bottom after content loads (scrollOnReady false→true)
 * 2. Scroll-to-bottom button when overflow exists and user is away from bottom
 * 3. Mobile keyboard offset for button positioning
 * 4. Text-selection fix during touch scroll (#549)
 */
const CustomScrollToBottom: Component<CustomScrollToBottomProps> = (props) => {
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let scrollContainerRef!: HTMLDivElement
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let scrollButtonRef!: HTMLButtonElement
  const prefersReducedMotion = useReducedMotion()
  const [showScrollToBottom, setShowScrollToBottom] = createSignal(false)

  let hasScrolledOnReady = false
  let stopReadyBottomPin: (() => void) | undefined

  onCleanup(() => {
    stopReadyBottomPin?.()
  })

  const startReadyBottomPin = () => {
    const el = scrollContainerRef
    if (!el) return

    stopReadyBottomPin?.()

    let stopped = false
    let stableTimer: ReturnType<typeof setTimeout> | undefined
    let maxTimer: ReturnType<typeof setTimeout> | undefined
    let rafId = 0

    const stop = () => {
      if (stopped) return
      stopped = true
      if (stableTimer) clearTimeout(stableTimer)
      if (maxTimer) clearTimeout(maxTimer)
      cancelAnimationFrame(rafId)
      mutationObserver.disconnect()
      resizeObserver.disconnect()
      el.removeEventListener("wheel", stop)
      el.removeEventListener("touchstart", stop)
      el.removeEventListener("pointerdown", stop)
      el.removeEventListener("keydown", stop)
      el.removeEventListener("ditto:simulated-user-scroll", stop)
      if (stopReadyBottomPin === stop) {
        stopReadyBottomPin = undefined
      }
    }

    const pin = () => {
      if (stopped || scrollContainerRef !== el) {
        stop()
        return
      }
      scrollChatFeedToBottom(el)
    }

    const markUnstable = () => {
      pin()
      if (stableTimer) clearTimeout(stableTimer)
      stableTimer = setTimeout(stop, 320)
    }

    const mutationObserver = new MutationObserver(markUnstable)
    const resizeObserver = new ResizeObserver(markUnstable)

    stopReadyBottomPin = stop
    mutationObserver.observe(el, { childList: true, subtree: true })
    resizeObserver.observe(el)
    if (el.firstElementChild) {
      resizeObserver.observe(el.firstElementChild)
    }

    el.addEventListener("wheel", stop, { passive: true })
    el.addEventListener("touchstart", stop, { passive: true })
    el.addEventListener("pointerdown", stop)
    el.addEventListener("keydown", stop)
    el.addEventListener("ditto:simulated-user-scroll", stop)

    pin()
    queueMicrotask(pin)
    rafId = requestAnimationFrame(() => {
      if (scrollContainerRef !== el) return
      pin()
      rafId = requestAnimationFrame(() => {
        if (scrollContainerRef === el) {
          pin()
        }
      })
    })
    stableTimer = setTimeout(stop, 320)
    maxTimer = setTimeout(stop, 1200)
  }

  createEffect(
    on(
      () => [props.scrollOnReady, props.resetKey ?? null] as const,
      ([isReady, resetKey], was) => {
        const [, prevResetKey] = was ?? [false, undefined]
        const resetChanged = resetKey !== prevResetKey
        const readyChangedToTrue = isReady && !was?.[0]

        if (resetChanged && resetKey !== undefined) {
          hasScrolledOnReady = false
        }

        if (
          isReady &&
          (readyChangedToTrue || resetChanged) &&
          scrollContainerRef &&
          !hasScrolledOnReady
        ) {
          hasScrolledOnReady = true
          startReadyBottomPin()
        }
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
    setShowScrollToBottom(hasOverflow && !isAtBottom)
  }

  const handleScroll = checkOverflow

  createEffect(() => {
    const el = scrollContainerRef
    if (!el) return
    const observer = new ResizeObserver(() => checkOverflow())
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
      subtree: true,
    })
    onCleanup(() => {
      if (mutationDebounceTimer) clearTimeout(mutationDebounceTimer)
      observer.disconnect()
      mutationObserver.disconnect()
    })
  })

  const scrollToBottom = () => {
    if (!scrollContainerRef) return
    const behavior = prefersReducedMotion() ? "auto" : "smooth"
    scrollContainerRef.scrollTo({
      top: scrollContainerRef.scrollHeight,
      behavior,
    })
  }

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
