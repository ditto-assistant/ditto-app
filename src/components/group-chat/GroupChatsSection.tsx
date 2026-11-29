import { createMemo, createSignal, For, Show } from "solid-js"
import { Plus, Users } from "lucide-solid"
import type { GroupChatSummary } from "@/api/groupChats"
import { showChat } from "@/components/files/cardSurfaceState"
import { clearLocalSelection } from "@/desktop/local-chat-state"
import { useGroupChats, useGroupChatsEnabled } from "@/hooks/useGroupChats"
import { mainSurface, setMainSurface } from "@/hooks/useHomeScreen"
import { clearPendingAgentThread } from "@/hooks/usePendingAgentThread"
import { useThreads } from "@/hooks/useThreads"
import { activeGroupChatId, selectGroupChat } from "@/lib/groupChatState"
import { queryData } from "@/lib/queryData"
import CreateGroupChatDialog from "./CreateGroupChatDialog"
import "./GroupChatSurface.css"

function groupChatSubtitle(gc: GroupChatSummary): string {
  const last = gc.lastMessage
  if (last?.content) {
    const prefix = last.authorName ? `${last.authorName}: ` : ""
    return `${prefix}${last.content}`
  }
  const agentNames = gc.participants
    .filter((p) => p.participantType === "agent")
    .map((p) => p.name)
  return agentNames.join(", ") || `${gc.participants.length} participants`
}

function GroupChatsSectionContent(props: {
  mobile?: boolean
  onNavigate?: () => void
}) {
  const groupChatsQuery = useGroupChats()
  const threads = useThreads()
  const [createOpen, setCreateOpen] = createSignal(false)

  const items = createMemo(() => queryData(groupChatsQuery)?.items ?? [])

  const openGroup = (threadId: string) => {
    clearLocalSelection()
    clearPendingAgentThread()
    threads.setActiveThreadId(null)
    showChat()
    selectGroupChat(threadId)
    setMainSurface("chat")
    props.onNavigate?.()
  }

  return (
    <section
      class="group-chats-section"
      aria-label="Group chats"
      data-testid="group-chats-section"
    >
      <div class="group-chats-section__head">
        <h3 class="bot-heading" style={{ margin: 0, padding: 0 }}>
          <span>Group chats</span>
        </h3>
        <button
          type="button"
          class="group-chats-section__add"
          aria-label="New group chat"
          title="New group chat"
          data-testid="new-group-chat-button"
          onClick={() => setCreateOpen(true)}
        >
          <Plus size={15} />
        </button>
      </div>

      <Show when={groupChatsQuery.isError}>
        <div
          class="group-chat-row__meta"
          style={{ padding: "4px 8px", "justify-content": "space-between" }}
        >
          <span>Could not load group chats.</span>
          <button
            type="button"
            class="group-chats-section__add"
            style={{ width: "auto", padding: "0 6px", "font-size": "12px" }}
            onClick={() => void groupChatsQuery.refetch()}
          >
            Retry
          </button>
        </div>
      </Show>

      <Show when={items().length > 0}>
        <ul class="bot-list" aria-label="Group chats">
          <For each={items()} keyed={(gc) => gc.id}>
            {(gc) => {
              const isActive = () =>
                !props.mobile &&
                mainSurface() === "chat" &&
                activeGroupChatId() === gc().id
              return (
                <li class="bot-row">
                  <button
                    type="button"
                    class="bot-row__open"
                    data-testid="group-chat-sidebar-item"
                    data-group-chat-id={gc().id}
                    aria-current={isActive() ? "page" : undefined}
                    onClick={() => openGroup(gc().id)}
                  >
                    <span class="group-chat-row__avatar" aria-hidden="true">
                      <Users size={15} />
                    </span>
                    <span class="bot-row__copy">
                      <span class="bot-row__name">{gc().title}</span>
                      <span class="group-chat-row__meta">
                        {groupChatSubtitle(gc())}
                      </span>
                    </span>
                  </button>
                </li>
              )
            }}
          </For>
        </ul>
      </Show>

      <Show when={createOpen()}>
        <CreateGroupChatDialog
          open={createOpen()}
          onOpenChange={setCreateOpen}
          onCreated={(threadId) => {
            setCreateOpen(false)
            openGroup(threadId)
          }}
        />
      </Show>
    </section>
  )
}

export default function GroupChatsSection(props: {
  mobile?: boolean
  onNavigate?: () => void
}) {
  const enabled = useGroupChatsEnabled()
  return (
    <Show when={enabled()}>
      <GroupChatsSectionContent
        mobile={props.mobile}
        onNavigate={props.onNavigate}
      />
    </Show>
  )
}
