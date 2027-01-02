import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import {
  createDialogFailure,
  DialogFailure,
} from "@/components/ui/DialogFailure"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { dittoCodeAgentIds } from "@/components/shell/dittoCodeFilter"
import { useChatAgents } from "@/hooks/useChatAgents"
import { useCreateGroupChat } from "@/hooks/useGroupChats"
import { useThreads } from "@/hooks/useThreads"
import { isMentionableDittoAgent } from "@/lib/chat/mentionSearch"
import { queryData } from "@/lib/queryData"
import { msg, useT } from "@/i18n"

export default function CreateGroupChatDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (threadId: string) => void
}) {
  const t = useT()
  const failure = createDialogFailure(() => props.open)
  const threads = useThreads()
  const agentsQuery = useChatAgents({
    enabled: () => props.open,
    dittoAgentsOnly: true,
  })
  const createGroup = useCreateGroupChat()

  const [title, setTitle] = createSignal("")
  const [selectedIds, setSelectedIds] = createSignal<string[]>([])
  const [humansInput, setHumansInput] = createSignal("")
  const [openingMessage, setOpeningMessage] = createSignal("")
  const [clientRequestId, setClientRequestId] = createSignal("")

  const nextClientRequestId = () =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `gc-create-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`

  // Generate one idempotency key per dialog open so double-submits deduplicate
  // cleanly on the backend instead of creating duplicate group chats.
  createEffect(
    () => props.open,
    (open) => {
      if (open) {
        setClientRequestId(nextClientRequestId())
      }
    }
  )

  const availableAgents = createMemo(() => {
    const raw = queryData(agentsQuery)?.agents ?? []
    const codeAgentIds = dittoCodeAgentIds(threads.sessions())
    return raw.filter(
      (a) => a.kind === "chat" && isMentionableDittoAgent(a, codeAgentIds)
    )
  })

  const validSelectedIds = createMemo(() => {
    const availIds = new Set(availableAgents().map((a) => a.id))
    return selectedIds().filter((id) => availIds.has(id))
  })

  const toggleAgent = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    )
  }

  const handleSubmit = async (event: Event) => {
    event.preventDefault()
    if (createGroup.isPending) return
    const available = availableAgents()
    const chosenIds = validSelectedIds()
    // The button is disabled below two, and the label says how many to pick.
    if (chosenIds.length < 2) return
    const humans = humansInput()
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((ref) => ({ ref }))
    const agents = chosenIds.map((id) => {
      const found = available.find((a) => a.id === id)
      return { agent: id, spaceKgId: found?.kgId || undefined }
    })
    const failed = failure.begin()
    try {
      const requestId = clientRequestId() || nextClientRequestId()
      setClientRequestId(requestId)
      const res = await createGroup.mutate({
        title: title().trim() || undefined,
        agents,
        humans: humans.length > 0 ? humans : undefined,
        openingMessage: openingMessage().trim() || undefined,
        clientRequestId: requestId,
      })
      if (!props.open) return
      setTitle("")
      setSelectedIds([])
      setHumansInput("")
      setOpeningMessage("")
      setClientRequestId(nextClientRequestId())
      props.onCreated(res.groupChat.id)
    } catch (err) {
      failed(err, { operation: t(msg("Couldn't create the group chat")) })
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New group chat</DialogTitle>
          <DialogDescription>
            Choose two or more Ditto agents and optionally invite people by
            @handle or email.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => void handleSubmit(e)}
          style={{
            display: "flex",
            "flex-direction": "column",
            gap: "12px",
          }}
        >
          <label
            style={{ display: "flex", "flex-direction": "column", gap: "4px" }}
          >
            <span style={{ "font-size": "12px", "font-weight": 500 }}>
              Title (optional)
            </span>
            <input
              type="text"
              class="group-chat-panel__input"
              placeholder="e.g. Research & Writing"
              value={title()}
              onInput={(e) => setTitle(e.currentTarget.value)}
            />
          </label>

          <div
            style={{ display: "flex", "flex-direction": "column", gap: "6px" }}
          >
            <span style={{ "font-size": "12px", "font-weight": 500 }}>
              Agents (pick at least 2)
            </span>
            <Show
              when={availableAgents().length >= 2}
              fallback={
                <p
                  style={{
                    margin: 0,
                    "font-size": "12px",
                    color: "var(--app-ink-muted)",
                  }}
                >
                  {agentsQuery.isError ? (
                    <>
                      Could not load your agents.{" "}
                      <button
                        type="button"
                        onClick={() => void agentsQuery.refetch()}
                      >
                        Retry
                      </button>
                    </>
                  ) : (
                    <>
                      Create at least two Ditto agents first, or ask Main Ditto
                      to set them up.
                    </>
                  )}
                </p>
              }
            >
              <div
                style={{
                  display: "flex",
                  "flex-wrap": "wrap",
                  gap: "6px",
                }}
              >
                <For each={availableAgents()}>
                  {(agent) => {
                    const checked = () => selectedIds().includes(agent.id)
                    return (
                      <button
                        type="button"
                        class="group-chat-composer__chip"
                        aria-pressed={checked() ? "true" : "false"}
                        onClick={() => toggleAgent(agent.id)}
                      >
                        {agent.name}
                      </button>
                    )
                  }}
                </For>
              </div>
            </Show>
          </div>

          <label
            style={{ display: "flex", "flex-direction": "column", gap: "4px" }}
          >
            <span style={{ "font-size": "12px", "font-weight": 500 }}>
              Invite people (optional, comma-separated @handles or emails)
            </span>
            <input
              type="text"
              class="group-chat-panel__input"
              placeholder="@omar, teammate@example.com"
              value={humansInput()}
              onInput={(e) => setHumansInput(e.currentTarget.value)}
            />
          </label>

          <label
            style={{ display: "flex", "flex-direction": "column", gap: "4px" }}
          >
            <span style={{ "font-size": "12px", "font-weight": 500 }}>
              Opening message (optional)
            </span>
            <textarea
              class="group-chat-panel__input"
              rows={2}
              placeholder="Kick off the group with a task or question…"
              value={openingMessage()}
              onInput={(e) => setOpeningMessage(e.currentTarget.value)}
            />
          </label>

          <DialogFailure failure={failure.current()} />

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => props.onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={validSelectedIds().length < 2 || createGroup.isPending}
            >
              Create group chat
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
