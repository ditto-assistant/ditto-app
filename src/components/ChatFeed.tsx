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
import { useAuth } from "@/hooks/useAuth"
import {
  type StreamingAssistant,
  useConversationHistory,
} from "@/hooks/useConversationHistory"
import { createMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { useScrollPreservation } from "@/hooks/useScrollPreservation"
import { SCROLL_CONSTANTS, UI_CONSTANTS } from "./ChatFeed/constants"
import CustomScrollToBottom from "./CustomScrollToBottom"
import ChatMessage from "./chat-message/ChatMessage"
import ConversationSkeleton from "./skeletons/ConversationSkeleton"

// ============================================================================
// ChatFeed - Main Component
// ============================================================================

interface ChatFeedProps {
  sendMessage: JSX.Element
}

const ChatFeed: Component<ChatFeedProps> = (props) => {
  const conversationHistory = useConversationHistory()
  const { messages, streamingAssistant, fetchNextPage } = conversationHistory
  const { showMemoryNetwork } = createMemoryNetwork()
  const { isLoading: isAuthLoading } = useAuth()

  // Scroll preservation for "Load more messages" pagination
  const { preserveScrollPosition } = useScrollPreservation({
    containerSelector: ".messages-scroll-view",
    isFetching: () => conversationHistory.isFetchingNextPage,
  })

  const fetchNextPageWithScrollPreservation = () => {
    preserveScrollPosition()
    fetchNextPage()
  }

  // ChatGPT-style slide-up scroll when new message starts streaming
  createEffect(
    on(
      () => streamingAssistant()?.pendingMessageId,
      (pendingId, prevPendingId) => {
        if (pendingId && !prevPendingId) {
          // New streaming message started - scroll user message mostly out of view
          // to give maximum viewport space to the streaming assistant response

          // Wait longer to ensure DOM is fully stable after optimistic update
          // The brief delay ensures that messages() has settled and the user message
          // element is fully rendered and positioned correctly in the DOM
          requestAnimationFrame(() => {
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

              // Guard: only scroll if the user message is actually visible and the scroll is reasonable
              // If currentBottomFromTop is negative or scrollNeeded is unreasonably large, skip the scroll
              // This prevents scrolling to top when the message isn't fully rendered yet
              const maxScroll =
                scrollContainer.scrollHeight - scrollContainer.clientHeight
              const targetScroll = scrollContainer.scrollTop + scrollNeeded

              if (
                currentBottomFromTop < 0 ||
                Math.abs(scrollNeeded) > scrollContainer.scrollHeight ||
                targetScroll < 0 ||
                targetScroll > maxScroll + 100 // Allow small overshoot for smooth scroll
              ) {
                console.debug(
                  "[ChatFeed] slide-up skipped - invalid geometry",
                  {
                    currentBottomFromTop,
                    scrollNeeded,
                    scrollHeight: scrollContainer.scrollHeight,
                    currentScroll: scrollContainer.scrollTop,
                    targetScroll,
                    maxScroll,
                  }
                )
                return
              }

              // Scroll to position the user message correctly
              console.debug("[ChatFeed] slide-up executing", {
                scrollNeeded,
                currentScroll: scrollContainer.scrollTop,
                targetScroll,
              })
              scrollContainer.scrollTo({
                top: targetScroll,
                behavior: "smooth",
              })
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

  // One-way latch: scrollOnReady transitions false→true exactly once (initial content load).
  // Using a plain reactive expression like `hasContent() && !isLoading()` would re-trigger
  // the scroll-to-bottom effect inside CustomScrollToBottom every time messages() briefly
  // becomes empty during optimistic updates (addOptimisticMessage), causing the feed to
  // jump to the top. The latch ensures the initial scroll only fires once. (#752)
  const [scrollOnReady, setScrollOnReady] = createSignal(false)
  createEffect(() => {
    if (!scrollOnReady() && hasContent() && !isLoading()) {
      setScrollOnReady(true)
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

  return (
    <div class="chat-feed-container">
      <CustomScrollToBottom
        class="messages-container"
        scrollViewClassName="messages-scroll-view"
        scrollOnReady={scrollOnReady()}
        style={{
          // opacity: messagesVisible() ? 1 : 0,
          transition: UI_CONSTANTS.OPACITY_TRANSITION,
        }}
        role="log"
        aria-label="Chat messages"
      >
        <Switch>
          <Match when={isLoading()}>
            <ConversationSkeleton />
          </Match>

          <Match when={!hasContent()}>
            <div class="empty-chat-message flex-1">
              <p>No messages yet. Start a conversation!</p>
            </div>
          </Match>

          <Match when={hasContent()}>
            {/* With normal column flow: DOM order = visual order (top to bottom) */}
            {/* 1. LoadMoreButton - first in DOM = visual TOP */}
            <LoadMoreButton
              hasNextPage={conversationHistory.hasNextPage}
              isLoading={conversationHistory.isLoading}
              isFetchingNextPage={conversationHistory.isFetchingNextPage}
              fetchNextPage={fetchNextPageWithScrollPreservation}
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
          </Match>
        </Switch>
        {/* 4. SendMessage (sticky bottom) - last in DOM = visual bottom */}
        <div class="sticky bottom-0 z-20 bg-background">
          {props.sendMessage}
        </div>
      </CustomScrollToBottom>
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
  // Scroll preservation is handled by the parent (ChatFeed) via fetchNextPageWithScrollPreservation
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
                                ...(message.retrievalMetadata && {
                                  retrieval: message.retrievalMetadata,
                                }),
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
