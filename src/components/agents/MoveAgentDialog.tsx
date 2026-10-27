import { ArrowRightLeft, Check } from "lucide-solid"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
  untrack,
} from "solid-js"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import {
  type ChatAgent,
  chatAgentDisplayName,
  type ChatAgentMoveResult,
} from "@/api/chatAgents"
import {
  canMoveAgent,
  isCurrentGraph,
  moveDestinationGroups,
  moveTargetKg,
} from "@/components/agents/agentMoveMerge"
import type { GraphSwitcherGroup } from "@/components/graphSwitcherGraphs"
import { companyGraphParentPath } from "@/components/graphSwitcherGraphs"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useAuth } from "@/hooks/useAuth"
import { useMoveChatAgent } from "@/hooks/useChatAgents"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"
import "./MoveAgentDialog.css"

/** Uses the agent's recorded source, never the currently viewed Space. */
export const MoveAgentDialog: Component<{
  agent: ChatAgent
  /** The agent's current graph ("" = personal main). */
  currentKgID: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onMoved?: (
    result: ChatAgentMoveResult,
    destination: AccessibleKnowledgeGraph
  ) => void
}> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const graphs = useAccessibleKnowledgeGraphs()
  const move = useMoveChatAgent()
  const [targetKg, setTargetKg] = createSignal("")
  const [destinationSearch, setDestinationSearch] = createSignal("")
  const [submitting, setSubmitting] = createSignal(false)
  const [openUserId, setOpenUserId] = createSignal<string>()
  createEffect(
    on(
      () => props.open,
      (open) => {
        setOpenUserId(open ? user()?.uid : undefined)
      }
    )
  )
  const [error, setError] = createSignal("")
  let generation = 0
  let alive = true
  const scope = createMemo(() =>
    JSON.stringify([user()?.uid, props.agent.id, props.currentKgID, props.open])
  )
  createEffect(
    on(scope, () => {
      generation++
      setTargetKg("")
      setDestinationSearch("")
      setSubmitting(false)
      setError("")
    })
  )
  onCleanup(() => {
    alive = false
    generation++
  })

  // Preserve the reviewed destination during a same-account ACL refresh.
  // Confirmation stays disabled while pending; a settled empty/revoked list wins.
  let retainedGraphs:
    | { uid: string; graphs: readonly AccessibleKnowledgeGraph[] }
    | undefined
  const graphList = createMemo(() => {
    const uid = user()?.uid
    if (!uid || retainedGraphs?.uid !== uid) retainedGraphs = undefined
    if (!uid) return []
    if (graphs.isPending) return retainedGraphs?.graphs ?? []
    void graphs.dataUpdatedAt
    // A tracked .data read can suspend the shell during a background refetch.
    const current = untrack(() => graphs.data?.knowledgeGraphs)
    if (current) retainedGraphs = { uid, graphs: current }
    return retainedGraphs?.graphs ?? []
  })
  const source = createMemo(() =>
    graphList().find((graph) => isCurrentGraph(graph, props.currentKgID))
  )
  const eligible = () => canMoveAgent(props.agent, source())
  const groups = createMemo(() =>
    moveDestinationGroups(graphList(), props.currentKgID)
  )
  const destinations = createMemo(() =>
    groups().flatMap((group) => group.items)
  )
  const target = createMemo(() =>
    destinations().find((graph) => moveTargetKg(graph) === targetKg())
  )
  createEffect(() => {
    if (graphs.isPending || graphs.isError) return
    if (targetKg() && (!eligible() || !target())) setTargetKg("")
  })
  const pending = () => submitting() || move.isPending
  const canConfirm = () =>
    !!user()?.uid &&
    user()?.uid === openUserId() &&
    props.open &&
    eligible() &&
    !!target() &&
    !targetFilteredOut() &&
    !graphs.isPending &&
    !graphs.isError &&
    !pending()

  const agentName = () =>
    chatAgentDisplayName(
      props.agent,
      t(msg("Main Agent")),
      t(msg("Untitled agent"))
    )
  const groupLabel = (group: GraphSwitcherGroup): string => {
    switch (group.kind) {
      case "main":
        return t(msg("Personal Space"))
      case "personal":
        return t(msg("Your Spaces"))
      case "shared":
        return t(msg("Shared with me"))
      case "subscribed":
        return t(msg("Subscribed"))
      default:
        return group.label
    }
  }
  const graphLabel = (graph: AccessibleKnowledgeGraph): string =>
    graph.isMain ? t(msg("Personal Space")) : graph.name?.trim() || graph.alias
  const graphSubtitle = (graph: AccessibleKnowledgeGraph): string => {
    if (graph.isMain) return t(msg("Your agents, chats, and memories"))
    const parent = companyGraphParentPath(graph)
    return parent ? t(msg("Inside {{path}}"), { path: parent }) : ""
  }
  const filteredGroups = createMemo(() => {
    const query = destinationSearch().trim().toLocaleLowerCase()
    return groups()
      .map((group) => ({
        ...group,
        items: group.items.filter((graph) =>
          [
            graphLabel(graph),
            graph.alias,
            graphSubtitle(graph),
            groupLabel(group),
          ]
            .join(" ")
            .toLocaleLowerCase()
            .includes(query)
        ),
      }))
      .filter((group) => group.items.length)
  })
  const targetFilteredOut = () =>
    !!target() &&
    !filteredGroups().some((group) =>
      group.items.some((graph) => moveTargetKg(graph) === targetKg())
    )

  const confirm = () => {
    const destination = target()
    if (!destination || !canConfirm()) return
    const requestScope = scope()
    const requestGeneration = generation
    const isCurrent = () =>
      alive && generation === requestGeneration && scope() === requestScope
    setSubmitting(true)
    setError("")
    move.mutate(
      {
        agentId: props.agent.id,
        input: { targetKg: moveTargetKg(destination) },
        // Empty is deliberately personal; never fall back to the active graph.
        kg: props.currentKgID || undefined,
      },
      {
        onSuccess: (result) => {
          if (!isCurrent()) return
          setSubmitting(false)
          props.onMoved?.(result, destination)
          props.onOpenChange(false)
        },
        onError: (failure) => {
          if (!isCurrent()) return
          setSubmitting(false)
          setError(
            failure instanceof Error
              ? failure.message
              : t(msg("Unable to move this agent. Try again."))
          )
        },
      }
    )
  }
  const changeOpen = (open: boolean) => {
    if (!open && pending()) return
    props.onOpenChange(open)
  }

  return (
    <Dialog open={props.open} onOpenChange={changeOpen}>
      <DialogContent
        class="v2-portal-scope move-agent-dialog max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto"
        hideCloseButton={pending()}
      >
        <DialogHeader>
          <DialogTitle>
            <T>
              Move <Var>{agentName()}</Var> to another Space
            </T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Its conversations, saved memories, files, tasks, and connections
              move with it.
            </T>
          </DialogDescription>
        </DialogHeader>

        <Show when={source()}>
          {(graph) => (
            <p class="text-sm">
              <T>
                From <Var>{graphLabel(graph())}</Var>
              </T>
            </p>
          )}
        </Show>
        <div class="space-y-2">
          <p class="text-sm font-medium" id={`move-agent-${props.agent.id}`}>
            <T>Destination</T>
          </p>
          <Show when={destinations().length > 5 || destinationSearch()}>
            <div class="move-agent-destination-search">
              <label>
                <T>Find a Space</T>
                <input
                  type="search"
                  value={destinationSearch()}
                  disabled={pending()}
                  onInput={(event) =>
                    setDestinationSearch(event.currentTarget.value)
                  }
                  placeholder={t(msg("Search Spaces"))}
                  maxLength={128}
                  autocomplete="off"
                />
              </label>
              <Show when={destinationSearch()}>
                <Button
                  class="min-h-11"
                  variant="ghost"
                  disabled={pending()}
                  onClick={() => setDestinationSearch("")}
                >
                  <T>Clear search</T>
                </Button>
              </Show>
            </div>
          </Show>
          <Switch>
            <Match when={graphs.isPending}>
              <p class="text-sm text-muted-foreground" role="status">
                <T>Loading your Spaces…</T>
              </p>
            </Match>
            <Match when={graphs.isError}>
              <div role="alert" class="space-y-2 text-sm">
                <p>
                  <T>
                    Unable to load your Spaces. Retry before moving this agent.
                  </T>
                </p>
                <Button
                  class="min-h-11"
                  variant="outline"
                  onClick={() => graphs.refetch()}
                >
                  <T>Retry</T>
                </Button>
              </div>
            </Match>
            <Match when={!eligible()}>
              <p role="status" class="text-sm text-muted-foreground">
                <T>
                  This agent cannot be moved from this Space. Refresh its
                  location and check your access.
                </T>
              </p>
            </Match>
            <Match when={destinations().length === 0}>
              <p class="text-sm text-muted-foreground">
                <T>
                  There is no other Space you can write to. Create one or ask
                  for Editor access first.
                </T>
              </p>
            </Match>
            <Match when={destinations().length > 0}>
              <div
                role="radiogroup"
                aria-labelledby={`move-agent-${props.agent.id}`}
                class="max-h-56 space-y-2 overflow-y-auto rounded-md border border-border p-1.5"
              >
                <For each={filteredGroups()}>
                  {(group) => (
                    <div>
                      <Show when={group.kind !== "main"}>
                        <p class="px-2 pb-1 pt-1.5 text-xs font-semibold text-muted-foreground">
                          {groupLabel(group)}
                        </p>
                      </Show>
                      <For each={group.items}>
                        {(graph) => {
                          const selected = () =>
                            moveTargetKg(graph) === targetKg()
                          return (
                            <button
                              type="button"
                              role="radio"
                              aria-checked={selected()}
                              disabled={pending()}
                              onClick={() => {
                                setTargetKg(moveTargetKg(graph))
                                setError("")
                              }}
                              class={cn(
                                "flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm transition-colors",
                                "hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
                                selected() && "bg-accent"
                              )}
                            >
                              <span class="min-w-0 flex-1">
                                <span class="block break-words">
                                  {graphLabel(graph)}
                                </span>
                                <Show when={graphSubtitle(graph)}>
                                  <span class="block text-xs text-muted-foreground">
                                    {graphSubtitle(graph)}
                                  </span>
                                </Show>
                              </span>
                              <Show when={selected()}>
                                <Check class="h-4 w-4 shrink-0 text-primary" />
                              </Show>
                            </button>
                          )
                        }}
                      </For>
                    </div>
                  )}
                </For>
                <Show when={!filteredGroups().length}>
                  <p class="p-2 text-sm text-muted-foreground" role="status">
                    <T>No Spaces match this search.</T>
                  </p>
                </Show>
              </div>
            </Match>
          </Switch>
        </div>

        <Show when={target()}>
          {(destination) => (
            <div
              class="space-y-2 rounded-md border border-border p-3 text-sm"
              aria-live="polite"
            >
              <Show when={destinationSearch().trim()}>
                <p class="font-medium">
                  <T>Selected destination:</T> {graphLabel(destination())}
                </p>
              </Show>
              <Show when={targetFilteredOut()}>
                <p role="status">
                  <T>
                    The selected Space is hidden by this search. Clear the
                    search to keep it, or choose another Space.
                  </T>
                </p>
              </Show>
              <p>
                <T>
                  People with access to <Var>{graphLabel(destination())}</Var>{" "}
                  may gain access to this agent's conversations and files.
                  Access from the old Space does not carry over.
                </T>
              </p>
              <Show when={destination().isMain}>
                <p>
                  <T>
                    Moving to Personal Space can expand an existing MCP key's
                    access to your other Spaces. Review who holds connected keys
                    before moving.
                  </T>
                </p>
              </Show>
              <Show when={destination().companyID}>
                <p>
                  <T>
                    Connected endpoints become managed by the destination
                    organization. Personal endpoint approval settings reset.
                  </T>
                </p>
              </Show>
              <details>
                <summary class="flex min-h-11 cursor-pointer items-center font-medium">
                  <T>Access and connected keys</T>
                </summary>
                <p>
                  <T>
                    Agent access grants are removed. Existing thread shares may
                    be removed. Endpoint and MCP keys are retargeted; existing
                    key holders may retain access. Leaving an organization may
                    require its administrator.
                  </T>
                </p>
                <p class="mt-2">
                  <T>
                    Moving back requires permission and does not restore removed
                    grants or shares.
                  </T>
                </p>
              </details>
            </div>
          )}
        </Show>
        <Show when={error()}>
          <p role="alert" class="text-sm text-destructive">
            {error()}
          </p>
        </Show>
        <DialogFooter class="gap-2">
          <Button
            class="min-h-11"
            variant="outline"
            disabled={pending()}
            onClick={() => changeOpen(false)}
          >
            <T>Cancel</T>
          </Button>
          <Button class="min-h-11" disabled={!canConfirm()} onClick={confirm}>
            <ArrowRightLeft class="h-4 w-4" />
            <Show when={pending()} fallback={<T>Move agent</T>}>
              <T>Moving…</T>
            </Show>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default MoveAgentDialog
