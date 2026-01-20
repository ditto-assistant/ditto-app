import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  Match,
  on,
  Show,
  Switch,
} from "solid-js"
import "./ChatFeed.css"
import { ChevronUp, Loader2 } from "lucide-solid"
import { toast } from "sonner-solid"
import type { Memory } from "@/api/memories"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useAuth } from "@/hooks/useAuth"
import {
  OptimisticMemory,
  useConversationHistory,
} from "@/hooks/useConversationHistory"
import { createMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { getPlatformInfo } from "@/lib/platform"
import { SCROLL_CONSTANTS, UI_CONSTANTS } from "./ChatFeed/constants"
import CustomScrollToBottom, { useTimeoutCleanup } from "./CustomScrollToBottom"
import ChatMessage from "./chat-message/ChatMessage"
import TypingIndicator from "./chat-message/TypingIndicator"
import MessageSkeleton from "./skeletons/MessageSkeleton"

// ============================================================================
// ChatFeed - Main Component
// ============================================================================

interface ChatFeedProps {
  sendMessage?: JSX.Element
}

const ChatFeed: Component<ChatFeedProps> = (props) => {
  const conversationHistory = useConversationHistory()
  const { messages, optimisticMessage, fetchNextPage } = conversationHistory
  const { showMemoryNetwork } = createMemoryNetwork()
  const { isMobile, isIOS } = getPlatformInfo()
  const { isWaitingForResponse } = useComposeContext()
  const { isLoading: isAuthLoading } = useAuth()

  const [messagesVisible, setMessagesVisible] = createSignal(false)
  const [prevOptimisticId, setPrevOptimisticId] = createSignal<string | null>(
    null
  )
  // Track lingering optimistic message to prevent layout shift during transition
  const [lingeringOptimistic, setLingeringOptimistic] =
    createSignal<OptimisticMemory | null>(null)
  const [
    messagesCountWhenOptimisticCleared,
    setMessagesCountWhenOptimisticCleared,
  ] = createSignal<number | null>(null)

  // Spacer state - managed at ChatFeed level to prevent snap when streaming ends
  const [spacerHeight, setSpacerHeight] = createSignal(0)
  const [responseRef, setResponseRef] = createSignal<HTMLDivElement | null>(
    null
  )
  const TARGET_SPACER_HEIGHT =
    typeof window !== "undefined" ? window.innerHeight * 0.6 : 500

  let messagesScrollViewRef!: HTMLDivElement

  const { addTimeout, clearAllTimeouts } = useTimeoutCleanup()

  const hasOptimisticMessages = () => !!optimisticMessage()

  // Track optimistic message transitions to prevent layout shift
  // When optimistic is cleared, keep showing it until server message appears
  createEffect(
    on(optimisticMessage, (current, prev) => {
      if (current && !prev) {
        // New optimistic message appeared
        setLingeringOptimistic(current)
        setMessagesCountWhenOptimisticCleared(null)
      } else if (current) {
        // Optimistic message updated (streaming)
        setLingeringOptimistic(current)
      } else if (!current && prev) {
        // Optimistic message cleared - remember count to detect when server message arrives
        setMessagesCountWhenOptimisticCleared(messages().length)
      }
    })
  )

  // Clear lingering optimistic when server message arrives (messages count increases)
  createEffect(() => {
    const clearedAtCount = messagesCountWhenOptimisticCleared()
    if (clearedAtCount !== null && messages().length > clearedAtCount) {
      // Server message has arrived, safe to clear lingering optimistic
      setLingeringOptimistic(null)
      setMessagesCountWhenOptimisticCleared(null)
      // Note: Don't reset spacer here - let it freeze to prevent snap
    }
  })

  // Use lingering optimistic if real optimistic is null but we're waiting for server message
  const effectiveOptimisticMessage = () =>
    optimisticMessage() ?? lingeringOptimistic()

  // Update spacer height proportionally while streaming
  // When optimistic is null, spacer height stays frozen (no update)
  createEffect(() => {
    const optimistic = effectiveOptimisticMessage()
    const ref = responseRef() // Access signal to create dependency
    if (!optimistic || !ref) return

    const updateSpacerHeight = () => {
      const responseHeight = ref.offsetHeight || 0
      const newHeight = Math.max(0, TARGET_SPACER_HEIGHT - responseHeight)
      setSpacerHeight(newHeight)
    }

    updateSpacerHeight()
    const observer = new ResizeObserver(updateSpacerHeight)
    observer.observe(ref)
    return () => observer.disconnect()
  })

  // With column-reverse, messages() already in newest-first order = DOM first = visual bottom
  // No .reverse() needed - data order matches visual order
  const isLoading = createMemo(
    () => isAuthLoading() || conversationHistory.isLoading
  )
  const hasContent = createMemo(
    () => messages().length > 0 || !!optimisticMessage()
  )

  // Visibility transition for messages (iOS delay for smooth rendering)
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
            if (isMounted) setMessagesVisible(true)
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

  const handleShowMemories = (message: OptimisticMemory) => {
    try {
      showMemoryNetwork(message)
    } catch (error) {
      console.error("Error showing memory network:", error)
      toast.error("Failed to show memory network")
    }
  }

  // Smooth scroll to bottom when new optimistic message appears
  createEffect(() => {
    const currentOptimistic = optimisticMessage()
    const currentId = currentOptimistic?.id ?? null
    const prevId = prevOptimisticId()

    // New optimistic message detected
    if (currentId && currentId !== prevId) {
      setPrevOptimisticId(currentId)

      // Reset spacer to full height for new message
      setSpacerHeight(TARGET_SPACER_HEIGHT)

      // Smooth scroll to bottom (scrollTop = 0 with column-reverse)
      requestAnimationFrame(() => {
        const scrollContainer = document.querySelector(".messages-scroll-view")
        if (scrollContainer) {
          scrollContainer.scrollTo({
            top: 0,
            behavior: "smooth",
          })
        }
      })
    } else if (!currentId && prevId) {
      // Optimistic message was cleared (stream ended)
      setPrevOptimisticId(null)
    }
  })

  // Cleanup on unmount
  createEffect(() => {
    return () => clearAllTimeouts()
  })

  return (
    <div class="chat-feed-container">
      <Switch>
        <Match when={isLoading()}>
          <div class="flex-1 flex flex-col">
            <MessageSkeleton />
          </div>
        </Match>

        <Match when={!hasContent()}>
          <div class="flex-1 flex flex-col">
            <div class="empty-chat-message flex-1">
              <p>No messages yet. Start a conversation!</p>
            </div>
            <Show when={props.sendMessage}>
              <div class="sticky bottom-0 z-20 bg-background">
                {props.sendMessage}
              </div>
            </Show>
          </div>
        </Match>

        <Match when={hasContent()}>
          <CustomScrollToBottom
            class="messages-container"
            scrollViewClassName="messages-scroll-view"
            scrollContainerRefExternal={messagesScrollViewRef}
            hasOptimisticMessages={hasOptimisticMessages()}
            style={{
              opacity: messagesVisible() ? 1 : 0,
              transition: UI_CONSTANTS.OPACITY_TRANSITION,
            }}
            role="log"
            aria-label="Chat messages"
          >
            {/* With column-reverse: DOM first = visual BOTTOM */}

            {/* 1. SendMessage (sticky bottom) - first in DOM = visual bottom */}
            <Show when={props.sendMessage}>
              <div class="sticky bottom-0 z-20 bg-background">
                {props.sendMessage}
              </div>
            </Show>

            {/* 2. StreamingIndicator */}
            <StreamingIndicator
              hasOptimisticMessage={!!optimisticMessage()}
              isWaitingForResponse={isWaitingForResponse()}
            />

            {/* 3. Single spacer - managed at ChatFeed level to prevent snap on stream end */}
            {/* Only render when optimistic exists (includes lingering, so no snap during transition) */}
            <Show when={effectiveOptimisticMessage()}>
              <div
                class="streaming-spacer"
                style={{
                  height: `${spacerHeight()}px`,
                  "flex-shrink": "0",
                }}
                aria-hidden="true"
              />
            </Show>

            {/* 4. OptimisticMessage - newest streaming content at visual bottom */}
            {/* Use effectiveOptimisticMessage to prevent layout shift during transition */}
            <Show when={effectiveOptimisticMessage()}>
              {(msg) => (
                <OptimisticMessagePair
                  responseRef={setResponseRef}
                  message={msg()}
                  onShowMemories={handleShowMemories}
                />
              )}
            </Show>

            {/* 5. ServerMessages - use messages() directly (already newest-first) */}
            <ServerMessages
              messages={messages()}
              onShowMemories={handleShowMemories}
            />

            {/* 6. LoadMoreButton - last in DOM = visual TOP */}
            <LoadMoreButton
              hasNextPage={conversationHistory.hasNextPage}
              isLoading={conversationHistory.isLoading}
              isFetchingNextPage={conversationHistory.isFetchingNextPage}
              fetchNextPage={fetchNextPage}
            />
          </CustomScrollToBottom>
        </Match>
      </Switch>
    </div>
  )
}

export default ChatFeed

// ============================================================================
// Subcomponents
// ============================================================================

// ----------------------------------------------------------------------------
// LoadMoreButton - Pagination button at top of message list
// ----------------------------------------------------------------------------

interface LoadMoreButtonProps {
  hasNextPage: boolean
  isLoading: boolean
  isFetchingNextPage: boolean
  fetchNextPage: () => void
}

const LoadMoreButton: Component<LoadMoreButtonProps> = (props) => {
  // Browser's overflow-anchor: auto handles scroll preservation when content is prepended
  const handleLoadMore = () => {
    if (props.hasNextPage && !props.isLoading && !props.isFetchingNextPage) {
      props.fetchNextPage()
    }
  }

  return (
    <Show when={props.hasNextPage}>
      <div class="flex items-center justify-center py-3">
        <button
          onClick={handleLoadMore}
          disabled={props.isFetchingNextPage}
          class="flex items-center gap-2 px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground bg-muted/50 hover:bg-muted rounded-full transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          aria-label="Load older messages"
        >
          <Show
            when={props.isFetchingNextPage}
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
  )
}

// ----------------------------------------------------------------------------
// ServerMessages - Renders finalized messages from server
// ----------------------------------------------------------------------------

interface ServerMessagesProps {
  messages: Memory[]
  onShowMemories: (message: Memory) => void
}

const ServerMessages: Component<ServerMessagesProps> = (props) => {
  return (
    <For each={props.messages}>
      {(message) => (
        <div class="message-pair">
          <Show when={message.input && message.input.length > 0}>
            <ChatMessage
              inputParts={message.input}
              timestamp={message.timestamp}
              isUser={true}
              menuProps={{
                id: message.id,
                onShowMemories: () => props.onShowMemories(message),
              }}
            />
          </Show>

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
                onShowMemories: () => props.onShowMemories(message),
              }}
            />
          </Show>
        </div>
      )}
    </For>
  )
}

// ----------------------------------------------------------------------------
// OptimisticMessagePair - Renders streaming message pair
// ----------------------------------------------------------------------------

interface OptimisticMessagePairProps {
  /** Ref for measuring assistant response height (not the whole pair) */
  responseRef?: (el: HTMLDivElement) => void
  message: OptimisticMemory
  onShowMemories: (message: OptimisticMemory) => void
}

/**
 * OptimisticMessagePair renders user message + assistant response.
 * Spacer is now managed at ChatFeed level to prevent snap when streaming ends.
 */
const OptimisticMessagePair: Component<OptimisticMessagePairProps> = (
  props
) => {
  return (
    <div class="message-pair optimistic-pair">
      {/* With column-reverse: DOM first = visual bottom */}

      {/* 1. Assistant response - wrapped for height measurement */}
      <div ref={props.responseRef}>
        <ChatMessage
          outputParts={props.message.output}
          timestamp={props.message.timestamp}
          isUser={false}
          isOptimistic={true}
          imagePartial={props.message.generatedImagePartial}
          menuProps={{
            id: props.message.id,
            onShowMemories: () => props.onShowMemories(props.message),
          }}
        />
      </div>

      {/* 2. User message - DOM last = visual top */}
      <Show
        when={props.message.input && (props.message.input?.length ?? 0) > 0}
      >
        <ChatMessage
          inputParts={props.message.input}
          timestamp={props.message.timestamp}
          isUser={true}
          isOptimistic={true}
          menuProps={{
            id: props.message.id,
            onShowMemories: () => props.onShowMemories(props.message),
          }}
        />
      </Show>
    </div>
  )
}

// ----------------------------------------------------------------------------
// StreamingIndicator - Shows typing indicator when stream detected without optimistic message
// ----------------------------------------------------------------------------

interface StreamingIndicatorProps {
  hasOptimisticMessage: boolean
  isWaitingForResponse: boolean
}

const StreamingIndicator: Component<StreamingIndicatorProps> = (props) => {
  return (
    <Show when={!props.hasOptimisticMessage && props.isWaitingForResponse}>
      <div class="message-pair">
        <div class="flex items-start gap-2 px-3 py-2">
          <TypingIndicator />
        </div>
      </div>
    </Show>
  )
}
