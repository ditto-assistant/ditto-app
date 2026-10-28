import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  on,
  onCleanup,
  Show,
  untrack,
} from "solid-js"
import { Key } from "@solid-primitives/keyed"
import { knowledgeGraphLabel } from "@/api/accessibleKnowledgeGraphs"
import { chatAgentDisplayName } from "@/api/chatAgents"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { V2Icon } from "@/components/v2/V2Brand"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useChatAgentDirectory } from "@/hooks/useChatAgentDirectory"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { resolveMainAgentIdentity } from "@/lib/mainAgentIdentity"
import { deferSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { withoutDittoCode } from "./dittoCodeFilter"
import { agentBelongsToSpace, agentSpaceKg } from "./v2AgentLocations"
import "./V2AgentThreadCreateMenu.css"

export interface V2AgentThreadCreateMenuProps {
  onNavigate?: () => void
}

/** One explicit action for every agent, including agents without any threads. */
export default function V2AgentThreadCreateMenu(
  props: V2AgentThreadCreateMenuProps
) {
  const t = useT()
  const { user } = useAuth()
  const [open, setOpen] = createSignal(false)
  const scope = createMemo(() =>
    JSON.stringify([user()?.uid ?? "", activeGraphAlias()])
  )
  let trigger: HTMLButtonElement | undefined
  createEffect(on(scope, () => setOpen(false), { defer: true }))

  return (
    <Dialog open={open()} onOpenChange={setOpen}>
      <DialogTrigger
        ref={(element: HTMLButtonElement) => {
          trigger = element
        }}
        class="v2-agent-thread-create-trigger"
        title={t(msg("Start a new thread with an agent"))}
      >
        <T>New thread</T>
      </DialogTrigger>
      <Show when={open()}>
        <AgentPicker
          onClose={() => setOpen(false)}
          onNavigate={props.onNavigate}
          restoreFocus={() => trigger?.isConnected && trigger.focus()}
        />
      </Show>
    </Dialog>
  )
}

function AgentPicker(props: {
  onClose: () => void
  onNavigate?: () => void
  restoreFocus: () => void
}) {
  const t = useT()
  const { user } = useAuth()
  const kg = useActiveGraphKgID()
  const spaces = useAccessibleKnowledgeGraphs()
  const threads = useThreads()
  const surfaces = useSurfaceCoordinator()
  const [search, setSearch] = createSignal("")
  const inputId = createUniqueId()
  const initialScope = untrack(() =>
    JSON.stringify([user()?.uid ?? "", activeGraphAlias()])
  )
  let input: HTMLInputElement | undefined
  let disposed = false
  let navigated = false
  onCleanup(() => {
    disposed = true
  })
  const sameScope = () =>
    !!user()?.uid &&
    initialScope === JSON.stringify([user()?.uid ?? "", activeGraphAlias()])
  const currentSpace = createMemo(() => {
    if (!sameScope() || kg() === undefined || spaces.isPending) return undefined
    void spaces.dataUpdatedAt
    // A background refresh must not register the dialog with shell Suspense.
    return untrack(() => spaces.data?.knowledgeGraphs ?? []).find(
      (graph) => graph.canRead && agentSpaceKg(graph) === kg()
    )
  })
  const directory = useChatAgentDirectory(() => !!currentSpace(), search)
  const agentOptions = createMemo(() => {
    const graph = currentSpace()
    if (!graph) return []
    // Match the Chats hierarchy: connector identities are remote conversations,
    // and Ditto Code's endpoint belongs in Code, not this agent-thread picker.
    const scopedAgents = withoutDittoCode(
      threads.sessions(),
      directory.agents()
    ).agents.filter(
      (agent) =>
        agentBelongsToSpace(agent, graph) &&
        ["chat", "main", "mcp", "agent_account", "inference_endpoint"].includes(
          agent.kind
        )
    )
    const cachedAgents = threads
      .sidebarAgents()
      .filter((agent) => agentBelongsToSpace(agent, graph))
    const main = resolveMainAgentIdentity(
      kg(),
      [...scopedAgents, ...cachedAgents],
      threads.sessions()
    )
    const options = [
      { id: main.agentId, name: main.name },
      ...scopedAgents
        .filter((agent) => agent.id !== main.agentId)
        .map((agent) => ({
          id: agent.id,
          name: chatAgentDisplayName(
            agent,
            main.name,
            t(msg("Untitled agent"))
          ),
        })),
    ]
    const query = search().trim().toLocaleLowerCase()
    return options.filter((agent) =>
      agent.name.toLocaleLowerCase().includes(query)
    )
  })
  const choose = (id: string) => {
    const graph = currentSpace()
    const agent = agentOptions().find((candidate) => candidate.id === id)
    if (disposed || !sameScope() || !graph?.canWrite || !agent) return
    if (deferSurfaceLeave(() => choose(id))) return
    surfaces.openNewChat({ agentId: agent.id, agentName: agent.name })
    navigated = true
    props.onClose()
    props.onNavigate?.()
  }

  return (
    <DialogContent
      class="v2-agent-thread-create-dialog v2-portal-scope"
      data-testid="agent-thread-create-dialog"
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        input?.focus()
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault()
        if (!navigated && sameScope()) props.restoreFocus()
      }}
    >
      <DialogHeader>
        <DialogTitle>
          <T>New thread</T>
        </DialogTitle>
        <DialogDescription>
          <Show
            when={currentSpace()}
            fallback={<T>Choose an agent in the current Space.</T>}
          >
            {(graph) =>
              t(msg("Choose an agent in {{space}}."), {
                space: graph().isMain
                  ? t(msg("Personal Space"))
                  : knowledgeGraphLabel(graph()),
              })
            }
          </Show>
        </DialogDescription>
      </DialogHeader>
      <div class="v2-agent-thread-create-search">
        <label class="sr-only" for={inputId}>
          <T>Search agents</T>
        </label>
        <V2Icon name="search" aria-hidden="true" />
        <input
          ref={(element) => {
            input = element
          }}
          id={inputId}
          type="search"
          value={search()}
          onInput={(event) => setSearch(event.currentTarget.value)}
          placeholder={t(msg("Search agents"))}
          maxLength={128}
          autocomplete="off"
        />
      </div>
      <Show when={currentSpace() && !currentSpace()?.canWrite}>
        <p class="v2-agent-thread-create-status" role="status">
          <T>This Space is read only. New threads require edit access.</T>
        </p>
      </Show>
      <div
        class="v2-agent-thread-create-results"
        role="region"
        aria-label={t(msg("Agents in this Space"))}
        aria-busy={directory.isFetching() || spaces.isPending}
      >
        <Key each={agentOptions()} by="id">
          {(agent) => (
            <button
              type="button"
              class="v2-agent-thread-create-option"
              disabled={!currentSpace()?.canWrite}
              aria-label={t(msg("Start a new thread with {{name}}"), {
                name: agent().name,
              })}
              onClick={() => choose(agent().id)}
            >
              <span>{agent().name}</span>
              <V2Icon name="forward" aria-hidden="true" />
            </button>
          )}
        </Key>
        <Show when={spaces.isPending || directory.isFetching()}>
          <p class="v2-agent-thread-create-status" role="status">
            <T>Loading agents…</T>
          </p>
        </Show>
        <Show when={spaces.isError || directory.isError()}>
          <p class="v2-agent-thread-create-status" role="status">
            <T>Could not load every agent. Try again.</T>
          </p>
          <button
            type="button"
            class="v2-agent-thread-create-retry"
            onClick={() => {
              if (spaces.isError) void spaces.refetch()
              else void directory.refetch()
            }}
          >
            <T>Try again</T>
          </button>
        </Show>
        <Show when={!spaces.isPending && !spaces.isError && !currentSpace()}>
          <p class="v2-agent-thread-create-status" role="status">
            <T>This Space is unavailable.</T>
          </p>
        </Show>
        <Show
          when={
            currentSpace() &&
            !directory.isPending() &&
            !directory.isFetching() &&
            !directory.isError() &&
            !directory.hasNextPage() &&
            !agentOptions().length
          }
        >
          <p class="v2-agent-thread-create-status" role="status">
            <T>No matching agents. Try another name.</T>
          </p>
        </Show>
        <Show when={currentSpace() && directory.hasNextPage()}>
          <button
            type="button"
            class="v2-agent-thread-create-retry"
            disabled={directory.isFetching()}
            onClick={() => void directory.fetchNextPage()}
          >
            <T>Load more agents</T>
          </button>
        </Show>
      </div>
    </DialogContent>
  )
}
