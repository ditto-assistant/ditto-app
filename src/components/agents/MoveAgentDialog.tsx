import { ArrowRightLeft, Check } from "lucide-solid"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
  untrack,
} from "solid-js"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { type ChatAgent, chatAgentDisplayName } from "@/api/chatAgents"
import {
  canMoveChatAgent,
  moveDestinationGroups,
  moveTargetKg,
  normalizeKg,
} from "@/components/agents/agentMoveMerge"
import {
  closeMoveAgentModal,
  moveAgentTarget,
} from "@/components/agents/moveAgentModalState"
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
import { setActiveGraphAlias } from "@/hooks/activeGraphParam"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useMoveChatAgent } from "@/hooks/useChatAgents"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT, Var } from "@/i18n"
import { latestQueryData } from "@/lib/queryData"
import { scheduleRestoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
import { cn } from "@/lib/utils"
import { isComposingKey } from "@/lib/isComposingKey"

/**
 * "Move to another Space…": re-homes an agent (and everything attached to it)
 * into another graph the caller can write to. The destination list mirrors the
 * graph switcher's grouping; the agent's current graph is excluded.
 */
export const MoveAgentDialog: Component<{
  agent: ChatAgent
  displayName?: string
  /** The agent's current graph ("" = personal main). */
  currentKgID: string
  open: boolean
  drawerPriority?: boolean
  onOpenChange: (open: boolean) => void
  onMoved?: (destination: AccessibleKnowledgeGraph) => void
}> = (props) => {
  const t = useT()
  const graphs = useAccessibleKnowledgeGraphs()
  const move = useMoveChatAgent()
  const [targetKg, setTargetKg] = createSignal("")

  // A successful move can refresh the Space before the mutation settles.
  // Reset the selection without invalidating this dialog's completion.
  createEffect(
    () => props.currentKgID,
    () => {
      setTargetKg("")
    }
  )
  let generation = 0
  createEffect(
    () => `${props.open}:${props.agent.id}`,
    () => {
      setTargetKg("")
      // A completed move must not navigate or close a later dialog.
      return () => {
        generation++
      }
    }
  )

  const movable = () => canMoveChatAgent(props.agent)

  const agentName = () =>
    props.displayName ||
    chatAgentDisplayName(
      props.agent,
      t(msg("Main Agent")),
      t(msg("Untitled agent"))
    )

  const groups = createMemo<GraphSwitcherGroup[]>(() => {
    const data = latestQueryData(graphs)
    return data
      ? moveDestinationGroups(data.knowledgeGraphs ?? [], props.currentKgID)
      : []
  })
  const destinations = createMemo(() => groups().flatMap((g) => g.items))
  const target = createMemo(() =>
    destinations().find((g) => moveTargetKg(g) === targetKg())
  )

  // The group headings are visual. All destinations share one radio group.
  const navigateDestinations = (
    event: KeyboardEvent & { currentTarget: HTMLDivElement }
  ) => {
    if (isComposingKey(event) || event.altKey || event.ctrlKey || event.metaKey)
      return
    const forward = event.key === "ArrowDown" || event.key === "ArrowRight"
    if (!forward && event.key !== "ArrowUp" && event.key !== "ArrowLeft") return
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')
    )
    const index = buttons.findIndex((button) => button === event.target)
    if (index < 0) return
    event.preventDefault()
    const next =
      buttons[(index + (forward ? 1 : -1) + buttons.length) % buttons.length]
    next?.focus()
    next?.click()
  }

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
  const graphLabel = (g: AccessibleKnowledgeGraph): string =>
    g.isMain ? t(msg("Personal Space")) : g.name?.trim() || g.alias
  const graphSubtitle = (g: AccessibleKnowledgeGraph): string => {
    if (g.isMain) return t(msg("Your own agents, chats, and memories"))
    const parent = companyGraphParentPath(g)
    return parent ? t(msg("Inside {{path}}"), { path: parent }) : ""
  }

  const confirm = () => {
    const destination = target()
    if (!destination || !movable() || move.isPending) return
    const submitted = generation
    move
      .mutate({
        agentId: props.agent.id,
        input: { targetKg: moveTargetKg(destination) },
        kg: normalizeKg(props.currentKgID) || undefined,
        destinationLabel: graphLabel(destination),
        onOpenDestination: () => setActiveGraphAlias(destination.alias),
      })
      .then(() => {
        if (submitted !== generation) return
        try {
          props.onMoved?.(destination)
        } catch (error) {
          console.error("onMoved handler failed", error)
        } finally {
          props.onOpenChange(false)
        }
      })
      .catch(() => {})
  }

  return (
    <Dialog
      drawerPriority={props.drawerPriority}
      open={props.open}
      onOpenChange={props.onOpenChange}
    >
      <DialogContent class="max-w-md" data-testid="move-agent-dialog">
        <DialogHeader>
          <DialogTitle>
            <T>
              Move <Var>{agentName()}</Var> to another Space
            </T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Its threads, memories, sessions and connections move with it.
              Endpoint and MCP keys keep working and become managed from the
              destination Space; the agent loses access to this Space.
            </T>
          </DialogDescription>
        </DialogHeader>

        <div class="space-y-2">
          <p class="text-sm font-medium" id={`move-agent-${props.agent.id}`}>
            <T>Destination</T>
          </p>
          <Switch>
            <Match when={graphs.isPending}>
              <p class="text-xs text-muted-foreground">
                <T>Loading your Spaces…</T>
              </p>
            </Match>
            <Match when={graphs.isError && !graphs.isRefetchError}>
              <p role="alert" class="text-sm text-destructive">
                <T>Could not load your Spaces.</T>
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={async (event) => {
                  const dialog = event.currentTarget.closest('[role="dialog"]')
                  const focused = document.activeElement === event.currentTarget
                  await graphs.refetch()
                  if (focused)
                    scheduleRestoreFocusIfDropped(() =>
                      dialog?.querySelector<HTMLElement>(
                        '[role="radio"][tabindex="0"], [data-retry-spaces], [data-cancel-move]'
                      )
                    )
                }}
                data-retry-spaces
              >
                <T>Retry</T>
              </Button>
            </Match>
            <Match when={destinations().length === 0}>
              <p class="text-xs text-muted-foreground">
                <T>
                  There is no other Space you can write to. Create one or ask
                  for Editor access first.
                </T>
              </p>
            </Match>
            <Match when={destinations().length > 0}>
              <div
                role="radiogroup"
                onKeyDown={navigateDestinations}
                aria-labelledby={`move-agent-${props.agent.id}`}
                class="max-h-64 space-y-2 overflow-y-auto rounded-md border border-border p-1.5"
              >
                <For each={groups()}>
                  {(group) => (
                    <div>
                      <Show when={group.kind !== "main"}>
                        <p class="px-2 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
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
                              tabindex={
                                (target() ?? destinations()[0]) === graph
                                  ? 0
                                  : -1
                              }
                              aria-checked={selected() ? "true" : "false"}
                              data-testid={`move-agent-destination-${graph.alias}`}
                              onClick={() => setTargetKg(moveTargetKg(graph))}
                              class={cn(
                                "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
                                "hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                selected() && "bg-accent"
                              )}
                            >
                              <span class="min-w-0 flex-1">
                                <span class="block truncate">
                                  {graphLabel(graph)}
                                </span>
                                <Show when={graphSubtitle(graph)}>
                                  <span class="block truncate text-[11px] text-muted-foreground">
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
              </div>
            </Match>
          </Switch>
        </div>

        <DialogFooter class="gap-2">
          <Button
            data-cancel-move
            variant="outline"
            onClick={() => props.onOpenChange(false)}
          >
            <T>Cancel</T>
          </Button>
          <Button
            data-testid="move-agent-confirm"
            disabled={!target() || !movable() || move.isPending}
            onClick={confirm}
          >
            <ArrowRightLeft class="h-4 w-4" />
            <Show when={move.isPending} fallback={<T>Move agent</T>}>
              <T>Moving…</T>
            </Show>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Shell-level host for MoveAgentDialog, opened from AgentRowMenu or sidebar
 * right-click context menus. Mounts only while a move is open so hundreds of
 * sidebar rows pay zero idle overhead, and navigates back to Main Agent if
 * the moved agent was the active conversation.
 */
export function MoveAgentModalHost() {
  const threads = useThreads()
  const surfaces = useSurfaceCoordinator()

  return (
    <Show when={moveAgentTarget()} keyed>
      {(current) => {
        let lastActiveId = untrack(() => threads.activeThreadId())
        let lastActiveAgentId = lastActiveId
          ? untrack(
              () =>
                threads.sessions().find((s) => s.id === lastActiveId)?.agentId
            )
          : undefined
        createEffect(
          () => {
            const id = threads.activeThreadId()
            const agentId = id
              ? threads.sessions().find((s) => s.id === id)?.agentId
              : undefined
            return { id, agentId }
          },
          ({ id, agentId }) => {
            if (id !== lastActiveId) {
              lastActiveId = id
              lastActiveAgentId = agentId
            } else if (agentId !== undefined) {
              lastActiveAgentId = agentId
            }
          }
        )
        return (
          <MoveAgentDialog
            agent={current.agent}
            displayName={current.displayName}
            currentKgID={current.currentKgID}
            open
            onOpenChange={(open) => {
              if (!open) closeMoveAgentModal()
            }}
            onMoved={(destination) => {
              const moved = current.agent
              const activeId = threads.activeThreadId()
              const activeSession = activeId
                ? threads.sessions().find((s) => s.id === activeId)
                : undefined
              const activeAgentId =
                activeSession?.agentId ??
                (activeId === lastActiveId ? lastActiveAgentId : undefined)
              if (
                activeId &&
                (activeId === moved.id ||
                  activeId === moved.mainThreadId ||
                  activeAgentId === moved.id)
              ) {
                surfaces.openMainAgent()
              }
              current.onMoved?.(destination)
            }}
          />
        )
      }}
    </Show>
  )
}

export default MoveAgentDialog
