import { removesListItem } from "@/lib/doubleClick"
import { createMemo, createSignal, For, Show } from "solid-js"
import { Bot, Trash2, UserPlus } from "lucide-solid"
import type { ChatAgent } from "@/api/chatAgents"
import type { GroupChatParticipant, GroupChatSummary } from "@/api/groupChats"
import AgentAvatar from "@/components/shell/AgentAvatar"
import { senderHue, senderInitials } from "@/components/chat-message/SenderTag"
import { Button } from "@/components/ui/button"
import { dittoCodeAgentIds } from "@/components/shell/dittoCodeFilter"
import { useChatAgents } from "@/hooks/useChatAgents"
import {
  useAddGroupChatParticipant,
  useRemoveGroupChatParticipant,
} from "@/hooks/useGroupChats"
import { useThreads } from "@/hooks/useThreads"
import { isMentionableDittoAgent } from "@/lib/chat/mentionSearch"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"

function syntheticChatAgentForParticipant(p: GroupChatParticipant): ChatAgent {
  const created = p.createdAt ? new Date(p.createdAt) : new Date()
  return {
    id: p.participantId,
    kind: "chat",
    name: p.name,
    mainThreadId: p.participantId,
    status: "active",
    pinned: false,
    kgId: p.agentKgId || "",
    threadCount: 0,
    lastActivityAt: null,
    connections: [],
    metadata: p.avatar ? { avatar: p.avatar } : {},
    createdAt: created,
    updatedAt: created,
  }
}

/**
 * One toast for the invites of a submission that failed, not one per person.
 * The reason is shown when every failure gave the same one, as it always was
 * for a single failed invite.
 */
function inviteFailureMessage(
  failed: { identifier: string; err: unknown }[]
): string {
  const reasons = new Set(
    failed.map((failure) =>
      failure.err instanceof Error ? failure.err.message : ""
    )
  )
  const [reason] = reasons
  const names = failed.map((failure) => failure.identifier).join(", ")
  if (reasons.size === 1 && reason) return `${names}: ${reason}`
  return `Could not add ${names}`
}

export default function GroupChatParticipantsPanel(props: {
  groupChat: GroupChatSummary
}) {
  const threadId = () => props.groupChat.id
  const addParticipant = useAddGroupChatParticipant(threadId)
  const removeParticipant = useRemoveGroupChatParticipant(threadId)
  const threads = useThreads()
  const agentsQuery = useChatAgents({
    enabled: () => props.groupChat.canManageParticipants,
    dittoAgentsOnly: true,
  })

  const [humanInput, setHumanInput] = createSignal("")
  const [selectedAgentId, setSelectedAgentId] = createSignal("")
  const [invitingHumans, setInvitingHumans] = createSignal(false)

  const agentParticipants = createMemo(() =>
    props.groupChat.participants.filter((p) => p.participantType === "agent")
  )
  const humanParticipants = createMemo(() =>
    props.groupChat.participants.filter((p) => p.participantType === "human")
  )

  const addableAgents = createMemo(() => {
    const existingIds = new Set(agentParticipants().map((p) => p.participantId))
    const raw = queryData(agentsQuery)?.agents ?? []
    const codeAgentIds = dittoCodeAgentIds(threads.sessions())
    return raw.filter(
      (agent) =>
        agent.kind === "chat" &&
        isMentionableDittoAgent(agent, codeAgentIds) &&
        !existingIds.has(agent.id)
    )
  })

  const handleAddHuman = async (event: Event) => {
    event.preventDefault()
    if (invitingHumans()) return
    const seen = new Set<string>()
    const identifiers: string[] = []
    for (const raw of humanInput().split(/[\s,]+/)) {
      const trimmed = raw.trim()
      if (!trimmed) continue
      const key = trimmed.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      identifiers.push(trimmed)
    }
    if (identifiers.length === 0) return
    setInvitingHumans(true)
    try {
      let addedCount = 0
      const failed: { identifier: string; err: unknown }[] = []
      const results = await Promise.all(
        identifiers.map(async (identifier) => {
          try {
            await addParticipant.mutate({
              participantType: "human",
              human: identifier,
            })
            return { identifier, ok: true as const }
          } catch (err) {
            return { identifier, ok: false as const, err }
          }
        })
      )
      for (const result of results) {
        if (result.ok) {
          addedCount++
        } else {
          failed.push({ identifier: result.identifier, err: result.err })
        }
      }
      if (failed.length > 0) toast.error(inviteFailureMessage(failed))
      if (addedCount > 0) {
        toast.success(
          addedCount === 1
            ? "Participant added"
            : `${addedCount} participants added`
        )
      }
      setHumanInput(failed.map((failure) => failure.identifier).join(", "))
    } finally {
      setInvitingHumans(false)
    }
  }

  const handleAddAgent = async (event: Event) => {
    event.preventDefault()
    const agentId = selectedAgentId().trim()
    if (!agentId) return
    const chosen = addableAgents().find((a) => a.id === agentId)
    try {
      await addParticipant.mutate({
        participantType: "agent",
        agent: agentId,
        spaceKgId: chosen?.kgId || undefined,
      })
      setSelectedAgentId("")
      toast.success("Agent added")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add agent")
    }
  }

  const handleRemove = async (p: GroupChatParticipant) => {
    try {
      await removeParticipant.mutate({
        participantType: p.participantType,
        participantId: p.participantId,
      })
      toast.success("Participant removed")
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not remove participant"
      )
    }
  }

  return (
    <aside
      class="group-chat-panel"
      aria-label="Group chat participants"
      data-testid="group-chat-participants-panel"
    >
      <section class="group-chat-panel__section">
        <h3 class="group-chat-panel__heading">
          Agents ({agentParticipants().length})
        </h3>
        <ul class="group-chat-panel__list">
          <For each={agentParticipants()}>
            {(agent) => (
              <li class="group-chat-panel__item">
                <div class="group-chat-panel__identity">
                  <AgentAvatar
                    agent={syntheticChatAgentForParticipant(agent)}
                    size={24}
                  />
                  <div style={{ "min-width": 0 }}>
                    <div class="group-chat-panel__name">{agent.name}</div>
                    <Show when={agent.role === "lead"}>
                      <div class="group-chat-panel__sub">Lead responder</div>
                    </Show>
                  </div>
                </div>
                <Show
                  when={
                    props.groupChat.canManageParticipants &&
                    agentParticipants().length > 2
                  }
                >
                  <Button
                    ref={removesListItem}
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${agent.name}`}
                    disabled={removeParticipant.isPending}
                    onClick={() => void handleRemove(agent)}
                  >
                    <Trash2 size={14} />
                  </Button>
                </Show>
              </li>
            )}
          </For>
        </ul>

        <Show
          when={
            props.groupChat.canManageParticipants && addableAgents().length > 0
          }
        >
          <form class="group-chat-panel__form" onSubmit={handleAddAgent}>
            <select
              class="group-chat-panel__select"
              aria-label="Select agent to add"
              value={selectedAgentId()}
              onChange={(e) => setSelectedAgentId(e.currentTarget.value)}
            >
              <option value="">Add an agent…</option>
              <For each={addableAgents()}>
                {(agent) => <option value={agent.id}>{agent.name}</option>}
              </For>
            </select>
            <Button
              type="submit"
              size="sm"
              variant="secondary"
              disabled={!selectedAgentId() || addParticipant.isPending}
            >
              <Bot size={14} />
              <span>Add agent</span>
            </Button>
          </form>
        </Show>
      </section>

      <section class="group-chat-panel__section">
        <h3 class="group-chat-panel__heading">
          People ({humanParticipants().length})
        </h3>
        <ul class="group-chat-panel__list">
          <For each={humanParticipants()}>
            {(person) => {
              const identity = () => ({
                uid: person.participantId,
                label: person.username
                  ? `@${person.username}`
                  : person.name || person.email || person.participantId,
                resolved: true,
              })
              return (
                <li class="group-chat-panel__item">
                  <div class="group-chat-panel__identity">
                    <span
                      class="group-chat-human-avatar"
                      style={{
                        "--sender-hue": String(senderHue(person.participantId)),
                      }}
                      aria-hidden="true"
                    >
                      {senderInitials(identity())}
                    </span>
                    <div style={{ "min-width": 0 }}>
                      <div class="group-chat-panel__name">
                        {person.name || identity().label}
                      </div>
                      <div class="group-chat-panel__sub">
                        {person.role === "creator"
                          ? "Creator"
                          : person.username
                            ? `@${person.username}`
                            : person.email}
                      </div>
                    </div>
                  </div>
                  <Show
                    when={
                      props.groupChat.canManageParticipants &&
                      person.role !== "creator"
                    }
                  >
                    <Button
                      ref={removesListItem}
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${person.name || identity().label}`}
                      disabled={removeParticipant.isPending}
                      onClick={() => void handleRemove(person)}
                    >
                      <Trash2 size={14} />
                    </Button>
                  </Show>
                </li>
              )
            }}
          </For>
        </ul>

        <Show when={props.groupChat.canManageParticipants}>
          <form class="group-chat-panel__form" onSubmit={handleAddHuman}>
            <input
              type="text"
              class="group-chat-panel__input"
              placeholder="Invite by @handle or email"
              aria-label="Invite person by @handle or email"
              value={humanInput()}
              onInput={(e) => setHumanInput(e.currentTarget.value)}
            />
            <Button
              type="submit"
              size="sm"
              variant="secondary"
              disabled={!humanInput().trim() || invitingHumans()}
            >
              <UserPlus size={14} />
              <span>Invite person</span>
            </Button>
          </form>
        </Show>
      </section>

      <div class="group-chat-panel__policy">
        Turn policy:{" "}
        {props.groupChat.turnPolicy.mode === "all_on_human"
          ? "all agents reply"
          : props.groupChat.turnPolicy.mode === "lead_only"
            ? "lead agent only"
            : "lead agent or addressed agents reply"}
        . Max {props.groupChat.turnPolicy.maxAgentHops} agent hops · max{" "}
        {props.groupChat.turnPolicy.maxRepliesPerTurn} replies per turn.
      </div>
    </aside>
  )
}
