import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { ArrowLeft, Send, Users } from "lucide-solid"
import type { ChatAgent } from "@/api/chatAgents"
import { threadTopic } from "@/api/chatSocket"
import type { GroupChatMessage, GroupChatParticipant } from "@/api/groupChats"
import { senderHue, senderInitials } from "@/components/chat-message/SenderTag"
import AgentAvatar from "@/components/shell/AgentAvatar"
import { Button } from "@/components/ui/button"
import { useChatSocket } from "@/contexts/ChatSocketContext"
import { useAuth } from "@/hooks/useAuth"
import {
  useGroupChat,
  useGroupChatMessages,
  usePostGroupChatMessage,
} from "@/hooks/useGroupChats"
import {
  discardDraft,
  type DraftScope,
  readLocalDraft,
  saveDraft,
} from "@/lib/composerDrafts"
import { groupChatStreamsFor } from "@/lib/groupChatState"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import GroupChatParticipantsPanel from "./GroupChatParticipantsPanel"
import { isComposingKey } from "@/lib/isComposingKey"
import "./GroupChatSurface.css"

function agentForMessage(
  msg: GroupChatMessage,
  participants: readonly GroupChatParticipant[]
): ChatAgent {
  const match = participants.find(
    (p) =>
      p.participantType === "agent" && p.participantId === msg.authorAgentId
  )
  return {
    id: msg.authorAgentId || msg.id,
    kind: "chat",
    name: msg.authorName || match?.name || "Agent",
    mainThreadId: msg.authorAgentId || msg.id,
    status: "active",
    pinned: false,
    kgId: msg.authorAgentKgId || match?.agentKgId || "",
    threadCount: 0,
    lastActivityAt: null,
    connections: [],
    metadata: msg.avatar
      ? { avatar: msg.avatar }
      : match?.avatar
        ? { avatar: match.avatar }
        : {},
    createdAt: msg.createdAt ? new Date(msg.createdAt) : new Date(),
    updatedAt: msg.createdAt ? new Date(msg.createdAt) : new Date(),
  }
}

function formatMessageTime(iso: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ""
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(ms))
  } catch {
    return ""
  }
}

export default function GroupChatSurface(props: {
  threadId: string
  onClose?: () => void
}) {
  const { user, accountScopedStateVersion } = useAuth()
  const chatSocket = useChatSocket()
  const threadId = () => props.threadId
  const groupChatQuery = useGroupChat(threadId)
  const messagesQuery = useGroupChatMessages(threadId)
  const postMessage = usePostGroupChatMessage(threadId)

  const [panelOpen, setPanelOpen] = createSignal(false)
  const [draft, setDraft] = createSignal("")
  const [selectedAgentIds, setSelectedAgentIds] = createSignal<string[]>([])
  let scrollerRef: HTMLDivElement | undefined
  let pinnedToBottom = true

  const draftScope = createMemo<DraftScope | null>(() => {
    const uid = user()?.uid ?? ""
    const tid = threadId()
    if (!uid || !tid) return null
    return {
      accountVersion: accountScopedStateVersion(),
      uid,
      agentID: `group-chat:${tid}`,
      kgID: null,
      localOnly: true,
    }
  })

  const updateDraft = (next: string) => {
    setDraft(next)
    const scope = draftScope()
    if (!scope) return
    if (next) {
      saveDraft(scope, { prompt: next, updatedAt: Date.now() })
    } else {
      discardDraft(scope)
    }
  }

  // Restore any local-mirror draft for the active thread and reset transient
  // panel/mention/scroll state when switching group chats.
  createEffect(
    () => ({ id: props.threadId, scope: draftScope() }),
    ({ scope }) => {
      const saved = scope ? (readLocalDraft(scope)?.prompt ?? "") : ""
      setDraft(saved)
      setSelectedAgentIds([])
      setPanelOpen(false)
      pinnedToBottom = true
    }
  )

  const groupChat = createMemo(() => queryData(groupChatQuery))
  const messages = createMemo(() => queryData(messagesQuery)?.items ?? [])
  const activeStreams = createMemo(() => groupChatStreamsFor(threadId()))

  const participants = createMemo(() => groupChat()?.participants ?? [])
  const agents = createMemo(() =>
    participants().filter((p) => p.participantType === "agent")
  )
  const humans = createMemo(() =>
    participants().filter((p) => p.participantType === "human")
  )
  const leadAgentId = createMemo(
    () => agents().find((a) => a.role === "lead")?.participantId ?? ""
  )

  // Derive primitive topic string so summary query refetches with identical
  // (threadUserId, id) do not churn WebSocket subscribe/unsubscribe frames.
  const subscribeTopic = createMemo(() => {
    const gc = groupChat()
    return gc ? threadTopic(gc.threadUserId, gc.id) : ""
  })

  // Subscribe to the group chat's thread topic for live streaming & messages.
  createEffect(
    () => {
      const topic = subscribeTopic()
      const client = chatSocket.client()
      if (!topic || !client) return null
      return { topic, client }
    },
    (target) => {
      if (!target) return
      target.client.subscribe(target.topic)
      return () => {
        target.client.unsubscribe(target.topic)
      }
    }
  )

  const handleMessagesScroll = () => {
    if (!scrollerRef) return
    const distanceFromBottom =
      scrollerRef.scrollHeight -
      scrollerRef.scrollTop -
      scrollerRef.clientHeight
    pinnedToBottom = distanceFromBottom <= 80
  }

  // Stick to the bottom as messages or stream deltas arrive only when the
  // reader is already within ~80px of the bottom (never yank a reader who
  // scrolled up into history).
  createEffect(
    () => ({
      count: messages().length,
      streamChars: activeStreams().reduce(
        (acc, s) => acc + s.content.length,
        0
      ),
    }),
    () => {
      if (scrollerRef && pinnedToBottom) {
        scrollerRef.scrollTop = scrollerRef.scrollHeight
      }
    }
  )

  const toggleMentionAgent = (agentId: string) => {
    setSelectedAgentIds((prev) =>
      prev.includes(agentId)
        ? prev.filter((id) => id !== agentId)
        : [...prev, agentId]
    )
  }

  const handleSend = async (event?: Event) => {
    event?.preventDefault()
    const content = draft().trim()
    if (!content || postMessage.isPending) return
    const mentioned = selectedAgentIds().slice()
    const scope = draftScope()
    const clientMessageId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `gc-${Date.now()}`
    pinnedToBottom = true
    setDraft("")
    if (scope) discardDraft(scope)
    setSelectedAgentIds([])
    try {
      await postMessage.mutate({
        content,
        mentionedAgentIds: mentioned.length > 0 ? mentioned : undefined,
        clientMessageId,
      })
    } catch (err) {
      const current = draft()
      const restored = current.trim() ? `${content}\n${current}` : content
      setDraft(restored)
      if (scope) saveDraft(scope, { prompt: restored, updatedAt: Date.now() })
      if (selectedAgentIds().length === 0) setSelectedAgentIds(mentioned)
      toast.error(
        err instanceof Error ? err.message : "Could not send group chat message"
      )
    }
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (isComposingKey(event)) return
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault()
      void handleSend()
    }
  }

  return (
    <div
      class="group-chat-surface"
      data-testid="group-chat-surface"
      data-group-chat-id={props.threadId}
    >
      <header class="group-chat-header">
        <div class="group-chat-header__left">
          <Show when={props.onClose}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Back to chats"
              onClick={props.onClose}
            >
              <ArrowLeft size={16} />
            </Button>
          </Show>
          <div class="group-chat-header__title-wrap">
            <h2 class="group-chat-header__title">
              {groupChat()?.title ?? "Group chat"}
            </h2>
            <Show when={groupChat()}>
              <span class="group-chat-header__subtitle">
                {agents().length} agents · {humans().length}{" "}
                {humans().length === 1 ? "person" : "people"}
              </span>
            </Show>
          </div>
        </div>
        <div class="group-chat-header__actions">
          <Button
            type="button"
            variant={panelOpen() ? "secondary" : "ghost"}
            size="sm"
            aria-expanded={panelOpen() ? "true" : "false"}
            aria-label="Toggle participants panel"
            data-testid="group-chat-participants-toggle"
            onClick={() => setPanelOpen((open) => !open)}
          >
            <Users size={15} />
            <span>Participants ({participants().length})</span>
          </Button>
        </div>
      </header>

      <div class="group-chat-body" style={{ position: "relative" }}>
        <div class="group-chat-main">
          <Show
            when={
              !(
                (groupChatQuery.isError && !groupChat()) ||
                (messagesQuery.isError && !queryData(messagesQuery))
              )
            }
            fallback={
              <div class="group-chat-empty" role="alert">
                <span>
                  {messagesQuery.isError && !queryData(messagesQuery)
                    ? "Could not load this conversation’s messages."
                    : "Could not load this group chat."}
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    void groupChatQuery.refetch()
                    void messagesQuery.refetch()
                  }}
                >
                  Retry
                </Button>
              </div>
            }
          >
            <div
              ref={(el) => {
                scrollerRef = el
              }}
              class="group-chat-messages"
              data-testid="group-chat-messages"
              onScroll={handleMessagesScroll}
            >
              <Show
                when={messages().length > 0 || activeStreams().length > 0}
                fallback={
                  <div class="group-chat-empty">
                    Send a message to start the conversation. Address specific
                    agents by name or select them below.
                  </div>
                }
              >
                <For each={messages()} keyed={(m) => m.id}>
                  {(msg) => {
                    const isSelf = () =>
                      msg().authorType === "human" &&
                      !!user()?.uid &&
                      msg().authorUid === user()?.uid
                    const isAgent = () => msg().authorType === "agent"
                    const humanIdentity = () => ({
                      uid: msg().authorUid || msg().id,
                      label: msg().authorUsername
                        ? `@${msg().authorUsername}`
                        : msg().authorName,
                      resolved: true,
                    })
                    return (
                      <article
                        class={`group-chat-msg ${isSelf() ? "group-chat-msg--self" : ""}`}
                        data-testid="group-chat-message"
                        data-author-type={msg().authorType}
                        data-author-name={msg().authorName}
                      >
                        <div class="group-chat-msg__avatar">
                          <Show
                            when={isAgent()}
                            fallback={
                              <span
                                class="group-chat-human-avatar"
                                style={{
                                  "--sender-hue": String(
                                    senderHue(msg().authorUid || msg().id)
                                  ),
                                }}
                                aria-hidden="true"
                              >
                                {senderInitials(humanIdentity())}
                              </span>
                            }
                          >
                            <AgentAvatar
                              agent={agentForMessage(msg(), participants())}
                              size={28}
                            />
                          </Show>
                        </div>
                        <div class="group-chat-msg__body">
                          <div class="group-chat-msg__header">
                            <span class="group-chat-msg__author">
                              {msg().authorName}
                            </span>
                            <Show when={!isAgent() && msg().authorUsername}>
                              <span class="group-chat-msg__handle">
                                @{msg().authorUsername}
                              </span>
                            </Show>
                            <Show when={isSelf()}>
                              <span class="group-chat-msg__badge">You</span>
                            </Show>
                            <Show
                              when={
                                isAgent() &&
                                msg().authorAgentId === leadAgentId()
                              }
                            >
                              <span class="group-chat-msg__badge">Lead</span>
                            </Show>
                            <Show when={formatMessageTime(msg().createdAt)}>
                              <span class="group-chat-msg__time">
                                {formatMessageTime(msg().createdAt)}
                              </span>
                            </Show>
                          </div>
                          <div class="group-chat-msg__bubble">
                            {msg().content}
                          </div>
                        </div>
                      </article>
                    )
                  }}
                </For>

                <For each={activeStreams()} keyed={(s) => s.streamId}>
                  {(stream) => (
                    <article
                      class="group-chat-msg group-chat-msg--streaming"
                      data-testid="group-chat-streaming-message"
                    >
                      <div class="group-chat-msg__avatar">
                        <AgentAvatar
                          agent={{
                            id: stream().agentId || stream().streamId,
                            kind: "chat",
                            name: stream().agentName,
                            mainThreadId: stream().agentId || stream().streamId,
                            status: "active",
                            pinned: false,
                            kgId: "",
                            threadCount: 0,
                            lastActivityAt: null,
                            connections: [],
                            metadata: {},
                            createdAt: new Date(),
                            updatedAt: new Date(),
                          }}
                          size={28}
                          working
                        />
                      </div>
                      <div class="group-chat-msg__body">
                        <div class="group-chat-msg__header">
                          <span class="group-chat-msg__author">
                            {stream().agentName}
                          </span>
                          <span class="group-chat-msg__badge">Replying…</span>
                        </div>
                        <div class="group-chat-msg__bubble">
                          {stream().content || "Thinking…"}
                        </div>
                      </div>
                    </article>
                  )}
                </For>
              </Show>
            </div>

            <div class="group-chat-composer">
              <Show when={agents().length > 0}>
                <div
                  class="group-chat-composer__chips"
                  aria-label="Address specific agents"
                >
                  <For each={agents()}>
                    {(agent) => {
                      const pressed = () =>
                        selectedAgentIds().includes(agent.participantId)
                      return (
                        <button
                          type="button"
                          class="group-chat-composer__chip"
                          aria-pressed={pressed() ? "true" : "false"}
                          onClick={() =>
                            toggleMentionAgent(agent.participantId)
                          }
                        >
                          @{agent.name}
                        </button>
                      )
                    }}
                  </For>
                </div>
              </Show>
              <form
                class="group-chat-composer__form"
                onSubmit={(e) => void handleSend(e)}
              >
                <textarea
                  class="group-chat-composer__input"
                  rows={1}
                  placeholder="Message the group…"
                  aria-label="Message the group"
                  data-testid="group-chat-composer-input"
                  value={draft()}
                  onInput={(e) => updateDraft(e.currentTarget.value)}
                  onKeyDown={handleKeyDown}
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={!draft().trim() || postMessage.isPending}
                  data-testid="group-chat-send-button"
                >
                  <Send size={15} />
                  <span>Send</span>
                </Button>
              </form>
            </div>
          </Show>
        </div>

        <Show when={panelOpen() && groupChat()}>
          {(gc) => <GroupChatParticipantsPanel groupChat={gc()} />}
        </Show>
      </div>
    </div>
  )
}
