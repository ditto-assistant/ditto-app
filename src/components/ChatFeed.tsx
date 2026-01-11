import { type Component, createEffect, createSignal } from "solid-js"
import "./ChatFeed.css"
import { ChevronDown, Loader2 } from "lucide-solid"
import { toast } from "sonner-solid"
import { useComposeContext } from "@/contexts/ComposeContext"
import { createMemorySyncContext } from "@/contexts/MemorySyncContext"
import { useAuth } from "@/hooks/useAuth"
import {
  OptimisticMemory,
  useConversationHistory,
} from "@/hooks/useConversationHistory"
import { createMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { useReducedMotion } from "@/hooks/useReducedMotion"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { getPlatformInfo } from "@/lib/platform"
import {
  A11Y_CONSTANTS,
  SCROLL_CONSTANTS,
  UI_CONSTANTS,
} from "./ChatFeed/constants"
import type {
  CustomScrollToBottomProps,
  ForceScrollFunction,
  ScrollBehavior,
  ScrollDetectionFunction,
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

  // Ref variables
  let userScrollingImageRef = false
  let userScrollingKeyboardRef = false
  let userScrollingManualRef = false
  let streamingTimeoutRef: NodeJS.Timeout | null = null
  // Persistent flag that prevents ALL auto-scroll during entire stream duration once user scrolls away
  let persistentManualScrollDuringStreamRef = false

  // Explicit detach tracking for more reliable scroll-jacking prevention
  let isDetachedFromBottomRef = false
  let lastManualScrollAtRef: number = 0

  // Scroll position tracking
  let isInitialScrollRef = true
  let prevScrollTopRef = 0
  let scrollHeightRef = 0

  // Define clearAllScrollFlags inside this component to access onManualScrollStateChange
  const clearAllScrollFlags = () => {
    userScrollingManualRef = false
    userScrollingImageRef = false
    userScrollingKeyboardRef = false
    persistentManualScrollDuringStreamRef = false
    isDetachedFromBottomRef = false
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

  // Expose force scroll function to parent
  const forceScrollToBottom: ForceScrollFunction = () => {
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
    const detectScrollToTop = props.detectScrollToTop || (() => {})

    if (props.onScrollToTopRef) {
      props.onScrollToTopRef.current = detectScrollToTop
    }

    if (props.forceScrollToBottomRef) {
      props.forceScrollToBottomRef.current = forceScrollToBottom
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
        userScrollingImageRef = true
        userScrollingManualRef = true
        if (scrollTimer) clearTimeout(scrollTimer)
        scrollTimer = setTimeout(() => {
          userScrollingImageRef = false
          userScrollingManualRef = false
        }, SCROLL_CONSTANTS.USER_SCROLL_TIMEOUT)
      }

      // Store the ref value in a variable to avoid issues in cleanup function
      const currentScrollContainer = scrollContainerRef

      if (currentScrollContainer) {
        currentScrollContainer.addEventListener("scroll", trackUserScrolling)
      }

      const handleImageLoad = () => {
        if (isScrolledToBottom() && !userScrollingImageRef) {
          const timeout = setTimeout(
            () => scrollToBottom("auto"),
            SCROLL_CONSTANTS.STANDARD_SCROLL_DELAY
          )
          addTimeout(timeout)
        }
      }

      const images = currentScrollContainer?.querySelectorAll("img") || []
      images.forEach((img) => {
        if (!img.complete) {
          img.addEventListener("load", handleImageLoad)
        }
      })

      return () => {
        if (currentScrollContainer) {
          currentScrollContainer.removeEventListener(
            "scroll",
            trackUserScrolling
          )

          const images = currentScrollContainer.querySelectorAll("img")
          images.forEach((img) => {
            img.removeEventListener("load", handleImageLoad)
          })
        }
        if (scrollTimer) clearTimeout(scrollTimer)
      }
    }

    // Cleanup streaming timeout on unmount
    return () => {
      if (streamingTimeoutRef) {
        clearTimeout(streamingTimeoutRef)
      }
    }
  })

  createEffect(() => {
    const initialHeight = window.innerHeight
    let isKeyboardVisible = false
    let previousDiff = 0
    let scrollTimeout: NodeJS.Timeout | null = null

    const setScrolling = () => {
      userScrollingKeyboardRef = true
      userScrollingManualRef = true
      if (scrollTimeout) clearTimeout(scrollTimeout)
      scrollTimeout = setTimeout(() => {
        userScrollingKeyboardRef = false
        userScrollingManualRef = false
      }, SCROLL_CONSTANTS.USER_SCROLL_TIMEOUT)
    }

    // Store the ref value in a variable to avoid issues in cleanup function
    const currentScrollContainer = scrollContainerRef

    if (currentScrollContainer) {
      currentScrollContainer.addEventListener("scroll", setScrolling)
    }

    const handleResize = () => {
      if (userScrollingKeyboardRef) return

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

          if (isScrolledToBottom()) {
            const timeout = setTimeout(
              () => scrollToBottom("auto"),
              SCROLL_CONSTANTS.KEYBOARD_SCROLL_DELAY
            )
            addTimeout(timeout)
          }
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

    const detectScrollToTop = props.detectScrollToTop || (() => {})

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
        persistentManualScrollDuringStreamRef = true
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
            persistentManualScrollDuringStreamRef = true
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

      const isNearTop = scrollTop < SCROLL_CONSTANTS.SCROLL_TO_TOP_THRESHOLD

      if (
        isNearTop &&
        scrollTop < prevScrollTopRef &&
        scrollHeightRef === scrollHeight
      ) {
        detectScrollToTop()
      }

      prevScrollTopRef = scrollTop
      scrollHeightRef = scrollHeight

      if (props.onScroll) {
        props.onScroll(e)
      }
    })
  }

  createEffect(() => {
    // Only enter streaming mode if there are optimistic messages
    if (!props.hasOptimisticMessages) {
      // Clear any existing streaming timeout and RAF when no generation is happening
      if (streamingTimeoutRef) {
        clearTimeout(streamingTimeoutRef)
        streamingTimeoutRef = null
      }
      // Clear persistent scroll flag when streaming ends
      persistentManualScrollDuringStreamRef = false
      isDetachedFromBottomRef = false
      cancelRaf()
      return
    }

    // Detect if we're in streaming mode (content changing rapidly)
    if (streamingTimeoutRef) {
      clearTimeout(streamingTimeoutRef)
    }

    // Set streaming mode timeout - we're considered "streaming" for X seconds after content changes
    streamingTimeoutRef = setTimeout(() => {
      streamingTimeoutRef = null
      // stop any ongoing raf follow
      cancelRaf()
    }, SCROLL_CONSTANTS.STREAMING_MODE_TIMEOUT)

    // Auto-scroll logic
    const scrollContainer = scrollContainerRef

    // Check current real-time scroll position instead of relying on state
    const currentDistanceFromBottom = scrollContainer
      ? scrollContainer.scrollHeight -
        scrollContainer.scrollTop -
        scrollContainer.clientHeight
      : 999

    const isAtBottom =
      currentDistanceFromBottom < SCROLL_CONSTANTS.AT_BOTTOM_THRESHOLD
    const isNearBottom =
      currentDistanceFromBottom < SCROLL_CONSTANTS.NEAR_BOTTOM_THRESHOLD

    // During streaming mode, be much more aggressive about auto-scrolling
    const isStreamingMode = streamingTimeoutRef !== null

    // Gate auto-scroll on detach state: only allow if user is at bottom OR not detached
    // If user is detached and away from bottom, prevent all auto-scroll
    const shouldAutoScroll =
      scrollContainer &&
      !isDetachedFromBottomRef && // Early return if detached
      (isStreamingMode
        ? (isAtBottom || isNearBottom) &&
          !userScrollingImageRef &&
          !userScrollingKeyboardRef &&
          !userScrollingManualRef &&
          // Only respect persistent flag if user is NOT at bottom (they scrolled away)
          (isAtBottom || !persistentManualScrollDuringStreamRef)
        : (isAtBottom || isNearBottom) &&
          !userScrollingImageRef &&
          !userScrollingKeyboardRef &&
          !userScrollingManualRef)

    if (shouldAutoScroll) {
      scrollToBottom("auto") // Use "auto" for smoother streaming
    }

    // Much more aggressive follow-up during streaming
    const followUpTimeout = setTimeout(() => {
      // Check current scroll position for follow-up
      const currentDistance = scrollContainer
        ? scrollContainer.scrollHeight -
          scrollContainer.scrollTop -
          scrollContainer.clientHeight
        : 999
      const isAtBottomForFollowUp =
        currentDistance < SCROLL_CONSTANTS.AT_BOTTOM_THRESHOLD
      const isNearBottomForFollowUp =
        currentDistance < SCROLL_CONSTANTS.NEAR_BOTTOM_THRESHOLD

      // Gate follow-up auto-scroll on detach state
      const stillShouldAutoScroll =
        !isDetachedFromBottomRef && // Early return if detached
        (isAtBottomForFollowUp || isNearBottomForFollowUp) &&
        (isAtBottomForFollowUp || !persistentManualScrollDuringStreamRef) &&
        (isStreamingMode
          ? !userScrollingImageRef &&
            !userScrollingKeyboardRef &&
            !userScrollingManualRef
          : !userScrollingImageRef &&
            !userScrollingKeyboardRef &&
            !userScrollingManualRef)

      if (stillShouldAutoScroll) {
        scrollToBottom("auto")

        // Extra persistence for streaming - multiple checks
        SCROLL_CONSTANTS.EXTRA_PERSISTENCE_DELAYS.forEach((delay) => {
          const persistenceTimeout = setTimeout(() => {
            // Re-check scroll position for each persistence check
            const persistenceDistance = scrollContainer
              ? scrollContainer.scrollHeight -
                scrollContainer.scrollTop -
                scrollContainer.clientHeight
              : 999
            const isAtBottomForPersistence =
              persistenceDistance < SCROLL_CONSTANTS.AT_BOTTOM_THRESHOLD
            const isNearBottomForPersistence =
              persistenceDistance < SCROLL_CONSTANTS.NEAR_BOTTOM_THRESHOLD

            const extraCheck =
              !isDetachedFromBottomRef && // Gate on detach state
              (isAtBottomForPersistence || isNearBottomForPersistence) &&
              (isAtBottomForPersistence ||
                !persistentManualScrollDuringStreamRef) &&
              (isStreamingMode
                ? !userScrollingImageRef &&
                  !userScrollingKeyboardRef &&
                  !userScrollingManualRef
                : !userScrollingImageRef &&
                  !userScrollingKeyboardRef &&
                  !userScrollingManualRef)

            if (extraCheck) {
              scrollToBottom("auto")
            }
          }, delay)

          addTimeout(persistenceTimeout)
        })
      }
    }, SCROLL_CONSTANTS.SCROLL_FOLLOW_UP_DELAY)

    addTimeout(followUpTimeout)

    // Start a short-lived RAF follow loop while streaming for ultra-fast updates
    if (isStreamingMode && scrollContainer) {
      let startTime = performance.now()
      const maxDurationMs = Math.min(
        SCROLL_CONSTANTS.STREAMING_MODE_TIMEOUT,
        1500
      )

      const tick = (now: number) => {
        if (now - startTime > maxDurationMs || streamingTimeoutRef === null) {
          cancelRaf()
          return
        }

        const distance =
          scrollContainer.scrollHeight -
          scrollContainer.scrollTop -
          scrollContainer.clientHeight

        const isAtBottomForRaf = distance < SCROLL_CONSTANTS.AT_BOTTOM_THRESHOLD
        const isNearBottomForRaf =
          distance < SCROLL_CONSTANTS.NEAR_BOTTOM_THRESHOLD

        // Gate RAF auto-scroll on detach state
        if (
          !isDetachedFromBottomRef && // Early return if detached
          (isAtBottomForRaf || isNearBottomForRaf) &&
          (isAtBottomForRaf || !persistentManualScrollDuringStreamRef) &&
          !userScrollingImageRef &&
          !userScrollingKeyboardRef &&
          !userScrollingManualRef
        ) {
          // keep pinned to bottom
          scrollContainer.scrollTop = scrollContainer.scrollHeight
        }

        rafIdRef = requestAnimationFrame(tick)
      }

      cancelRaf()
      rafIdRef = requestAnimationFrame(tick)
    }

    if (props.onScrollComplete) {
      props.onScrollComplete()
    }
  })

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

      {showScrollToBottom() && (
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
      )}
    </div>
  )
}

const ChatFeed: Component = () => {
  // Note: Don't destructure isLoading, isFetchingNextPage, hasNextPage as they are getters
  // and destructuring breaks SolidJS reactivity
  const conversationHistory = useConversationHistory()
  const { messages, optimisticMessage, fetchNextPage } = conversationHistory
  const { showMemoryNetwork } = createMemoryNetwork()
  const { isMobile, isIOS } = getPlatformInfo()
  const { syncsInProgress, checkStatuses, isStreaming } =
    createMemorySyncContext()
  const { isWaitingForResponse } = useComposeContext()
  const { isLoading: isAuthLoading } = useAuth()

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

  // Detect stream completion and trigger scroll when appropriate
  createEffect(() => {
    const isCurrentlyStreaming = isWaitingForResponse() || !!optimisticMessage()

    // Detect transition from streaming to not streaming
    if (wasStreamingRef && !isCurrentlyStreaming) {
      // Streaming just finished - check if we have a new assistant message
      // Messages are in reverse chronological order, so find the first one with output (most recent)
      const lastAssistantMessage = messages().find(
        (msg) => msg.output && msg.output.length > 0
      )

      if (lastAssistantMessage) {
        const newMessageId = lastAssistantMessage.id
        const hasNewMessage =
          lastAssistantMessageIdRef === null ||
          newMessageId !== lastAssistantMessageIdRef

        // Only scroll if:
        // 1. User was anchored (not manually scrolled away)
        // 2. A new message arrived (or this is the first message we're tracking)
        if (
          hasNewMessage &&
          !manualScrollStateRef &&
          forceScrollToBottomRef.current
        ) {
          // Schedule scroll after DOM has rendered new content
          requestAnimationFrame(() => {
            setTimeout(() => {
              if (forceScrollToBottomRef.current) {
                forceScrollToBottomRef.current()
              }
            }, 200) // Delay to ensure DOM has fully rendered
          })
        }

        // Update last seen message ID
        lastAssistantMessageIdRef = newMessageId
      }
    }

    // Update streaming state
    wasStreamingRef = isCurrentlyStreaming
  })

  // Listen for scroll trigger event after stream completes (fallback for app reopen scenario)
  createEffect(() => {
    const handleScrollToBottom = () => {
      // Only scroll if user hasn't manually scrolled away
      if (!manualScrollStateRef && forceScrollToBottomRef.current) {
        forceScrollToBottomRef.current()
      }
    }

    window.addEventListener(
      "scrollToBottomAfterStreamComplete",
      handleScrollToBottom
    )
    return () => {
      window.removeEventListener(
        "scrollToBottomAfterStreamComplete",
        handleScrollToBottom
      )
    }
  })

  const [messagesVisible, setMessagesVisible] = createSignal(false)
  const [shouldFetchNext, setShouldFetchNext] = createSignal(false)
  let fetchingRef = false
  const detectScrollToTopRef = {
    current: null as ScrollDetectionFunction | null,
  }
  const forceScrollToBottomRef = { current: null as ForceScrollFunction | null }
  const messagesScrollViewRef = { current: null as HTMLDivElement | null }
  let previousSyncCountRef = 0
  let manualScrollStateRef = false // Track manual scroll state from child component
  let lastAssistantMessageIdRef: string | null = null // Track last assistant message ID for completion detection
  let wasStreamingRef = false // Track previous streaming state

  const { addTimeout, clearAllTimeouts } = useTimeoutCleanup()

  // Check if there's an optimistic message (reactive accessor for SolidJS)
  const hasOptimisticMessages = () => !!optimisticMessage()

  createEffect(() => {
    if (
      messagesVisible() &&
      forceScrollToBottomRef.current &&
      hasOptimisticMessages()
    ) {
      // Check if user has manually scrolled up before forcing scroll
      const scrollContainer = messagesScrollViewRef.current
      if (scrollContainer) {
        const currentDistanceFromBottom =
          scrollContainer.scrollHeight -
          scrollContainer.scrollTop -
          scrollContainer.clientHeight

        // Only auto-scroll if user is near bottom or hasn't manually scrolled up
        if (
          currentDistanceFromBottom < SCROLL_CONSTANTS.NEAR_BOTTOM_THRESHOLD ||
          !manualScrollStateRef
        ) {
          forceScrollToBottomRef.current()
        }
      }
    }
  })

  // Force scroll to bottom when a new optimistic message is added (user sending new message)
  createEffect(() => {
    if (optimisticMessage() && forceScrollToBottomRef.current) {
      // Force scroll to bottom for new optimistic message
      forceScrollToBottomRef.current()
      // Extra persistence for new messages
      const timeout = setTimeout(() => {
        if (forceScrollToBottomRef.current) {
          forceScrollToBottomRef.current()
        }
      }, SCROLL_CONSTANTS.NEW_MESSAGE_SCROLL_DELAY)
      addTimeout(timeout)
    }
  })

  // Force scroll to bottom when sync indicators appear (if user is at bottom)
  // This handles the case where sync indicators appear 1 second after messages complete
  // and can cause message bubbles to grow slightly, pushing the user's view up if they're at the bottom
  createEffect(() => {
    const currentSyncCount = syncsInProgress().size
    const previousSyncCount = previousSyncCountRef

    // Check if a new sync started (sync count increased)
    if (
      currentSyncCount > previousSyncCount &&
      forceScrollToBottomRef.current
    ) {
      // Check if user is currently at or near bottom using ref instead of DOM query
      const scrollContainer = messagesScrollViewRef.current
      if (scrollContainer) {
        const currentDistanceFromBottom =
          scrollContainer.scrollHeight -
          scrollContainer.scrollTop -
          scrollContainer.clientHeight

        // If user is at bottom (within threshold), auto-scroll to accommodate sync indicator
        // Sync indicators appear 1 second after messages complete and can cause bubble growth
        // So we should auto-scroll if user is at bottom, regardless of optimistic messages
        if (
          currentDistanceFromBottom <
          SCROLL_CONSTANTS.DISTANCE_FROM_BOTTOM_TOLERANCE
        ) {
          const scrollAbsoluteBottom = () => {
            if (!messagesScrollViewRef.current) return
            const el = messagesScrollViewRef.current
            // Snap to absolute bottom immediately (ignore manual flags)
            el.scrollTop = el.scrollHeight
          }

          // Immediate rAF scroll to catch layout just before/after sync indicator mounts
          requestAnimationFrame(() => {
            scrollAbsoluteBottom()
          })

          // Primary delayed scroll to account for animation + bubble growth
          const timeout = setTimeout(() => {
            // Try direct snap first
            scrollAbsoluteBottom()
            // Also trigger the internal force scroll as a secondary nudge
            if (forceScrollToBottomRef.current) {
              forceScrollToBottomRef.current()
            }
          }, SCROLL_CONSTANTS.SYNC_SCROLL_DELAY)
          addTimeout(timeout)

          // Extra persistence: multiple follow-ups to ensure we stay pinned even if bubble keeps growing
          SCROLL_CONSTANTS.EXTRA_PERSISTENCE_DELAYS.forEach((delay) => {
            const persistenceTimeout = setTimeout(() => {
              scrollAbsoluteBottom()
            }, delay + SCROLL_CONSTANTS.SYNC_SCROLL_DELAY)
            addTimeout(persistenceTimeout)
          })
        }
      }
    }

    // Update the previous sync count
    previousSyncCountRef = currentSyncCount
  })

  createEffect(() => {
    // Don't check sync status while streaming - it causes excessive requests
    if (
      !conversationHistory.isLoading &&
      !isStreaming &&
      messages().length > 0
    ) {
      checkStatuses(messages().map((msg) => msg.id))
    }
  })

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

  const handleScrollToTop = () => {
    // Access query state as getters to maintain SolidJS reactivity
    if (
      conversationHistory.hasNextPage &&
      !conversationHistory.isLoading &&
      !conversationHistory.isFetchingNextPage &&
      !fetchingRef
    ) {
      fetchingRef = true
      setShouldFetchNext(true)
    }
  }

  createEffect(() => {
    const fetchOlderMessages = async () => {
      if (!shouldFetchNext()) return

      try {
        // Get initial scroll position using ref instead of DOM query
        const scrollContainer = messagesScrollViewRef.current
        let prevHeight = 0

        if (scrollContainer) {
          prevHeight = scrollContainer.scrollHeight
        }

        await fetchNextPage()

        // Set a reasonable timeout to ensure DOM is updated
        const timeout = setTimeout(() => {
          if (scrollContainer) {
            // Get the new scroll height and calculate difference
            const newHeight = scrollContainer.scrollHeight
            const heightDifference = newHeight - prevHeight

            // Position just below the new content
            // This is the key implementation from main branch that works correctly
            if (heightDifference > 0) {
              scrollContainer.scrollTop = heightDifference
            }
          }

          fetchingRef = false
          setShouldFetchNext(false)
        }, SCROLL_CONSTANTS.FETCH_SCROLL_POSITION_DELAY)
        addTimeout(timeout)
      } catch (error) {
        console.error("Error loading more messages:", error)
        fetchingRef = false
        setShouldFetchNext(false)
      }
    }

    if (shouldFetchNext()) {
      fetchOlderMessages()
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

  return (
    <div class="chat-feed-container">
      {/* Show skeleton during auth or initial conversation loading */}
      {(isAuthLoading() || conversationHistory.isLoading) && (
        <div class="flex-1 flex flex-col">
          <MessageSkeleton />
        </div>
      )}

      {/* Main content - only show when not in initial loading state */}
      {!isAuthLoading() &&
        !conversationHistory.isLoading &&
        (messages().length > 0 || optimisticMessage() ? (
          <CustomScrollToBottom
            class="messages-container"
            scrollViewClassName="messages-scroll-view"
            initialScrollBehavior="auto"
            detectScrollToTop={handleScrollToTop}
            onScrollToTopRef={detectScrollToTopRef}
            forceScrollToBottomRef={forceScrollToBottomRef}
            scrollContainerRefExternal={messagesScrollViewRef}
            hasOptimisticMessages={hasOptimisticMessages()}
            onManualScrollStateChange={(isManualScrolling) => {
              manualScrollStateRef = isManualScrolling
            }}
            style={{
              opacity: messagesVisible() ? 1 : 0,
              transition: UI_CONSTANTS.OPACITY_TRANSITION,
            }}
          >
            {/* Subtle pagination loading indicator at top */}
            {conversationHistory.isFetchingNextPage && (
              <div class="flex items-center justify-center py-3 text-muted-foreground">
                <Loader2 class="h-4 w-4 animate-spin mr-2" />
                <span class="text-sm">Loading older messages...</span>
              </div>
            )}

            {/* Render server messages */}
            {messages()
              .map((message, index) => {
                const syncState = syncsInProgress().get(message.id)
                const showSync = !!syncState
                const syncStage = syncState?.stage || 1

                return (
                  <div class="message-pair">
                    {message.input && message.input.length > 0 && (
                      <ChatMessage
                        inputParts={message.input}
                        timestamp={message.timestamp}
                        isUser={true}
                        menuProps={{
                          id: message.id,
                          onShowMemories: () => handleShowMemories(message),
                        }}
                        showSyncIndicator={false}
                        syncStage={1}
                      />
                    )}

                    {/* Assistant message (output) - inject seedMemories into outputParts if present */}
                    {(message.output && message.output.length > 0) ||
                    (message.seedMemories &&
                      message.seedMemories.length > 0) ? (
                      <ChatMessage
                        outputParts={
                          message.seedMemories &&
                          message.seedMemories.length > 0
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
                        showSyncIndicator={showSync}
                        syncStage={syncStage}
                      />
                    ) : null}
                  </div>
                )
              })
              .reverse()}

            {optimisticMessage() && (
              <div class="message-pair">
                {optimisticMessage()!.input &&
                  (optimisticMessage()!.input?.length ?? 0) > 0 && (
                    <ChatMessage
                      inputParts={optimisticMessage()!.input}
                      timestamp={optimisticMessage()!.timestamp}
                      isUser={true}
                      isOptimistic={true}
                      menuProps={{
                        id: optimisticMessage()!.id,
                        onShowMemories: () =>
                          handleShowMemories(optimisticMessage()!),
                      }}
                      showSyncIndicator={false}
                      syncStage={1}
                    />
                  )}

                {/* Assistant message (output) - render immediately for streaming */}
                <ChatMessage
                  outputParts={optimisticMessage()!.output}
                  timestamp={optimisticMessage()!.timestamp}
                  isUser={false}
                  isOptimistic={true}
                  imagePartial={optimisticMessage()!.generatedImagePartial}
                  menuProps={{
                    id: optimisticMessage()!.id,
                    onShowMemories: () =>
                      handleShowMemories(optimisticMessage()!),
                  }}
                  showSyncIndicator={false}
                  syncStage={1}
                />
              </div>
            )}

            {/* Show typing indicator when streaming is detected but no optimistic message exists (app reopen scenario) */}
            {!optimisticMessage() && isWaitingForResponse() && (
              <div class="message-pair">
                <div class="flex items-start gap-2 px-3 py-2">
                  <TypingIndicator />
                </div>
              </div>
            )}
          </CustomScrollToBottom>
        ) : (
          <div class="empty-chat-message">
            <p>No messages yet. Start a conversation!</p>
          </div>
        ))}
    </div>
  )
}

export default ChatFeed
