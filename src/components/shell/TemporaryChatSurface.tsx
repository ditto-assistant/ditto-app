import { PageHeading } from "@/components/shell/PageHeading"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { type SpaceTrial, takeTrial } from "@/lib/spaceTrial"
import { getShareBaseURL } from "@/lib/apiBase"
import ChatMessage from "@/components/chat-message/ChatMessage"
import ChatScroller from "@/components/chat/ChatScroller"
import type { ChatScrollController } from "@/lib/chat/scrollController"
import { BrandIcon } from "@/components/shell/Brand"
import {
  requestTemporaryChatSend,
  temporaryChatSendRequest,
  temporaryChatStopRequest,
} from "@/components/shell/temporaryChatComposer"
import { useAuth } from "@/hooks/useAuth"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useTemporaryChatsStore } from "@/hooks/useTemporaryChatsStore"
import {
  temporaryReplyText,
  useTemporaryReplyReport,
} from "@/hooks/useTemporaryReplyReport"
import { useTemporaryChatTurn } from "@/hooks/useTemporaryChatTurn"
import { useUserAvatar } from "@/hooks/useUserAvatar"
import {
  endAllTemporaryChatSessions,
  endTemporaryChatSession,
  startTemporaryChatHeartbeat,
} from "@/lib/temporaryChatUploads"
import {
  activeTemporaryChat,
  formatTemporaryChatTimeLeft,
  removeTemporaryChat,
  setActiveTemporaryChatID,
  type TemporaryChatMessage,
  temporaryChatsScope,
} from "@/lib/temporaryChats"
import type { JSX } from "@solidjs/web"

const STARTERS = [
  "Think something through",
  "Ask what my memories say about…",
  "Draft something",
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
        <PageHeading id="v2-temporary-empty-heading">
          Talk it through in a temporary chat.
        </PageHeading>
        <p>
          Ditto can use your memories to help. The chat history is kept only on
          this device. Ditto deletes it after 24 hours, or the next time you
          open the app after that. Ditto and its AI providers still process your
          messages and files. Files Ditto creates, screenshots it takes and
          requests you're asked to approve are saved on our servers. So is
          anything you confirm, connect or save from this chat.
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
  const reportReply = useTemporaryReplyReport()
  const avatar = useUserAvatar()
  const chat = createMemo(() => activeTemporaryChat())
  const [pendingTrial, setPendingTrial] = createSignal<SpaceTrial>()
  const trial = createMemo(() => chat()?.spaceTrial ?? pendingTrial())
  createEffect(
    () => [temporaryChatsScope(), user()?.uid] as const,
    ([uid, viewer]) => {
      setPendingTrial(undefined)
      if (!uid || uid !== viewer) return
      const url = new URL(window.location.href)
      const next = takeTrial(url)
      if (!next) return
      history.replaceState(history.state, "", url)
      surfaces.setTemporaryChatDraft("")
      setActiveTemporaryChatID(null)
      setPendingTrial(next)
    }
  )
  const messages = createMemo<readonly TemporaryChatMessage[]>(
    () => chat()?.messages ?? []
  )
  const [now, setNow] = createSignal(Date.now())
  const tick = setInterval(() => setNow(Date.now()), 60 * 1000)
  onCleanup(() => clearInterval(tick))

  createEffect(temporaryChatSendRequest, (request, previous) => {
    if (previous === undefined || request.seq === 0) return
    void turn.send(request.text, request.attachments, pendingTrial())
  })

  // A temporary session ends when its chat stops being the open one (New,
  // another temporary chat, Delete now), when this surface closes (leaving
  // Temporary mode), and when the page closes or reloads. Its uploads go then,
  // "like Snapchat" (DITTO-2661); the server TTL covers a page that dies
  // without saying so.
  createEffect(
    () => chat()?.id,
    (currentChatID, previousChatID) => {
      if (currentChatID) setPendingTrial(undefined)
      if (previousChatID && previousChatID !== currentChatID) {
        // Stop its turn first, or a send still uploading could hand the
        // model links to files this deletes.
        turn.cancelChat(previousChatID)
        void endTemporaryChatSession(previousChatID)
      }
    }
  )
  // This tab is using its sessions while the surface is open; other tabs
  // leave them alone until it stops (see temporaryChatUploads).
  createEffect(
    () => user()?.uid ?? "",
    (uid) => (uid ? startTemporaryChatHeartbeat(uid) : undefined)
  )
  onCleanup(() => {
    void endTemporaryChatSession(activeTemporaryChat()?.id)
  })
  if (typeof window !== "undefined") {
    const onPageHide = (): void => {
      void endAllTemporaryChatSessions({ keepalive: true })
    }
    window.addEventListener("pagehide", onPageHide)
    onCleanup(() => window.removeEventListener("pagehide", onPageHide))
  }

  createEffect(temporaryChatStopRequest, (count, previous) => {
    if (previous === undefined || count === 0) return
    turn.cancel()
  })

  // Following the stream needs no script: the scroller is column-reverse
  // (src/lib/chat/scrollController.ts), so a reader at the latest message
  // stays there as tokens arrive and a reader who scrolled up is left alone.
  // Only a NEW turn (the person just sent it) brings them back to the latest.
  let feedScroll: ChatScrollController | null = null
  let seenMessageCount = 0
  let seenChatID: string | undefined
  createEffect(
    () => ({ currentChatID: chat()?.id, count: messages().length }),
    ({ currentChatID, count }) => {
      const isNewTurn = currentChatID === seenChatID && count > seenMessageCount
      seenChatID = currentChatID
      seenMessageCount = count
      if (isNewTurn) feedScroll?.toLatest({ reason: "send" })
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
    // Before the chat is gone, or its uploads would be forgotten.
    void endTemporaryChatSession(current.id)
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

  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let surfaceRef!: HTMLElement
  return (
    <section
      ref={surfaceRef}
      class="depth-surface temporary-surface"
      data-main-surface="temporary"
    >
      {/* The same column-reverse scroller the chat feed uses, with its
          Jump-to-latest overlay. Its scroll view carries the chat feed's
          selector so capture tooling reads THIS scroller. */}
      <ChatScroller
        class="temporary-feed"
        scrollViewClassName="messages-scroll-view temporary-scroll"
        resetKey={chat()?.id ?? "none"}
        isStreaming={turn.streamingMessageID() !== null}
        onController={(controller) => {
          feedScroll = controller
        }}
        role="log"
        aria-label="Temporary chat messages"
      >
        <Show when={trial()}>
          {(space) => (
            <div class="mx-auto my-3 max-w-xl rounded-2xl border border-border bg-muted p-4 text-sm">
              <a
                class="font-semibold underline"
                href={getShareBaseURL() + "/@" + space().handle}
              >
                @{space().handle}
              </a>
              <p>
                Temporary chat · Using{" "}
                {space().subject
                  ? "the selected public topic"
                  : "published notes"}{" "}
                with your Ditto credits. No subscription required.
              </p>

              <button
                type="button"
                class="min-h-11 underline"
                onClick={() => {
                  setPendingTrial(undefined)
                  // Start fresh so the old transcript cannot carry the source into new turns.
                  if (chat()) startNew()
                }}
              >
                {chat()
                  ? "Continue without Space in a new chat"
                  : "Remove Space"}
              </button>
            </div>
          )}
        </Show>
        <Show when={chat()}>
          <header class="temporary-header">
            <span class="temporary-badge" aria-hidden="true">
              <BrandIcon name="temporary-chat" />
            </span>
            <span class="temporary-heading">
              <p>Temporary chat</p>
              <PageHeading>{chat()?.title || "New temporary chat"}</PageHeading>
              <p class="temporary-meta" role="status">
                <strong>Not saved to memory.</strong>{" "}
                <Show when={chat()}>
                  {(current) => (
                    <>
                      Deletes itself in{" "}
                      {formatTemporaryChatTimeLeft(current().expiresAt, now())},
                      or the next time you open the app after that.
                    </>
                  )}
                </Show>{" "}
                Ditto can still read your memories to help. Files it creates,
                screenshots it takes, requests you're asked to approve and what
                you confirm, connect or save here are kept on our servers.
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
          fallback={
            <Show
              when={!trial()}
              fallback={
                <div class="temporary-empty">
                  <div class="temporary-empty-copy">
                    <PageHeading>Ask about this Space</PageHeading>
                    <p>
                      Your Ditto can use your memories alongside the published
                      notes. The chat history is kept only on this device. Ditto
                      deletes it after 24 hours, or the next time you open the
                      app after that. Ditto and its AI providers still process
                      your messages and files.
                    </p>
                    <button
                      type="button"
                      class="min-h-11 underline"
                      onClick={() =>
                        surfaces.setTemporaryChatDraft(
                          "What are the recurring themes? Cite the relevant notes."
                        )
                      }
                    >
                      Explore recurring themes
                    </button>
                  </div>
                </div>
              }
            >
              <TemporaryChatEmptyState onSelectStarter={selectStarter} />
            </Show>
          }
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
                        isLatestReply={message.id === messages().at(-1)?.id}
                        isOptimistic={isStreaming()}
                        actorUID={user()?.uid}
                        hideActions={{ delete: true, feedback: true }}
                        reportHandler={reportReply(() =>
                          temporaryReplyText(message)
                        )}
                        menuProps={{ id: message.id }}
                      />
                    </Show>
                    <Show when={message.attachmentsRemoved}>
                      <p class="temporary-meta temporary-attachments-removed">
                        Attachments were deleted when that temporary session
                        ended.
                      </p>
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
      </ChatScroller>
    </section>
  )
}
