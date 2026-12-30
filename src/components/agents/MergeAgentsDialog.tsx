import { agentDisplayLabels } from "@/lib/agentDisplayLabels"
import { GitMerge } from "lucide-solid"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  Show,
  snapshot,
  untrack,
} from "solid-js"
import { type ChatAgent, chatAgentDisplayName } from "@/api/chatAgents"
import {
  bothInferenceEndpoints,
  mergeCandidates,
} from "@/components/agents/agentMoveMerge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { ThemedSelect } from "@/components/ui/themed-select"
import { useMergeChatAgents } from "@/hooks/useChatAgents"
import { useThreadSearch } from "@/hooks/useThreads"
import { msg, T, useT, Var } from "@/i18n"
import { isComposingKey } from "@/lib/isComposingKey"

/**
 * "Merge into another agent…": folds `agent` (the source) into a target agent
 * of the same graph. Everything the source owns joins the target and the
 * source is removed; the union semantics are spelled out in the dialog body.
 */
export const MergeAgentsDialog: Component<{
  /** The agent being merged AWAY. */
  agent: ChatAgent
  /** Other agents in the same graph (the Main Agent is a valid target). */
  candidates: readonly ChatAgent[]
  directoryState?: "pending" | "error" | "ready"
  onRetryDirectory?: () => void
  /** The graph both agents live in ("" = personal main). */
  currentKgID: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called once the merge succeeded and the source agent is gone. */
  onMerged?: () => void
}> = (props) => {
  const t = useT()
  const merge = useMergeChatAgents()
  const [searchText, setSearchText] = createSignal("")
  const search = useThreadSearch(() => (props.open ? searchText() : ""))
  const [selectedTarget, setSelectedTarget] = createSignal<ChatAgent>()
  const term = () => searchText().trim().slice(0, 128)
  // Search is off until the account and Space resolve, and a query that is off
  // stays pending. Keep offering the supplied agents until then.
  const searchable = () => !!term() && search.isEnabled()
  const searching = () =>
    searchable() && (term() !== search.settledQuery() || search.isPending())
  const matches = createMemo(() => {
    if (!searchable()) return props.candidates
    return searching() ? [] : mergeCandidates(search.agents(), props.agent.id)
  })
  const candidates = createMemo(() => {
    const results = matches()
    const selected = selectedTarget()
    return selected && !results.some((item) => item.id === selected.id)
      ? [selected, ...results]
      : results
  })
  const [targetId, setTargetId] = createSignal(
    untrack(() => props.candidates[0]?.id ?? "")
  )

  // Include the original list while searching so filtering out a namesake
  // doesn't change the identity shown in the confirmation.
  const labels = createMemo(() =>
    agentDisplayLabels(
      [props.agent, ...props.candidates, ...candidates()],
      (agent) =>
        chatAgentDisplayName(
          agent,
          t(msg("Main Agent")),
          t(msg("Untitled agent"))
        )
    )
  )
  const displayName = (agent: ChatAgent) => labels().get(agent.id)!
  const sourceName = () => displayName(props.agent)
  const target = createMemo(() => candidates().find((c) => c.id === targetId()))
  const targetName = () => {
    const found = target()
    return found ? displayName(found) : ""
  }
  const options = createMemo(() =>
    candidates().map((c) => ({ value: c.id, label: displayName(c) }))
  )
  const endpointMerge = createMemo(() => {
    const found = target()
    return !!found && bothInferenceEndpoints(props.agent, found)
  })

  // A merge that finishes after its dialog was dismissed must not navigate or
  // close whichever dialog is open by then.
  let generation = 0
  createEffect(
    () => `${props.open}:${props.agent.id}`,
    () => () => {
      generation++
    }
  )

  const confirm = () => {
    const found = target()
    if (!found || merge.isPending) return
    const submitted = generation
    merge
      .mutate({
        targetAgentId: found.id,
        input: { sourceAgentIds: [props.agent.id] },
        kg: props.currentKgID || undefined,
      })
      .then(() => {
        if (submitted !== generation) return
        try {
          props.onMerged?.()
        } catch (error) {
          console.error("onMerged handler failed", error)
        } finally {
          props.onOpenChange(false)
        }
      })
      .catch(() => {})
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>
              Merge <Var>{sourceName()}</Var> into another agent
            </T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Choose the agent that keeps everything. Nothing is lost;{" "}
              <Var>{sourceName()}</Var> is removed once the merge completes.
            </T>
          </DialogDescription>
        </DialogHeader>

        <div class="space-y-4">
          <Input
            aria-label={t(msg("Search agents"))}
            placeholder={t(msg("Search agents"))}
            value={searchText()}
            onInput={(event) => setSearchText(event.currentTarget.value)}
          />
          <Show when={searchable() && !searching() && search.hasNextPage()}>
            <Button
              variant="outline"
              disabled={search.isFetching()}
              onClick={() => search.fetchNextPage()}
            >
              <T>Load more</T>
            </Button>
          </Show>
          <Show when={matches().length === 0 && (term() || !selectedTarget())}>
            <p role="status" class="text-sm text-muted-foreground">
              {searchable()
                ? searching()
                  ? t(msg("Searching…"))
                  : search.isError()
                    ? t(msg("Could not search this Space. Try again."))
                    : t(msg("No matching agents"))
                : props.directoryState === "pending"
                  ? t(msg("Loading agents…"))
                  : props.directoryState === "error"
                    ? t(msg("Couldn’t load your agents."))
                    : t(
                        msg(
                          "There is no other agent in this Space to merge into."
                        )
                      )}
            </p>
            <Show when={searchable() && !searching() && search.isError()}>
              <Button
                type="button"
                variant="outline"
                disabled={search.isFetching()}
                onClick={() => {
                  if (!search.isFetching()) void search.refetch()
                }}
              >
                <T>Try again</T>
              </Button>
            </Show>
            <Show
              when={
                !searchable() &&
                props.directoryState === "error" &&
                props.onRetryDirectory
              }
            >
              <Button
                type="button"
                variant="outline"
                onClick={() => props.onRetryDirectory?.()}
              >
                <T>Try again</T>
              </Button>
            </Show>
          </Show>
          <Show when={candidates().length > 0}>
            <div class="space-y-2">
              <Label for={`merge-target-${props.agent.id}`}>
                <T>Merge into</T>
              </Label>
              <ThemedSelect
                id={`merge-target-${props.agent.id}`}
                aria-label={t(msg("Merge into"))}
                value={target()?.id ?? ""}
                placeholder={t(msg("Choose an agent"))}
                options={options()}
                onChange={(id) => {
                  const found = candidates().find((item) => item.id === id)
                  setSelectedTarget(found ? snapshot(found) : undefined)
                  setTargetId(id)
                }}
              />
            </div>
          </Show>

          <Show when={target()}>
            <div class="space-y-2 rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
              <p>
                <T>
                  Threads, sessions, connections, artifacts and jobs join{" "}
                  <Var>{targetName()}</Var>. Agent settings and tool allowlists
                  are combined.
                </T>
              </p>
              <Show when={endpointMerge()}>
                <p>
                  <T>
                    Both agents are inference endpoints: the{" "}
                    <Var>{targetName()}</Var> endpoint keeps working and absorbs
                    the <Var>{sourceName()}</Var> endpoint's keys (they keep
                    working), sessions, traces, model sightings, tools, aliases
                    and routes. The <Var>{sourceName()}</Var> endpoint is
                    deleted.
                  </T>
                </p>
              </Show>
            </div>
          </Show>
        </div>

        <DialogFooter class="gap-2">
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            <T>Cancel</T>
          </Button>
          <Button
            disabled={!target() || merge.isPending}
            onKeyDown={(event) => {
              // A failed merge can re-enable the button before keyup.
              if (event.key !== "Enter" || !event.repeat) return
              if (!isComposingKey(event)) event.preventDefault()
            }}
            onClick={confirm}
          >
            <GitMerge class="h-4 w-4" />
            <Show when={merge.isPending} fallback={<T>Merge agents</T>}>
              <T>Merging…</T>
            </Show>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default MergeAgentsDialog
