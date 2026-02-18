import { createVirtualizer } from "@tanstack/solid-virtual"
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
import { useScrollPreservation } from "@/hooks/useScrollPreservation"
import { getPlatformInfo } from "@/lib/platform"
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

  // Scroll element ref - shared between CustomScrollToBottom and the virtualizer
  const [scrollElement, setScrollElement] = createSignal<HTMLElement | null>(
    null
  )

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
          requestAnimationFrame(() => {
            const scrollContainer = scrollElement()
            if (!scrollContainer) return

            // Find the user message by data-message-id
            const userMessage = scrollContainer.querySelector(
              `[data-message-id="${pendingId}"] .items-end`
            ) as HTMLElement
            if (!userMessage) return

            const sliverHeight = SCROLL_CONSTANTS.USER_MESSAGE_VISIBLE_SLIVER
            const containerRect = scrollContainer.getBoundingClientRect()
            const userMessageRect = userMessage.getBoundingClientRect()

            // We want the bottom of the user message to be `sliverHeight` from the top of the container
            const currentBottomFromTop =
              userMessageRect.bottom - containerRect.top
            const desiredBottomFromTop = sliverHeight
            const scrollNeeded = currentBottomFromTop - desiredBottomFromTop

            if (scrollNeeded > 0) {
              scrollContainer.scrollTo({
                top: scrollContainer.scrollTop + scrollNeeded,
                behavior: "smooth",
              })
            }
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
        scrollOnReady={hasContent() && !isLoading()}
        onScrollElement={setScrollElement}
        style={{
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
            <WelcomeEmptyState />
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
            {/* 2. Virtualized message list */}
            <VirtualizedMessagesList
              messages={displayMessages()}
              streamingAssistant={streamingAssistant()}
              onShowMemories={handleShowMemories}
              isStreaming={!!streamingAssistant()}
              scrollElement={scrollElement}
            />
          </Match>
        </Switch>
        {/* 3. SendMessage (sticky bottom) - last in DOM = visual bottom */}
        <div class="sticky bottom-0 z-20 bg-background">
          {props.sendMessage}
        </div>
      </CustomScrollToBottom>
    </div>
  )
}

export default ChatFeed

// ============================================================================
// WelcomeEmptyState - First-time / empty chat onboarding prompt
// ============================================================================

// Starter prompts to help new users kick off a conversation naturally.
// Keep to 4 so the grid stays balanced on all screen sizes.
const STARTER_PROMPTS = [
  "What can you help me with?",
  "Tell me something interesting about yourself",
  "Help me set a goal I can actually stick to",
  "What should I work on right now?",
] as const

const WelcomeEmptyState: Component = () => {
  const { setMessage } = useComposeContext()

  const handleStarterClick = (prompt: string) => {
    // Pre-fill the compose box so the user can review/edit before sending
    setMessage(prompt)
    // Only auto-focus on desktop — programmatic focus on mobile triggers the
    // virtual keyboard immediately which is jarring UX (layout jumps up).
    const { isMobile } = getPlatformInfo()
    if (!isMobile) {
      document
        .querySelector<HTMLTextAreaElement>(
          "textarea[placeholder='Message Ditto']"
        )
        ?.focus()
    }
  }

  return (
    <div class="empty-chat-message flex-1">
      <div class="welcome-state">
        <div class="welcome-avatar" aria-hidden="true">
          D
        </div>
        <h2 class="welcome-heading">Hey, I'm Ditto</h2>
        <p class="welcome-subtext">
          Your AI assistant that actually remembers you. Ask me anything to get
          started.
        </p>
        <div
          class="starter-prompts"
          role="list"
          aria-label="Conversation starters"
        >
          <For each={STARTER_PROMPTS}>
            {(prompt) => (
              <button
                class="starter-prompt-btn"
                role="listitem"
                onClick={() => handleStarterClick(prompt)}
                type="button"
              >
                {prompt}
              </button>
            )}
          </For>
        </div>
      </div>
    </div>
  )
}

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
// VirtualizedMessagesList - TanStack Virtual-powered message list
// ----------------------------------------------------------------------------

interface VirtualizedMessagesListProps {
  messages: Memory[]
  streamingAssistant: StreamingAssistant | null
  onShowMemories: (message: Memory) => void
  isStreaming: boolean
  scrollElement: () => HTMLElement | null
}

const VirtualizedMessagesList: Component<VirtualizedMessagesListProps> = (
  props
) => {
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

  // The index of the currently streaming message pair (always the last/newest)
  const streamingIndex = createMemo(() => {
    if (!props.streamingAssistant) return -1
    return props.messages.findIndex(
      (m) => m.id === props.streamingAssistant!.pendingMessageId
    )
  })

  const virtualizer = createVirtualizer<HTMLElement, HTMLDivElement>({
    get count() {
      return props.messages.length
    },
    getScrollElement: props.scrollElement,
    // Estimate: average message pair height ~120px (variable - measured dynamically)
    estimateSize: () => 120,
    overscan: 3,
    // Dynamic measurement via ResizeObserver - critical for variable-height chat messages
    measureElement: (el: Element) => el.getBoundingClientRect().height,
    // Always include the streaming item in the render window so streaming works correctly
    rangeExtractor: (range: {
      startIndex: number
      endIndex: number
      overscan: number
      count: number
    }) => {
      const start = Math.max(0, range.startIndex - range.overscan)
      const end = Math.min(range.count - 1, range.endIndex + range.overscan)
      const indices: number[] = []
      for (let i = start; i <= end; i++) {
        indices.push(i)
      }
      // Always include streaming index (if active and not already in range)
      const streamIdx = streamingIndex()
      if (streamIdx >= 0 && !indices.includes(streamIdx)) {
        indices.push(streamIdx)
        indices.sort((a, b) => a - b)
      }
      return indices
    },
  })

  return (
    <div
      ref={containerRef}
      class="messages-list"
      style={{
        // Total height required by virtualizer - creates correct scroll space
        height: `${virtualizer.getTotalSize()}px`,
        position: "relative",
      }}
    >
      <For each={virtualizer.getVirtualItems()}>
        {(virtualItem) => {
          const msg = () => props.messages[virtualItem.index]
          const isPending = () =>
            props.streamingAssistant?.pendingMessageId === msg()?.id

          return (
            <div
              // data-index is required by measureElement to track item sizes
              data-index={virtualItem.index}
              ref={(el) => {
                // Register element for dynamic measurement
                queueMicrotask(() => virtualizer.measureElement(el))
              }}
              class="message-pair"
              data-message-id={msg()?.id}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                // Transform positions the item at its virtual offset
                transform: `translateY(${virtualItem.start}px)`,
              }}
            >
              {/* User message - always from cache (stable DOM) */}
              <Show
                when={(() => {
                  const m = msg()
                  return m && m.input && m.input.length > 0 ? m : undefined
                })()}
              >
                {(m) => (
                  <ChatMessage
                    inputParts={m().input}
                    timestamp={m().timestamp}
                    isUser={true}
                    menuProps={{
                      id: m().id,
                      onShowMemories: () => props.onShowMemories(m()),
                    }}
                  />
                )}
              </Show>

              {/* Assistant message - streaming OR finalized */}
              <Show
                when={isPending()}
                fallback={
                  <Show
                    when={(() => {
                      const m = msg()
                      return m &&
                        ((m.output && m.output.length > 0) ||
                          (m.seedMemories && m.seedMemories.length > 0))
                        ? m
                        : undefined
                    })()}
                  >
                    {(m) => {
                      const msgData = m()
                      return (
                        /* Finalized assistant response */
                        <ChatMessage
                          outputParts={
                            msgData.seedMemories &&
                            msgData.seedMemories.length > 0
                              ? [
                                  {
                                    type: "seed_memories",
                                    content: JSON.stringify({
                                      memories: msgData.seedMemories,
                                      ...(msgData.retrievalMetadata && {
                                        retrieval: msgData.retrievalMetadata,
                                      }),
                                    }),
                                  },
                                  ...(msgData.output || []),
                                ]
                              : msgData.output || []
                          }
                          timestamp={msgData.timestamp}
                          isUser={false}
                          menuProps={{
                            id: msgData.id,
                            onShowMemories: () => props.onShowMemories(msgData),
                          }}
                        />
                      )
                    }}
                  </Show>
                }
              >
                {/* Streaming assistant response */}
                <ChatMessage
                  outputParts={props.streamingAssistant!.output}
                  timestamp={msg()?.timestamp}
                  isUser={false}
                  isOptimistic={true}
                  imagePartial={props.streamingAssistant!.generatedImagePartial}
                  menuProps={{
                    id: msg()?.id,
                    onShowMemories: () => {
                      const m = msg()
                      if (m) props.onShowMemories(m)
                    },
                  }}
                />
              </Show>
            </div>
          )
        }}
      </For>
    </div>
  )
}
