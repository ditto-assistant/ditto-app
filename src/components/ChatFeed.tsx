import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import "./ChatFeed.css"
import { ChevronDown, ChevronUp, Loader2 } from "lucide-solid"
import { toast } from "sonner-solid"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useAuth } from "@/hooks/useAuth"
import {
  OptimisticMemory,
  useConversationHistory,
} from "@/hooks/useConversationHistory"
import { useReducedMotion } from "@/hooks/useMediaQuery"
import { createMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { getPlatformInfo } from "@/lib/platform"
import { getIsSidebarTransitioning } from "@/lib/scroll-preservation"
import {
  A11Y_CONSTANTS,
  SCROLL_CONSTANTS,
  UI_CONSTANTS,
} from "./ChatFeed/constants"
import type {
  CaptureScrollPositionFunction,
  CustomScrollToBottomProps,
  ForceScrollFunction,
  ScrollBehavior,
  ScrollToUserMessageFunction,
} from "./ChatFeed/types"
import ChatMessage from "./chat-message/ChatMessage"
import TypingIndicator from "./chat-message/TypingIndicator"
import MessageSkeleton from "./skeletons/MessageSkeleton"

// Custom hook for timeout cleanup management
function useTimeoutCleanup() {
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

const CustomScrollToBottom: Component<CustomScrollToBottomProps> = (props) => {
  let scrollContainerRef!: HTMLDivElement
  let scrollButtonRef!: HTMLButtonElement
  const prefersReducedMotion = useReducedMotion()
  const { addTimeout, clearAllTimeouts } = useTimeoutCleanup()

  // Signals
  const [showScrollToBottom, setShowScrollToBottom] = createSignal(false)
  const [isScrolledToBottom, setIsScrolledToBottom] = createSignal(true)
  // Anchor mode: when user sends a message, anchor it at top and let AI stream below
  // Setter used by cleanup effects, getter no longer needed since auto-scroll removed
  const [_isUserMessageAnchored, setIsUserMessageAnchored] = createSignal(false)

  // Ref variables for scroll state tracking
  let userScrollingManualRef = false
  let streamingTimeoutRef: NodeJS.Timeout | null = null

  // Explicit detach tracking for more reliable scroll-jacking prevention
  let isDetachedFromBottomRef = false
  let lastManualScrollAtRef: number = 0

  // Pagination scroll-block: Use a SIGNAL (not plain ref) so effects always read current value
  // Plain refs get captured in closures at scheduling time, signals are read at execution time
  const [isPaginationBlocked, setIsPaginationBlocked] = createSignal(false)
  let prevIsFetchingNextPageRef = false

  // Scroll position tracking
  let isInitialScrollRef = true
  let prevScrollTopRef = 0
  let scrollHeightRef = 0

  // Pagination scroll preservation using MutationObserver
  // This approach is more reliable than tracking prop changes because:
  // 1. It directly observes DOM changes, which is what matters for scroll preservation
  // 2. It works regardless of how SolidJS tracks reactive props
  let lastScrollHeightRef = 0
  let lastScrollTopRef = 0
  let mutationObserverRef: MutationObserver | null = null
  let isObservingRef = false

  // Set up MutationObserver to detect content being prepended
  const setupScrollPreservation = (container: HTMLDivElement) => {
    if (mutationObserverRef || isObservingRef) {
      return
    }

    mutationObserverRef = new MutationObserver(() => {
      const newScrollHeight = container.scrollHeight

      // Only process if we have captured scroll position (pagination in progress)
      if (lastScrollHeightRef === 0) {
        return
      }

      if (newScrollHeight > lastScrollHeightRef) {
        // Content was added - adjust scroll position
        const heightDifference = newScrollHeight - lastScrollHeightRef
        const newScrollTop = lastScrollTopRef + heightDifference

        container.scrollTop = newScrollTop

        // Reset captured position
        lastScrollHeightRef = 0
        lastScrollTopRef = 0
      }
    })

    mutationObserverRef.observe(container, {
      childList: true,
      subtree: true,
    })
    isObservingRef = true
  }

  // Capture scroll position SYNCHRONOUSLY - called by parent before pagination starts
  // This ensures position is captured BEFORE any async operations change the DOM
  const captureScrollPosition = () => {
    if (scrollContainerRef) {
      lastScrollHeightRef = scrollContainerRef.scrollHeight
      lastScrollTopRef = scrollContainerRef.scrollTop

      // Ensure MutationObserver is set up
      setupScrollPreservation(scrollContainerRef)
    }
  }

  // Expose capture function to parent via ref
  createEffect(() => {
    if (props.captureScrollPositionRef) {
      props.captureScrollPositionRef.current = captureScrollPosition
    }
  })

  // Track COMBINED isFetchingNextPage for blocking scroll-to-bottom
  // NOTE: We no longer capture position here - it's done synchronously via captureScrollPosition
  createEffect(() => {
    const currentlyFetching = props.isFetchingNextPage ?? false

    if (currentlyFetching && !prevIsFetchingNextPageRef) {
      // Pagination blocking started - set flag only (position already captured)
      setIsPaginationBlocked(true)
    } else if (!currentlyFetching && prevIsFetchingNextPageRef) {
      // Pagination blocking ended - clear flag after delay
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            setIsPaginationBlocked(false)
          })
        })
      })
      // Fallback: reset scroll refs after 2 seconds if MutationObserver didn't restore
      setTimeout(() => {
        if (lastScrollHeightRef !== 0) {
          lastScrollHeightRef = 0
          lastScrollTopRef = 0
        }
      }, 2000)
    }

    prevIsFetchingNextPageRef = currentlyFetching
  })

  // Define clearAllScrollFlags inside this component to access onManualScrollStateChange
  const clearAllScrollFlags = () => {
    userScrollingManualRef = false
    isDetachedFromBottomRef = false
    setIsUserMessageAnchored(false) // Exit anchor mode
    // Notify parent that manual scrolling has stopped
    props.onManualScrollStateChange?.(false)
  }

  let rafIdRef: number | null = null
  const cancelRaf = () => {
    if (rafIdRef !== null) {
      cancelAnimationFrame(rafIdRef)
      rafIdRef = null
    }
  }

  const scrollToBottom = (behavior: ScrollBehavior = "smooth") => {
    // Don't scroll during sidebar transition to prevent flicker
    if (getIsSidebarTransitioning()) return
    // Don't scroll to bottom during or shortly after pagination
    // Using isPaginationBlocked() signal ensures we read current value, not captured closure value
    // Also check isPaginatingNow prop to prevent scroll during active pagination restoration
    if (
      props.isFetchingNextPage ||
      isPaginationBlocked() ||
      props.isPaginatingNow
    )
      return
    if (!scrollContainerRef) return

    const scrollContainer = scrollContainerRef

    // Respect reduced motion preference
    const effectiveBehavior = prefersReducedMotion() ? "auto" : behavior

    // For immediate scrolling during streaming, reduce timeout
    const delay =
      effectiveBehavior === "auto"
        ? SCROLL_CONSTANTS.IMMEDIATE_SCROLL_DELAY
        : SCROLL_CONSTANTS.STANDARD_SCROLL_DELAY

    const timeout = setTimeout(() => {
      scrollContainer.scrollTo({
        top: scrollContainer.scrollHeight,
        behavior: effectiveBehavior,
      })
    }, delay)

    addTimeout(timeout)
  }

  // Scroll to user message at viewport top - ChatGPT-style anchoring
  const scrollToUserMessage: ScrollToUserMessageFunction = (
    targetElement: HTMLElement
  ) => {
    // Don't scroll during sidebar transition to prevent flicker
    if (getIsSidebarTransitioning()) return
    // Don't scroll during pagination
    if (
      props.isFetchingNextPage ||
      isPaginationBlocked() ||
      props.isPaginatingNow
    )
      return
    if (!scrollContainerRef || !targetElement) return

    // Activate anchor mode via signal (not ref - signals are read at execution time)
    setIsUserMessageAnchored(true)

    const scrollContainer = scrollContainerRef

    // Force layout recalc to ensure scrollHeight reflects spacer
    void scrollContainer.scrollHeight

    // Use offsetTop for document-relative positioning (not viewport-relative)
    // This correctly calculates scroll position regardless of current scroll state
    // offsetTop is relative to offsetParent - we need position relative to scroll container
    let targetBottom = targetElement.offsetHeight
    let element: HTMLElement | null = targetElement
    while (element && element !== scrollContainer) {
      targetBottom += element.offsetTop
      element = element.offsetParent as HTMLElement | null
    }

    // Scroll so the BOTTOM of the user message is at SCROLL_TOP_PADDING from viewport top
    // This pushes most of the user message off-screen, maximizing space for AI response
    const newScrollTop = targetBottom - SCROLL_CONSTANTS.SCROLL_TOP_PADDING
    const maxScroll =
      scrollContainer.scrollHeight - scrollContainer.clientHeight

    // Use direct scrollTop assignment for more reliable mobile behavior
    // scrollTo API can be finicky on iOS Safari
    const targetScrollTop = Math.min(maxScroll, Math.max(0, newScrollTop))
    scrollContainer.scrollTop = targetScrollTop
  }

  // Expose force scroll function to parent
  const forceScrollToBottom: ForceScrollFunction = () => {
    // Don't scroll during sidebar transition to prevent flicker
    if (getIsSidebarTransitioning()) return
    // Don't scroll to bottom during or shortly after pagination
    if (props.isFetchingNextPage || isPaginationBlocked()) return
    // Gate on detach state: don't force scroll if user is detached from bottom
    if (isDetachedFromBottomRef) {
      return
    }

    // Only clear manual scrolling flags if user hasn't intentionally scrolled up
    // This allows users to interrupt auto-scroll during streaming
    if (!userScrollingManualRef) {
      clearAllScrollFlags()
    } else {
      return
    }

    // Force scroll to bottom immediately, but only if user hasn't manually scrolled up
    if (scrollContainerRef && !userScrollingManualRef) {
      const timeout1 = setTimeout(
        () => scrollToBottom("auto"),
        SCROLL_CONSTANTS.STANDARD_SCROLL_DELAY
      )
      const timeout2 = setTimeout(
        () => scrollToBottom("auto"),
        SCROLL_CONSTANTS.INITIAL_SCROLL_DELAY + 50
      )
      const timeout3 = setTimeout(
        () => scrollToBottom("auto"),
        SCROLL_CONSTANTS.INITIAL_SCROLL_DELAY * 3
      )

      addTimeout(timeout1)
      addTimeout(timeout2)
      addTimeout(timeout3)
    }
  }

  createEffect(() => {
    if (props.forceScrollToBottomRef) {
      props.forceScrollToBottomRef.current = forceScrollToBottom
    }

    // Expose scroll to user message function to parent
    if (props.scrollToUserMessageRef) {
      props.scrollToUserMessageRef.current = scrollToUserMessage
    }

    // expose internal scroll container to parent
    if (props.scrollContainerRefExternal) {
      props.scrollContainerRefExternal.current = scrollContainerRef
    }

    if (scrollContainerRef) {
      if (isInitialScrollRef) {
        // Force immediate scroll to bottom on initial load
        scrollToBottom("auto")
        // Double-check to ensure we're fully at bottom
        const timeout = setTimeout(
          () => scrollToBottom("auto"),
          SCROLL_CONSTANTS.INITIAL_SCROLL_DELAY
        )
        addTimeout(timeout)
        isInitialScrollRef = false
      }

      let scrollTimer: NodeJS.Timeout | null = null

      const trackUserScrolling = () => {
        userScrollingManualRef = true
        if (scrollTimer) clearTimeout(scrollTimer)
        scrollTimer = setTimeout(() => {
          userScrollingManualRef = false
        }, SCROLL_CONSTANTS.USER_SCROLL_TIMEOUT)
      }

      // Store the ref value in a variable to avoid issues in cleanup function
      const currentScrollContainer = scrollContainerRef

      if (currentScrollContainer) {
        currentScrollContainer.addEventListener("scroll", trackUserScrolling)
      }

      return () => {
        if (currentScrollContainer) {
          currentScrollContainer.removeEventListener(
            "scroll",
            trackUserScrolling
          )
        }
        if (scrollTimer) clearTimeout(scrollTimer)
        if (streamingTimeoutRef) clearTimeout(streamingTimeoutRef)
      }
    }
  })

  createEffect(() => {
    const initialHeight = window.innerHeight
    let isKeyboardVisible = false
    let previousDiff = 0
    let scrollTimeout: NodeJS.Timeout | null = null

    const setScrolling = () => {
      userScrollingManualRef = true
      if (scrollTimeout) clearTimeout(scrollTimeout)
      scrollTimeout = setTimeout(() => {
        userScrollingManualRef = false
      }, SCROLL_CONSTANTS.USER_SCROLL_TIMEOUT)
    }

    // Store the ref value in a variable to avoid issues in cleanup function
    const currentScrollContainer = scrollContainerRef

    if (currentScrollContainer) {
      currentScrollContainer.addEventListener("scroll", setScrolling)
    }

    const handleResize = () => {
      if (userScrollingManualRef) return

      const currentHeight = window.innerHeight
      const heightDiff = initialHeight - currentHeight

      if (
        Math.abs(heightDiff - previousDiff) <
        SCROLL_CONSTANTS.KEYBOARD_HEIGHT_CHANGE_THRESHOLD
      )
        return
      previousDiff = heightDiff

      if (heightDiff > SCROLL_CONSTANTS.MIN_KEYBOARD_HEIGHT) {
        if (!isKeyboardVisible) {
          isKeyboardVisible = true

          // Use ref instead of DOM query
          const button = scrollButtonRef
          if (button) {
            button.style.bottom = `${heightDiff + UI_CONSTANTS.KEYBOARD_BUTTON_OFFSET}px`
            button.style.transition = UI_CONSTANTS.BUTTON_TRANSITION_UP
          }

          // Note: Removed auto-scroll on keyboard appear - user controls scrolling manually
        }
      } else {
        if (isKeyboardVisible) {
          isKeyboardVisible = false

          // Use ref instead of DOM query
          const button = scrollButtonRef
          if (button) {
            button.style.bottom = ""
            button.style.transition = UI_CONSTANTS.BUTTON_TRANSITION_DOWN
          }
        }
      }
    }

    window.addEventListener("resize", handleResize)
    return () => {
      window.removeEventListener("resize", handleResize)
      if (currentScrollContainer) {
        currentScrollContainer.removeEventListener("scroll", setScrolling)
      }
      if (scrollTimeout) clearTimeout(scrollTimeout)
    }
  })

  // RAF debounced scroll handler ref to prevent conflicts with streaming updates
  let scrollRafRef: number | null = null

  const handleScroll = (e: Event) => {
    if (!scrollContainerRef) return

    // Cancel any pending RAF callback
    if (scrollRafRef !== null) {
      cancelAnimationFrame(scrollRafRef)
    }

    // Defer heavy scroll logic to RAF to avoid conflicts with streaming updates
    scrollRafRef = requestAnimationFrame(() => {
      scrollRafRef = null

      if (!scrollContainerRef) return

      const scrollContainer = scrollContainerRef
      const scrollTop = scrollContainer.scrollTop
      const scrollHeight = scrollContainer.scrollHeight
      const clientHeight = scrollContainer.clientHeight

      const distanceFromBottom = scrollHeight - scrollTop - clientHeight
      const isBottom =
        distanceFromBottom < SCROLL_CONSTANTS.DISTANCE_FROM_BOTTOM_TOLERANCE

      // Detect scroll direction
      const isStreamingMode = streamingTimeoutRef !== null

      // Explicit detach tracking: check if user is detached from bottom
      // Detach when user scrolls away beyond DETACH_THRESHOLD, regardless of content changes
      const isDetached = distanceFromBottom > SCROLL_CONSTANTS.DETACH_THRESHOLD
      const isReattached =
        distanceFromBottom < SCROLL_CONSTANTS.REATTACH_THRESHOLD

      // Update detach state
      if (isDetached && !isDetachedFromBottomRef) {
        // User just detached - mark it and record timestamp
        isDetachedFromBottomRef = true
        lastManualScrollAtRef = Date.now()
        userScrollingManualRef = true
        props.onManualScrollStateChange?.(true)
      } else if (isReattached && isDetachedFromBottomRef) {
        // User returned to bottom - clear detach state
        const timeSinceLastScroll = Date.now() - lastManualScrollAtRef
        // Only reattach if enough time has passed (cooldown) or user is truly at bottom
        if (
          timeSinceLastScroll > SCROLL_CONSTANTS.MANUAL_SCROLL_COOLDOWN_MS ||
          distanceFromBottom < SCROLL_CONSTANTS.REATTACH_THRESHOLD
        ) {
          isDetachedFromBottomRef = false
          clearAllScrollFlags()
        }
      }

      // Legacy manual scroll detection for backward compatibility
      if (!isBottom && isScrolledToBottom()) {
        const contentUnchanged = scrollHeight === scrollHeightRef

        if (isStreamingMode) {
          const significantScrollUp =
            scrollTop <
            prevScrollTopRef - SCROLL_CONSTANTS.SIGNIFICANT_SCROLL_UP
          const awayFromBottom =
            distanceFromBottom > SCROLL_CONSTANTS.DISTANCE_FROM_BOTTOM_TOLERANCE

          if (significantScrollUp && awayFromBottom) {
            userScrollingManualRef = true
            setIsUserMessageAnchored(false) // Exit anchor mode on manual scroll up
            props.onManualScrollStateChange?.(true)
          }
        } else {
          const scrolledUp =
            scrollTop <
            prevScrollTopRef - SCROLL_CONSTANTS.SIGNIFICANT_SCROLL_UP
          if (scrolledUp && contentUnchanged) {
            userScrollingManualRef = true
            props.onManualScrollStateChange?.(true)
            const timeout = setTimeout(() => {
              userScrollingManualRef = false
              props.onManualScrollStateChange?.(false)
            }, SCROLL_CONSTANTS.MANUAL_SCROLL_CLEAR_TIMEOUT_NORMAL)
            addTimeout(timeout)
          }
        }
      }

      // If user scrolled back to bottom, clear all flags
      if (isReattached) {
        const isActuallyAtBottom =
          distanceFromBottom < SCROLL_CONSTANTS.REATTACH_THRESHOLD
        if (isActuallyAtBottom) {
          clearAllScrollFlags()
        }
      }

      setIsScrolledToBottom(isBottom)
      setShowScrollToBottom(!isBottom)

      prevScrollTopRef = scrollTop
      scrollHeightRef = scrollHeight

      if (props.onScroll) {
        props.onScroll(e)
      }
    })
  }

  // Streaming state management - NO auto-scroll-to-bottom behavior
  // User controls scrolling manually via the scroll-to-bottom button
  createEffect(
    on(
      () => props.hasOptimisticMessages,
      (hasOptimistic) => {
        // When streaming ends, cleanup
        if (!hasOptimistic) {
          if (streamingTimeoutRef) {
            clearTimeout(streamingTimeoutRef)
            streamingTimeoutRef = null
          }
          isDetachedFromBottomRef = false
          setIsUserMessageAnchored(false)
          cancelRaf()
          return
        }

        // Track streaming mode for UI state (e.g., follow button appearance)
        if (streamingTimeoutRef) {
          clearTimeout(streamingTimeoutRef)
        }
        streamingTimeoutRef = setTimeout(() => {
          streamingTimeoutRef = null
          setIsUserMessageAnchored(false)
          cancelRaf()
        }, SCROLL_CONSTANTS.STREAMING_MODE_TIMEOUT)

        if (props.onScrollComplete) {
          props.onScrollComplete()
        }
      }
    )
  )

  // Cleanup on unmount
  createEffect(() => {
    return () => {
      cancelRaf()
      clearAllTimeouts()
      // Cancel any pending scroll RAF
      if (scrollRafRef !== null) {
        cancelAnimationFrame(scrollRafRef)
        scrollRafRef = null
      }
    }
  })

  return (
    <div class={props.class} style={props.style}>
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
          class={`follow-button ${
            streamingTimeoutRef && !userScrollingManualRef
              ? "streaming-interrupted"
              : ""
          }`}
          onClick={(e) => {
            e.stopPropagation()
            e.preventDefault()
            triggerHaptic(HapticPattern.Light)
            // Clear all manual scrolling flags when user explicitly scrolls to bottom
            clearAllScrollFlags()
            scrollToBottom()
          }}
          role="button"
          aria-label={
            streamingTimeoutRef && !userScrollingManualRef
              ? "Auto-scroll interrupted - Click to resume following new messages"
              : A11Y_CONSTANTS.SCROLL_TO_BOTTOM_LABEL
          }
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
            {streamingTimeoutRef && !userScrollingManualRef
              ? "Auto-scroll was interrupted while new messages were being generated. Click to resume automatically following new messages."
              : A11Y_CONSTANTS.SCROLL_TO_BOTTOM_DESCRIPTION}
          </span>
        </button>
      </Show>
    </div>
  )
}

// Module-level state for pagination scroll restoration
// These persist across component remounts (which happen during pagination)
let paginationScrollCapture = {
  scrollHeight: 0,
  scrollTop: 0,
  isPending: false,
}

const ChatFeed: Component = () => {
  // Note: Don't destructure isLoading, isFetchingNextPage, hasNextPage as they are getters
  // and destructuring breaks SolidJS reactivity
  const conversationHistory = useConversationHistory()
  const { messages, optimisticMessage, fetchNextPage } = conversationHistory
  const { showMemoryNetwork } = createMemoryNetwork()
  const { isMobile, isIOS } = getPlatformInfo()
  const { isWaitingForResponse } = useComposeContext()
  const { isLoading: isAuthLoading } = useAuth()
  const prefersReducedMotion = useReducedMotion()

  // Pagination blocking signal - set IMMEDIATELY on button click, BEFORE async fetchNextPage
  // This prevents scroll-to-bottom during the async gap before isFetchingNextPage updates
  const [isPaginatingNow, setIsPaginatingNow] = createSignal(false)

  // Memoize reversed messages to prevent recreating array on every render
  // This is critical for SolidJS <For> to track items by reference
  const reversedMessages = createMemo(() => {
    // Reverse a copy to show oldest first (messages come in newest-first order)
    return [...messages()].reverse()
  })

  // Initialize last assistant message ID on mount or when messages first load
  createEffect(() => {
    if (messages().length > 0 && lastAssistantMessageIdRef === null) {
      // Find the last assistant message (messages are in reverse chronological order)
      const lastAssistantMessage = messages().find(
        (msg) => msg.output && msg.output.length > 0
      )
      if (lastAssistantMessage) {
        lastAssistantMessageIdRef = lastAssistantMessage.id
      }
    }
  })

  // Track streaming state (no auto-scroll - user controls scrolling manually)
  createEffect(() => {
    const isCurrentlyStreaming = isWaitingForResponse() || !!optimisticMessage()

    // Detect transition from streaming to not streaming
    if (wasStreamingRef && !isCurrentlyStreaming) {
      // Track last message ID for state management
      const lastAssistantMessage = messages().find(
        (msg) => msg.output && msg.output.length > 0
      )
      if (lastAssistantMessage) {
        lastAssistantMessageIdRef = lastAssistantMessage.id
      }

      // Animate spacer to 0 when streaming completes
      // This provides a smooth transition instead of abrupt content shift
      if (persistentSpacerHeight() > 0 && persistentSpacerRef) {
        // Use setAttribute for synchronous DOM update with transition
        const transition = prefersReducedMotion()
          ? "none"
          : "height 300ms ease-out"
        persistentSpacerRef.setAttribute(
          "style",
          `height: 0px; transition: ${transition};`
        )
        setPersistentSpacerHeight(0)
        initialSpacerHeightRef = 0
        // Reset message ID tracker so next message can create a new spacer
        spacerCreatedForMessageId = null
      }
    }

    wasStreamingRef = isCurrentlyStreaming
  })

  // Note: Removed auto-scroll event listener - user controls scrolling manually

  const [messagesVisible, setMessagesVisible] = createSignal(false)
  const forceScrollToBottomRef = { current: null as ForceScrollFunction | null }
  const scrollToUserMessageRef = {
    current: null as ScrollToUserMessageFunction | null,
  }
  const captureScrollPositionRef = {
    current: null as CaptureScrollPositionFunction | null,
  }
  const messagesScrollViewRef = { current: null as HTMLDivElement | null }
  let _manualScrollStateRef = false // Track manual scroll state from child component
  let lastAssistantMessageIdRef: string | null = null // Track last assistant message ID for completion detection
  let wasStreamingRef = false // Track previous streaming state

  // Persistent spacer signal - lives outside optimistic message to survive the transition
  // This allows the spacer to animate away smoothly when streaming completes
  const [persistentSpacerHeight, setPersistentSpacerHeight] = createSignal(0)
  let persistentSpacerRef: HTMLDivElement | undefined
  let initialSpacerHeightRef = 0 // Store initial height for ResizeObserver calculations
  // Track which message ID we've created a spacer for (prevents duplicate creation on re-renders)
  let spacerCreatedForMessageId: string | null = null

  // Note: Spacer height is updated directly via setAttribute for synchronous DOM updates
  // The signal is only used for tracking state in the streaming-complete effect

  const { addTimeout, clearAllTimeouts } = useTimeoutCleanup()

  // Check if there's an optimistic message (reactive accessor for SolidJS)
  const hasOptimisticMessages = () => !!optimisticMessage()

  // Note: Removed auto-scroll when messages become visible
  // User controls scrolling manually via the scroll-to-bottom button

  // Note: Scroll positioning for new optimistic messages is now handled via
  // ref callback in the optimistic message rendering (scrollToUserMessage)
  // This provides ChatGPT-style anchoring where user message is at viewport top

  createEffect(() => {
    let isMounted = true

    if (
      !conversationHistory.isLoading &&
      (messages().length > 0 || optimisticMessage())
    ) {
      requestAnimationFrame(() => {
        if (!isMounted) return
        if (isMobile && isIOS) {
          const timeout = setTimeout(() => {
            if (isMounted) {
              setMessagesVisible(true)
            }
          }, SCROLL_CONSTANTS.MOBILE_RENDER_DELAY)
          addTimeout(timeout)
        } else {
          setMessagesVisible(true)
        }
      })
    }

    return () => {
      isMounted = false
    }
  })

  // Simple load more handler - user clicks button to load older messages
  const handleLoadMore = () => {
    if (
      conversationHistory.hasNextPage &&
      !conversationHistory.isLoading &&
      !conversationHistory.isFetchingNextPage
    ) {
      // CRITICAL: Call the capture function from CustomScrollToBottom
      // This sets up the MutationObserver which will restore scroll when DOM actually updates
      if (captureScrollPositionRef.current) {
        captureScrollPositionRef.current()
      }

      // Also store in module-level state as backup (for effect-based restoration)
      const scrollContainer = messagesScrollViewRef.current
      if (scrollContainer) {
        paginationScrollCapture.scrollHeight = scrollContainer.scrollHeight
        paginationScrollCapture.scrollTop = scrollContainer.scrollTop
        paginationScrollCapture.isPending = true
      }

      // Set blocking flag IMMEDIATELY, BEFORE the async fetchNextPage call
      // This prevents scroll-to-bottom during the gap before isFetchingNextPage updates
      setIsPaginatingNow(true)
      fetchNextPage()
    }
  }

  // Restore scroll position and clear blocking flag after pagination completes
  createEffect(() => {
    // When isFetchingNextPage transitions from true to false, restore scroll position
    const isFetching = conversationHistory.isFetchingNextPage
    const isPaginating = isPaginatingNow()

    if (!isFetching && isPaginating) {
      // Using nested RAFs to wait for DOM to update with new content
      let cancelled = false
      requestAnimationFrame(() => {
        if (cancelled) return
        requestAnimationFrame(() => {
          if (cancelled) return
          // Now DOM should be updated with new messages
          const scrollContainer = messagesScrollViewRef.current

          // Use module-level state which persists across component remounts
          if (scrollContainer && paginationScrollCapture.isPending) {
            const newScrollHeight = scrollContainer.scrollHeight
            const heightDifference =
              newScrollHeight - paginationScrollCapture.scrollHeight
            const newScrollTop =
              paginationScrollCapture.scrollTop + heightDifference

            scrollContainer.scrollTop = newScrollTop

            // Reset captured position
            paginationScrollCapture.scrollHeight = 0
            paginationScrollCapture.scrollTop = 0
            paginationScrollCapture.isPending = false
          }

          // Clear blocking flag after another frame
          requestAnimationFrame(() => {
            if (cancelled) return
            setIsPaginatingNow(false)
          })
        })
      })
      return () => {
        cancelled = true
      }
    }
  })

  const handleShowMemories = async (message: OptimisticMemory) => {
    try {
      await showMemoryNetwork(message)
    } catch (error) {
      console.error("Error showing memory network:", error)
      toast.error("Failed to show memory network")
    }
  }

  // Cleanup on unmount
  createEffect(() => {
    return () => {
      clearAllTimeouts()
    }
  })

  // Memoized loading state for cleaner Switch/Match conditions
  const isLoading = createMemo(
    () => isAuthLoading() || conversationHistory.isLoading
  )

  // Memoized check for whether we have content to display
  const hasContent = createMemo(
    () => messages().length > 0 || !!optimisticMessage()
  )

  return (
    <div class="chat-feed-container">
      <Switch>
        {/* Loading state - show skeleton during auth or initial conversation loading */}
        <Match when={isLoading()}>
          <div class="flex-1 flex flex-col">
            <MessageSkeleton />
          </div>
        </Match>

        {/* Empty state - no messages and not loading */}
        <Match when={!hasContent()}>
          <div class="empty-chat-message">
            <p>No messages yet. Start a conversation!</p>
          </div>
        </Match>

        {/* Content state - has messages */}
        <Match when={hasContent()}>
          <CustomScrollToBottom
            class="messages-container"
            scrollViewClassName="messages-scroll-view"
            initialScrollBehavior="auto"
            forceScrollToBottomRef={forceScrollToBottomRef}
            scrollToUserMessageRef={scrollToUserMessageRef}
            captureScrollPositionRef={captureScrollPositionRef}
            scrollContainerRefExternal={messagesScrollViewRef}
            hasOptimisticMessages={hasOptimisticMessages()}
            isFetchingNextPage={
              conversationHistory.isFetchingNextPage || isPaginatingNow()
            }
            rawIsFetchingNextPage={conversationHistory.isFetchingNextPage}
            isPaginatingNow={isPaginatingNow()}
            onManualScrollStateChange={(isManualScrolling) => {
              _manualScrollStateRef = isManualScrolling
            }}
            style={{
              opacity: messagesVisible() ? 1 : 0,
              transition: UI_CONSTANTS.OPACITY_TRANSITION,
            }}
          >
            {/* Load More button at top - user clicks to load older messages */}
            <Show when={conversationHistory.hasNextPage}>
              <div class="flex items-center justify-center py-3">
                <button
                  onClick={handleLoadMore}
                  disabled={conversationHistory.isFetchingNextPage}
                  class="flex items-center gap-2 px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground bg-muted/50 hover:bg-muted rounded-full transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  aria-label="Load older messages"
                >
                  <Show
                    when={conversationHistory.isFetchingNextPage}
                    fallback={
                      <>
                        <ChevronUp class="h-4 w-4" />
                        <span>Load older messages</span>
                      </>
                    }
                  >
                    <Loader2 class="h-4 w-4 animate-spin" />
                    <span>Loading...</span>
                  </Show>
                </button>
              </div>
            </Show>

            {/* Render server messages using <For> to preserve component instances */}
            <For each={reversedMessages()}>
              {(message) => (
                <div class="message-pair">
                  <Show when={message.input && message.input.length > 0}>
                    <ChatMessage
                      inputParts={message.input}
                      timestamp={message.timestamp}
                      isUser={true}
                      menuProps={{
                        id: message.id,
                        onShowMemories: () => handleShowMemories(message),
                      }}
                    />
                  </Show>

                  {/* Assistant message (output) - inject seedMemories into outputParts if present */}
                  <Show
                    when={
                      (message.output && message.output.length > 0) ||
                      (message.seedMemories && message.seedMemories.length > 0)
                    }
                  >
                    <ChatMessage
                      outputParts={
                        message.seedMemories && message.seedMemories.length > 0
                          ? [
                              {
                                type: "seed_memories",
                                content: JSON.stringify({
                                  memories: message.seedMemories,
                                }),
                              },
                              ...(message.output || []),
                            ]
                          : message.output || []
                      }
                      timestamp={message.timestamp}
                      isUser={false}
                      menuProps={{
                        id: message.id,
                        onShowMemories: () => handleShowMemories(message),
                      }}
                    />
                  </Show>
                </div>
              )}
            </For>

            <Show when={optimisticMessage()}>
              {(msg) => {
                // Refs for scroll positioning and height tracking
                let messagePairRef: HTMLDivElement | undefined
                let userMessageRef: HTMLDivElement | undefined
                let assistantMessageRef: HTMLDivElement | undefined
                let resizeObserver: ResizeObserver | null = null

                // Track if initial scroll has been done to prevent re-running
                let hasScrolledInitially = false

                // Calculate initial spacer and set up resize tracking
                createEffect(() => {
                  if (
                    !messagePairRef ||
                    !userMessageRef ||
                    !assistantMessageRef ||
                    !persistentSpacerRef
                  )
                    return
                  if (!messagesScrollViewRef.current) return

                  // Get current message ID for deduplication
                  const currentMessageId = msg().id

                  // Only run initial scroll once per effect instance
                  if (hasScrolledInitially) return

                  // CRITICAL: Check if we've already created a spacer for THIS message
                  // This survives Show block re-renders when optimisticMessage signal updates
                  if (spacerCreatedForMessageId === currentMessageId) {
                    hasScrolledInitially = true
                    return
                  }

                  // Also check if spacer already exists in DOM with height
                  if (
                    persistentSpacerRef &&
                    persistentSpacerRef.offsetHeight > 0
                  ) {
                    spacerCreatedForMessageId = currentMessageId
                    hasScrolledInitially = true
                    return
                  }

                  // Mark that we're creating spacer for this message
                  spacerCreatedForMessageId = currentMessageId
                  hasScrolledInitially = true

                  const scrollContainer = messagesScrollViewRef.current
                  const containerHeight = scrollContainer.clientHeight

                  // Use RAF to ensure DOM is fully mounted before measurements
                  requestAnimationFrame(() => {
                    if (!userMessageRef || !persistentSpacerRef) return

                    // Calculate user message BOTTOM position (document-relative)
                    // We want the bottom of the user message at the top of viewport
                    let targetBottom = userMessageRef.offsetHeight
                    let element: HTMLElement | null = userMessageRef
                    while (element && element !== scrollContainer) {
                      targetBottom += element.offsetTop
                      element = element.offsetParent as HTMLElement | null
                    }

                    // Required scroll position to put user message BOTTOM at top of viewport
                    // This maximizes space for the AI response below
                    const requiredScrollTop =
                      targetBottom - SCROLL_CONSTANTS.SCROLL_TOP_PADDING

                    // Current max scroll (spacer is currently 0)
                    const currentMaxScroll =
                      scrollContainer.scrollHeight - containerHeight

                    // Deficit = how much more scroll room we need
                    const deficit = Math.max(
                      0,
                      requiredScrollTop - currentMaxScroll
                    )

                    // Spacer height = deficit + viewport padding for AI response to stream into
                    // The base spacer (containerHeight - padding) ensures room for AI streaming
                    // The deficit ensures we can scroll far enough to anchor user message at top
                    const baseSpacerHeight =
                      containerHeight - SCROLL_CONSTANTS.SCROLL_TOP_PADDING
                    const spacerHeight = deficit + baseSpacerHeight

                    // Store initial height for ResizeObserver calculations
                    initialSpacerHeightRef = spacerHeight

                    // Set spacer height directly via setAttribute for synchronous DOM update
                    // Signal-based updates are asynchronous and don't work for scroll calculations
                    const transition = prefersReducedMotion()
                      ? "none"
                      : "height 300ms ease-out"

                    persistentSpacerRef.setAttribute(
                      "style",
                      `height: ${spacerHeight}px; transition: ${transition};`
                    )

                    // Also update signal for the streaming-complete effect
                    setPersistentSpacerHeight(spacerHeight)

                    // Force synchronous layout reflow by reading offsetHeight
                    void persistentSpacerRef.offsetHeight

                    // Scroll to position user message at top
                    if (scrollToUserMessageRef.current && userMessageRef) {
                      scrollToUserMessageRef.current(userMessageRef)
                    }

                    // Set up ResizeObserver to shrink spacer as assistant message grows
                    if (assistantMessageRef && !resizeObserver) {
                      resizeObserver = new ResizeObserver((entries) => {
                        for (const entry of entries) {
                          const assistantHeight = entry.contentRect.height
                          const newSpacerHeight = Math.max(
                            0,
                            initialSpacerHeightRef - assistantHeight
                          )

                          // Update spacer directly via setAttribute for synchronous updates
                          if (persistentSpacerRef) {
                            const trans = prefersReducedMotion()
                              ? "none"
                              : "height 300ms ease-out"
                            persistentSpacerRef.setAttribute(
                              "style",
                              `height: ${newSpacerHeight}px; transition: ${trans};`
                            )
                          }

                          // Also update signal for the streaming-complete effect
                          setPersistentSpacerHeight(newSpacerHeight)
                        }
                      })
                      resizeObserver.observe(assistantMessageRef)
                    }
                  })
                })

                // Cleanup ResizeObserver on unmount
                onCleanup(() => {
                  if (resizeObserver) {
                    resizeObserver.disconnect()
                    resizeObserver = null
                  }
                })

                return (
                  <div class="message-pair" ref={messagePairRef}>
                    <Show when={msg().input && (msg().input?.length ?? 0) > 0}>
                      <div ref={userMessageRef}>
                        <ChatMessage
                          inputParts={msg().input}
                          timestamp={msg().timestamp}
                          isUser={true}
                          isOptimistic={true}
                          menuProps={{
                            id: msg().id,
                            onShowMemories: () => handleShowMemories(msg()),
                          }}
                        />
                      </div>
                    </Show>

                    {/* Assistant message (output) - render immediately for streaming */}
                    <div ref={assistantMessageRef}>
                      <ChatMessage
                        outputParts={msg().output}
                        timestamp={msg().timestamp}
                        isUser={false}
                        isOptimistic={true}
                        imagePartial={msg().generatedImagePartial}
                        menuProps={{
                          id: msg().id,
                          onShowMemories: () => handleShowMemories(msg()),
                        }}
                      />
                    </div>
                  </div>
                )
              }}
            </Show>

            {/* Persistent spacer - lives outside optimistic message to survive the transition */}
            {/* Height is controlled via effect + setAttribute for synchronous DOM updates */}
            <div ref={persistentSpacerRef} aria-hidden="true" />

            {/* Show typing indicator when streaming is detected but no optimistic message exists (app reopen scenario) */}
            <Show when={!optimisticMessage() && isWaitingForResponse()}>
              <div class="message-pair">
                <div class="flex items-start gap-2 px-3 py-2">
                  <TypingIndicator />
                </div>
              </div>
            </Show>
          </CustomScrollToBottom>
        </Match>
      </Switch>
    </div>
  )
}

export default ChatFeed
