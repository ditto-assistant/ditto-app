import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import ChatMessage from "@/components/chat-message/ChatMessage"
import CustomScrollToBottom from "@/components/CustomScrollToBottom"
import { V2Icon } from "@/components/v2/V2Brand"
import {
  requestV2TemporaryChatSend,
  setV2TemporaryChatScrollControl,
  v2TemporaryChatSendRequest,
  v2TemporaryChatStopRequest,
} from "@/components/v2/v2TemporaryChatComposer"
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

export function V2TemporaryChatEmptyState(props: {
  onSelectStarter: (starter: string) => void
}): JSX.Element {
  return (
    <section
      class="v2-temporary-empty"
      aria-labelledby="v2-temporary-empty-heading"
    >
      <div class="v2-temporary-empty-copy">
        <h1 id="v2-temporary-empty-heading">
          Talk it through. Nothing sticks.
        </h1>
        <p>
          Ditto can use your memories to help, but nothing from this chat is
          saved. It stays on this device and disappears after 24 hours.
        </p>
      </div>
      <div
        class="v2-temporary-starters"
        role="group"
        aria-labelledby="v2-temporary-starters-label"
      >
        <p id="v2-temporary-starters-label" class="v2-temporary-starters-label">
          Try a starting point
        </p>
        <For each={STARTERS}>
          {(starter) => (
            <button
              type="button"
              class="v2-temporary-starter"
              onClick={() => props.onSelectStarter(starter)}
            >
              <span>{starter}</span>
              <V2Icon name="forward" />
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
 * v2TemporaryChatComposer); its submit arrives here as a bumped counter.
 */
export default function V2TemporaryChatSurface() {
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
    setV2TemporaryChatScrollControl(null)
  })

  createEffect(v2TemporaryChatSendRequest, (request, previous) => {
    if (previous === undefined || request.seq === 0) return
    void turn.send(request.text)
  })

  createEffect(v2TemporaryChatStopRequest, (count, previous) => {
    if (previous === undefined || count === 0) return
    turn.cancel()
  })

  // Follow the stream. The wrapper below owns geometry and the jump control,
  // but pinning during streaming is the feed's job (ChatFeed does the same):
  // a NEW turn always lands at the bottom — the person just sent it — while
  // streamed tokens only nudge the box when the reader is already near the
  // bottom, so scrolling up to re-read is never fought.
  let seenMessageCount = 0
  let seenChatID: string | undefined
  createEffect(
    () => {
      const currentChatID = chat()?.id
      const count = messages().length
      const last = messages()[count - 1]
      return {
        currentChatID,
        count,
        hasLast: !!last,
        text: last?.output.map((part) => part.content).join(""),
        status: last?.status,
      }
    },
    ({ currentChatID, count, hasLast }) => {
      if (!hasLast) {
        seenMessageCount = 0
        seenChatID = currentChatID
        return
      }
      const isNewTurn = currentChatID !== seenChatID || count > seenMessageCount
      seenChatID = currentChatID
      seenMessageCount = count
      requestAnimationFrame(() => {
        const view = surfaceRef?.querySelector<HTMLElement>(
          ".v2-temporary-scroll"
        )
        if (!view) return
        const distance = view.scrollHeight - view.scrollTop - view.clientHeight
        if (isNewTurn || distance < 240) view.scrollTop = view.scrollHeight
      })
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
    requestV2TemporaryChatSend(starter)
  }

  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let surfaceRef!: HTMLElement
  return (
    <section
      ref={surfaceRef}
      class="v2-depth-surface v2-temporary-surface"
      data-main-surface="temporary"
    >
      {/* The same scroll wrapper the chat feed uses: it owns the geometry
          (pinning to the newest turn while streaming, never fighting a reader
          who scrolled up) and publishes the "Jump to latest" control that the
          composer shelf renders. Its scroll view carries the chat feed's
          selector so the chat-scroll helpers act on THIS scroller. */}
      <CustomScrollToBottom
        class="v2-temporary-feed"
        scrollViewClassName="messages-scroll-view v2-temporary-scroll"
        resetKey={chat()?.id ?? "none"}
        scrollRequestKey={messages().length}
        isStreaming={turn.streamingMessageID() !== null}
        externalScrollControl
        onScrollControlChange={setV2TemporaryChatScrollControl}
        role="log"
        aria-label="Temporary chat messages"
      >
        <Show when={chat()}>
          <header class="v2-temporary-header">
            <span class="v2-temporary-badge" aria-hidden="true">
              <V2Icon name="temporary-chat" />
            </span>
            <span class="v2-temporary-heading">
              <p class="v2-files-eyebrow">Temporary chat</p>
              <h1>{chat()?.title || "New temporary chat"}</h1>
              <p class="v2-temporary-meta" role="status">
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
            <span class="v2-temporary-actions">
              <button
                type="button"
                class="v2-temporary-action"
                onClick={deleteThis}
              >
                <V2Icon name="close" />
                Delete now
              </button>
              <button
                type="button"
                class="v2-temporary-action is-primary"
                onClick={startNew}
              >
                <V2Icon name="chat-plus" />
                New
              </button>
            </span>
          </header>
        </Show>

        <Show
          when={messages().length > 0}
          fallback={
            <V2TemporaryChatEmptyState onSelectStarter={selectStarter} />
          }
        >
          <div class="v2-temporary-messages">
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
                      <p class="v2-temporary-error" role="alert">
                        {message.error}
                      </p>
                    </Show>
                  </div>
                )
              }}
            </For>
          </div>
        </Show>
      </CustomScrollToBottom>
    </section>
  )
}
