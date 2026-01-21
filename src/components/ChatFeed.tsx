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
  type StreamingAssistant,
  useConversationHistory,
} from "@/hooks/useConversationHistory"
import { createMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { getPlatformInfo } from "@/lib/platform"
import { SCROLL_CONSTANTS, UI_CONSTANTS } from "./ChatFeed/constants"
import CustomScrollToBottom from "./CustomScrollToBottom"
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
  console.log("ChatFeed mounted")
  const conversationHistory = useConversationHistory()
  const { messages, streamingAssistant, fetchNextPage } = conversationHistory
  const { showMemoryNetwork } = createMemoryNetwork()
  const { isMobile, isIOS } = getPlatformInfo()
  const { isWaitingForResponse } = useComposeContext()
  const { isLoading: isAuthLoading } = useAuth()
  const [messagesVisible, setMessagesVisible] = createSignal(false)
  const { addTimeout, clearAllTimeouts } = useTimeoutCleanup()

  // ChatGPT-style slide-up scroll when new message starts streaming
  createEffect(
    on(
      () => streamingAssistant()?.pendingMessageId,
      (pendingId, prevPendingId) => {
        if (pendingId && !prevPendingId) {
          // New streaming message started - scroll user message mostly out of view
          // to give maximum viewport space to the streaming assistant response
          requestAnimationFrame(() => {
            const scrollContainer = document.querySelector(
              ".messages-scroll-view"
            ) as HTMLElement
            if (!scrollContainer) return

            // Find the user message by data-message-id
            const userMessage = scrollContainer.querySelector(
              `[data-message-id="${pendingId}"] .items-end`
            ) as HTMLElement
            if (!userMessage) return

            const sliverHeight = SCROLL_CONSTANTS.USER_MESSAGE_VISIBLE_SLIVER

            // Use getBoundingClientRect for accurate positioning regardless of column-reverse
            const containerRect = scrollContainer.getBoundingClientRect()
            const userMessageRect = userMessage.getBoundingClientRect()

            // We want the bottom of the user message to be `sliverHeight` from the top of the container
            const currentBottomFromTop =
              userMessageRect.bottom - containerRect.top
            const desiredBottomFromTop = sliverHeight

            // Calculate how much we need to scroll
            const scrollNeeded = currentBottomFromTop - desiredBottomFromTop

            // Scroll to position the user message correctly
            scrollContainer.scrollTo({
              top: scrollContainer.scrollTop + scrollNeeded,
              behavior: "smooth",
            })
          })
        }
      }
    )
  )

  // With normal column flow, we need to reverse messages for display
  // API returns newest-first, but DOM needs oldest-first for visual top-to-bottom
  const displayMessages = createMemo(() => messages().slice().reverse())

  const isLoading = createMemo(
    () => isAuthLoading() || conversationHistory.isLoading
  )
  const hasContent = createMemo(() => messages().length > 0)

  // Visibility transition for messages (iOS delay for smooth rendering)
  createEffect(() => {
    let isMounted = true

    if (!conversationHistory.isLoading && messages().length > 0) {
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

  const handleShowMemories = (message: Memory) => {
    try {
      showMemoryNetwork(message)
    } catch (error) {
      console.error("Error showing memory network:", error)
      toast.error("Failed to show memory network")
    }
  }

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
            style={{
              opacity: messagesVisible() ? 1 : 0,
              transition: UI_CONSTANTS.OPACITY_TRANSITION,
            }}
            role="log"
            aria-label="Chat messages"
          >
            {/* With normal column flow: DOM order = visual order (top to bottom) */}

            {/* 1. LoadMoreButton - first in DOM = visual TOP */}
            <LoadMoreButton
              hasNextPage={conversationHistory.hasNextPage}
              isLoading={conversationHistory.isLoading}
              isFetchingNextPage={conversationHistory.isFetchingNextPage}
              fetchNextPage={fetchNextPage}
            />

            {/* 2. ServerMessages - messages oldest-first (reversed for display) */}
            {/* User messages are stable DOM, assistant messages swap between streaming/finalized */}
            {/* Wrapper provides bottom padding for swipe affordance above sticky SendMessage */}
            <MessagesList
              messages={displayMessages()}
              streamingAssistant={streamingAssistant()}
              onShowMemories={handleShowMemories}
              isStreaming={!!streamingAssistant()}
            />

            {/* 3. StreamingIndicator - only shown when waiting but no streaming assistant yet */}
            <StreamingIndicator
              hasStreamingAssistant={!!streamingAssistant()}
              isWaitingForResponse={isWaitingForResponse()}
            />

            {/* 4. SendMessage (sticky bottom) - last in DOM = visual bottom */}
            <Show when={props.sendMessage}>
              <div class="sticky bottom-0 z-20 bg-background">
                {props.sendMessage}
              </div>
            </Show>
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
// MessagesList - Wrapper that activates gesture buffer on first stream
// ----------------------------------------------------------------------------

interface MessagesListProps {
  messages: Memory[]
  streamingAssistant: StreamingAssistant | null
  onShowMemories: (message: Memory) => void
  isStreaming: boolean
}

const MessagesList: Component<MessagesListProps> = (props) => {
  let containerRef!: HTMLDivElement
  let bufferActivated = false

  // Activate gesture buffer on first stream (once only, never unset)
  createEffect(() => {
    if (props.isStreaming && !bufferActivated && containerRef) {
      containerRef.style.setProperty(
        "--gesture-buffer",
        "clamp(320px, 50vh, 640px)"
      )
      bufferActivated = true
    }
  })

  return (
    <div ref={containerRef} class="messages-list">
      <ServerMessages
        messages={props.messages}
        streamingAssistant={props.streamingAssistant}
        onShowMemories={props.onShowMemories}
      />
    </div>
  )
}

// ----------------------------------------------------------------------------
// ServerMessages - Renders all messages (user messages always from cache,
// assistant messages either streaming or finalized)
// ----------------------------------------------------------------------------

interface ServerMessagesProps {
  messages: Memory[]
  streamingAssistant: StreamingAssistant | null
  onShowMemories: (message: Memory) => void
}

const ServerMessages: Component<ServerMessagesProps> = (props) => {
  // With normal column flow, content grows downward (away from scroll origin)
  // No spacer or ResizeObserver needed - scroll position is structurally stable

  return (
    <For each={props.messages}>
      {(message) => {
        // Check if this message is currently streaming
        const isPending = () =>
          props.streamingAssistant?.pendingMessageId === message.id

        return (
          <div class="message-pair" data-message-id={message.id}>
            {/* User message - always from cache (stable DOM) */}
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

            {/* Assistant message - streaming OR finalized */}
            <Show
              when={isPending()}
              fallback={
                <Show
                  when={
                    (message.output && message.output.length > 0) ||
                    (message.seedMemories && message.seedMemories.length > 0)
                  }
                >
                  {/* Finalized assistant response */}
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
              }
            >
              {/* Streaming assistant response - no spacer needed with normal column flow */}
              <ChatMessage
                outputParts={props.streamingAssistant!.output}
                timestamp={message.timestamp}
                isUser={false}
                isOptimistic={true}
                imagePartial={props.streamingAssistant!.generatedImagePartial}
                menuProps={{
                  id: message.id,
                  onShowMemories: () => props.onShowMemories(message),
                }}
              />
            </Show>
          </div>
        )
      }}
    </For>
  )
}

// ----------------------------------------------------------------------------
// StreamingIndicator - Shows typing indicator when stream detected but no content yet
// ----------------------------------------------------------------------------

interface StreamingIndicatorProps {
  hasStreamingAssistant: boolean
  isWaitingForResponse: boolean
}

const StreamingIndicator: Component<StreamingIndicatorProps> = (props) => {
  return (
    <Show when={!props.hasStreamingAssistant && props.isWaitingForResponse}>
      <div class="message-pair">
        <div class="flex items-start gap-2 px-3 py-2">
          <TypingIndicator />
        </div>
      </div>
    </Show>
  )
}
