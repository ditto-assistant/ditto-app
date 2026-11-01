import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import ChatMessage from "@/components/chat-message/ChatMessage"
import ChatScrollView from "@/components/chat/ChatScrollView"
import { useReducedMotion } from "@/hooks/useMediaQuery"
import { createScrollController } from "@/lib/chat/scrollController"
import { BrandIcon } from "@/components/shell/Brand"
import {
  requestTemporaryChatSend,
  setTemporaryChatScrollControl,
  temporaryChatSendRequest,
  temporaryChatStopRequest,
} from "@/components/shell/temporaryChatComposer"
import { useAuth } from "@/hooks/useAuth"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useTemporaryChatsStore } from "@/hooks/useTemporaryChatsStore"
import { useTemporaryChatTurn } from "@/hooks/useTemporaryChatTurn"
import { useUserAvatar } from "@/hooks/useUserAvatar"
import {
  activeTemporaryChat,
  formatTemporaryChatTimeLeft,
  removeTemporaryChat,
  setActiveTemporaryChatID,
  type TemporaryChatMessage,
} from "@/lib/temporaryChats"
import type { JSX } from "@solidjs/web"

const STARTERS = [
  "Think through something privately",
  "Ask what my memories say about…",
  "Draft something off the record",
]

export function TemporaryChatEmptyState(props: {
  onSelectStarter: (starter: string) => void
}): JSX.Element {
  return (
    <section
      class="temporary-empty"
      aria-labelledby="v2-temporary-empty-heading"
    >
      <div class="temporary-empty-copy">
        <h1 id="v2-temporary-empty-heading">
          Talk it through. Nothing sticks.
        </h1>
        <p>
          Ditto can use your memories to help, but nothing from this chat is
          saved. It stays on this device and disappears after 24 hours.
        </p>
      </div>
      <div
        class="temporary-starters"
        role="group"
        aria-labelledby="temporary-starters-label"
      >
        <p id="temporary-starters-label" class="temporary-starters-label">
          Try a starting point
        </p>
        <For each={STARTERS}>
          {(starter) => (
            <button
              type="button"
              class="temporary-starter"
              onClick={() => props.onSelectStarter(starter)}
            >
              <span>{starter}</span>
              <BrandIcon name="forward" />
            </button>
          )}
        </For>
      </div>
    </section>
  )
}

/**
 * A Temporary Chat: a real conversation with Ditto that is never saved.
 *
 * Renders the chat's transcript with the same `ChatMessage` rows a saved
 * thread uses, streams the reply in place, and says — at the top, in the
 * empty state, and in the rail — exactly what makes it temporary: nothing is
 * written to memory, and the chat deletes itself after a day.
 *
 * The composer is borrowed from ChatFeed's chrome (see
 * temporaryChatComposer); its submit arrives here as a bumped counter.
 */
export default function TemporaryChatSurface() {
  const surfaces = useSurfaceCoordinator()
  const { user } = useAuth()
  useTemporaryChatsStore()
  const turn = useTemporaryChatTurn()
  const avatar = useUserAvatar()
  const chat = createMemo(() => activeTemporaryChat())
  const messages = createMemo<readonly TemporaryChatMessage[]>(
    () => chat()?.messages ?? []
  )
  const [now, setNow] = createSignal(Date.now())
  const tick = setInterval(() => setNow(Date.now()), 60 * 1000)
  onCleanup(() => {
    clearInterval(tick)
    setTemporaryChatScrollControl(null)
  })

  createEffect(temporaryChatSendRequest, (request, previous) => {
    if (previous === undefined || request.seq === 0) return
    void turn.send(request.text)
  })

  createEffect(temporaryChatStopRequest, (count, previous) => {
    if (previous === undefined || count === 0) return
    turn.cancel()
  })

  // This surface's own scroll owner: following the stream while the reader
  // is at the bottom, anchoring them when they are not.
  const prefersReducedMotion = useReducedMotion()
  const scrollController = createScrollController({
    rowSelector: ".message-pair[data-message-id]",
    prefersReducedMotion: () => prefersReducedMotion() === true,
  })
  // A NEW turn always goes to the latest — the person just sent it.
  createEffect(
    () => ({ chatID: chat()?.id, count: messages().length }),
    (current, previous) => {
      if (!previous || current.chatID !== previous.chatID) return
      if (current.count > previous.count) {
        scrollController.scrollToLatest({ smooth: true, follow: false })
      }
    }
  )

  const startNew = (): void => {
    turn.cancel()
    setActiveTemporaryChatID(null)
    surfaces.openTemporaryChats({ focus: true })
  }

  const deleteThis = (): void => {
    const current = chat()
    if (!current) return
    turn.cancel()
    removeTemporaryChat(current.id)
    surfaces.openTemporaryChats({ focus: true })
  }

  const selectStarter = (starter: string): void => {
    if (starter.endsWith("…")) {
      surfaces.setTemporaryChatDraft(starter.slice(0, -1))
      surfaces.openTemporaryChats({ focus: true })
      return
    }
    requestTemporaryChatSend(starter)
  }

  return (
    <section
      class="depth-surface temporary-surface"
      data-main-surface="temporary"
    >
      {/* The same scroll view the chat feed uses, with its own controller:
          it follows the newest turn while the reader is at the bottom, never
          fights a reader who scrolled up, and publishes the "Jump to latest"
          control that ChatFeed's overlay renders. */}
      <ChatScrollView
        controller={scrollController}
        class="temporary-feed"
        scrollViewClassName="messages-scroll-view temporary-scroll"
        landKey={`temporary:${chat()?.id ?? "none"}`}
        isStreaming={turn.streamingMessageID() !== null}
        onScrollControlChange={setTemporaryChatScrollControl}
        role="log"
        aria-label="Temporary chat messages"
      >
        <Show when={chat()}>
          <header class="temporary-header">
            <span class="temporary-badge" aria-hidden="true">
              <BrandIcon name="temporary-chat" />
            </span>
            <span class="temporary-heading">
              <p>Temporary chat</p>
              <h1>{chat()?.title || "New temporary chat"}</h1>
              <p class="temporary-meta" role="status">
                <strong>Not saved to memory.</strong>{" "}
                <Show when={chat()}>
                  {(current) => (
                    <>
                      Deletes itself in{" "}
                      {formatTemporaryChatTimeLeft(current().expiresAt, now())}.
                    </>
                  )}
                </Show>{" "}
                Ditto can still read your memories to help.
              </p>
            </span>
            <span class="temporary-actions">
              <button
                type="button"
                class="temporary-action"
                onClick={deleteThis}
              >
                <BrandIcon name="close" />
                Delete now
              </button>
              <button
                type="button"
                class="temporary-action is-primary"
                onClick={startNew}
              >
                <BrandIcon name="chat-plus" />
                New
              </button>
            </span>
          </header>
        </Show>

        <Show
          when={messages().length > 0}
          fallback={<TemporaryChatEmptyState onSelectStarter={selectStarter} />}
        >
          <div class="temporary-messages">
            <For each={messages()}>
              {(message) => {
                const isStreaming = () =>
                  message.status === "streaming" &&
                  turn.streamingMessageID() === message.id
                return (
                  <div
                    class="message-pair"
                    data-message-id={message.id}
                    data-streaming={isStreaming() ? "true" : undefined}
                  >
                    <ChatMessage
                      inputParts={message.input}
                      timestamp={message.timestamp}
                      isUser={true}
                      userAvatarSrc={avatar()}
                      actorUID={user()?.uid}
                      hideActions={{ delete: true, feedback: true }}
                      menuProps={{ id: message.id }}
                    />
                    <Show
                      when={
                        isStreaming() ||
                        message.output.length > 0 ||
                        message.status === "error"
                      }
                    >
                      <ChatMessage
                        outputParts={message.output}
                        timestamp={message.timestamp}
                        isUser={false}
                        isOptimistic={isStreaming()}
                        actorUID={user()?.uid}
                        hideActions={{ delete: true, feedback: true }}
                        menuProps={{ id: message.id }}
                      />
                    </Show>
                    <Show when={message.status === "error" && message.error}>
                      <p class="temporary-error" role="alert">
                        {message.error}
                      </p>
                    </Show>
                  </div>
                )
              }}
            </For>
          </div>
        </Show>
      </ChatScrollView>
    </section>
  )
}
