import { ArrowRightLeft, Check } from "lucide-solid"
import {
  type Component,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { type ChatAgent, chatAgentDisplayName } from "@/api/chatAgents"
import {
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
import { useMoveChatAgent } from "@/hooks/useChatAgents"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"

/**
 * "Move to another Space…": re-homes an agent (and everything attached to it)
 * into another graph the caller can write to. The destination list mirrors the
 * graph switcher's grouping; the agent's current graph is excluded.
 */
export const MoveAgentDialog: Component<{
  agent: ChatAgent
  /** The agent's current graph ("" = personal main). */
  currentKgID: string
  open: boolean
  onOpenChange: (open: boolean) => void
}> = (props) => {
  const t = useT()
  const graphs = useAccessibleKnowledgeGraphs()
  const move = useMoveChatAgent()
  const [targetKg, setTargetKg] = createSignal("")

  const agentName = () =>
    chatAgentDisplayName(
      props.agent,
      t(msg("Main Agent")),
      t(msg("Untitled agent"))
    )

  const groups = createMemo<GraphSwitcherGroup[]>(() =>
    graphs.isSuccess
      ? moveDestinationGroups(
          graphs.data?.knowledgeGraphs ?? [],
          props.currentKgID
        )
      : []
  )
  const destinations = createMemo(() => groups().flatMap((g) => g.items))
  const target = createMemo(() =>
    destinations().find((g) => moveTargetKg(g) === targetKg())
  )

  const groupLabel = (group: GraphSwitcherGroup): string => {
    switch (group.kind) {
      case "main":
        return t(msg("Main Memory"))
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
    g.isMain ? t(msg("Main Memory")) : g.name?.trim() || g.alias
  const graphSubtitle = (g: AccessibleKnowledgeGraph): string => {
    if (g.isMain)
      return t(msg("Your personal Space for agents, chats, and memories"))
    const parent = companyGraphParentPath(g)
    return parent ? t(msg("Inside {{path}}"), { path: parent }) : ""
  }

  const confirm = () => {
    const destination = target()
    if (!destination || move.isPending) return
    move
      .mutate({
        agentId: props.agent.id,
        input: { targetKg: moveTargetKg(destination) },
        kg: props.currentKgID || undefined,
      })
      .then(() => props.onOpenChange(false))
      .catch(() => {})
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-md">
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
                              aria-checked={selected() ? "true" : "false"}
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
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            <T>Cancel</T>
          </Button>
          <Button disabled={!target() || move.isPending} onClick={confirm}>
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

export default MoveAgentDialog
