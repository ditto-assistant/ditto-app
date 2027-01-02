import { agentNameInSentence } from "@/lib/agentNameLimit"
import { agentDisplayLabels } from "@/lib/agentDisplayLabels"
import { Check, GitMerge } from "lucide-solid"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  snapshot,
} from "solid-js"
import { type ChatAgent, chatAgentDisplayName } from "@/api/chatAgents"
import {
  bothInferenceEndpoints,
  mergeCandidates,
} from "@/components/agents/agentMoveMerge"
import { dittoCodeAgentIds } from "@/components/shell/dittoCodeFilter"
import { Button } from "@/components/ui/button"
import {
  createDialogFailure,
  DialogFailure,
} from "@/components/ui/DialogFailure"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPinnedActions,
  DialogTitle,
} from "@/components/ui/dialog"
import { useMergeChatAgents } from "@/hooks/useChatAgents"
import { useThreads, useThreadSearch } from "@/hooks/useThreads"
import { msg, T, useT, Var } from "@/i18n"
import { busyControlAttrs } from "@/lib/busyControlAttrs"
import { isComposingKey } from "@/lib/isComposingKey"
import { moveInRadioList } from "@/lib/radioListKeys"
import { cn } from "@/lib/utils"

/**
 * "Merge into another agent…": folds `agent` (the source) into a target agent
 * of the same graph. Everything the source owns joins the target and the
 * source is removed for good, so nothing is chosen until the user picks a
 * target. The union semantics are spelled out in the dialog body.
 */
export const MergeAgentsDialog: Component<{
  /** The agent being merged AWAY. */
  agent: ChatAgent
  /** Other agents in the same graph (the main agent is a valid target). */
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
  const failure = createDialogFailure(() => props.open && props.agent.id)
  const [searchText, setSearchText] = createSignal("")
  const search = useThreadSearch(() => (props.open ? searchText() : ""))
  const threads = useThreads()
  const [selectedTarget, setSelectedTarget] = createSignal<ChatAgent>()
  const term = () => searchText().trim().slice(0, 128)
  // Search is off until the account and Space resolve, and a query that is off
  // stays pending. Keep offering the supplied agents until then.
  const searchable = () => !!term() && search.isEnabled()
  const searching = () =>
    searchable() && (term() !== search.settledQuery() || search.isPending())
  const shownName = (agent: ChatAgent) =>
    chatAgentDisplayName(agent, t(msg("Ditto")), t(msg("Untitled agent")))
  // Include the source when generating suffixes, just as the unfiltered list does.
  const directoryLabels = createMemo(() =>
    agentDisplayLabels([props.agent, ...props.candidates], shownName)
  )
  const matches = createMemo(() => {
    if (!searchable()) return props.candidates
    if (searching()) return []
    // The server matches stored names, and the main agent is stored as "Main
    // Agent", so find it here by the name this list shows. A failed search
    // keeps its error and "Try again" instead of a partial list.
    const found = search.agents()
    const foundIds = new Set(found.map((agent) => agent.id))
    const needle = term().toLowerCase()
    const named = search.isError()
      ? []
      : props.candidates.filter(
          (agent) =>
            !foundIds.has(agent.id) &&
            directoryLabels().get(agent.id)?.toLowerCase().includes(needle)
        )
    return mergeCandidates(
      [...found, ...named],
      props.agent.id,
      dittoCodeAgentIds([...threads.sessions(), ...search.sessions()])
    )
  })
  const candidates = createMemo(() => {
    const results = matches()
    const selected = selectedTarget()
    return selected && !results.some((item) => item.id === selected.id)
      ? [selected, ...results]
      : results
  })
  // Include the original list while searching so filtering out a namesake
  // doesn't change the identity shown in the confirmation.
  const labels = createMemo(() =>
    agentDisplayLabels(
      [props.agent, ...props.candidates, ...candidates()],
      shownName
    )
  )
  const displayName = (agent: ChatAgent) => labels().get(agent.id)!
  const sourceName = () => displayName(props.agent)
  const target = createMemo(() => {
    const id = selectedTarget()?.id
    return id ? candidates().find((c) => c.id === id) : undefined
  })
  const targetName = () => {
    const found = target()
    return found ? displayName(found) : ""
  }
  const options = createMemo(() =>
    candidates().map((c) => ({ value: c.id, label: displayName(c) }))
  )
  const choose = (id: string) => {
    if (merge.isPending) return
    failure.clear()
    const found = candidates().find((item) => item.id === id)
    setSelectedTarget(found ? snapshot(found) : undefined)
  }
  const endpointMerge = createMemo(() => {
    const found = target()
    return !!found && bothInferenceEndpoints(props.agent, found)
  })

  // A merge that finishes after its dialog was dismissed must not navigate or
  // close whichever dialog is open by then.
  let generation = 0
  createEffect(
    () => `${props.open}:${props.agent.id}`,
    () => {
      setSelectedTarget(undefined)
      return () => {
        generation++
      }
    }
  )

  const confirm = () => {
    const found = target()
    if (!found || merge.isPending) return
    const submitted = generation
    const failed = failure.begin()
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
      .catch((error) => {
        failed(error, { operation: t(msg("Failed to merge agents")) })
      })
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="min-w-0 max-w-md [overflow-wrap:anywhere]">
        <DialogHeader>
          <DialogTitle>
            <T>
              Merge <Var>{agentNameInSentence(sourceName())}</Var> into another
              agent
            </T>
          </DialogTitle>
          <DialogDescription>
            {t(
              msg(
                "Everything in {{source}} moves to the agent you choose. Then {{source}} is removed for good. This can't be undone."
              ),
              { source: agentNameInSentence(sourceName()) }
            )}
          </DialogDescription>
        </DialogHeader>

        <div class="min-w-0 space-y-4">
          <Input
            aria-label={t(msg("Search agents"))}
            placeholder={t(msg("Search agents"))}
            disabled={merge.isPending}
            value={searchText()}
            onInput={(event) => setSearchText(event.currentTarget.value)}
          />
          <Show when={searchable() && !searching() && search.hasNextPage()}>
            <Button
              variant="outline"
              disabled={merge.isPending || search.isFetching()}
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
                disabled={merge.isPending || search.isFetching()}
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
                disabled={merge.isPending}
                onClick={() => props.onRetryDirectory?.()}
              >
                <T>Try again</T>
              </Button>
            </Show>
          </Show>
          <Show when={candidates().length > 0}>
            <div class="space-y-2">
              <p
                class="text-sm font-medium"
                id={`merge-into-${props.agent.id}`}
              >
                <T>Merge into</T>
              </p>
              <div
                role="radiogroup"
                aria-labelledby={`merge-into-${props.agent.id}`}
                onKeyDown={(event) => {
                  if (!merge.isPending) moveInRadioList(event)
                }}
                class="max-h-64 min-w-0 overflow-y-auto rounded-md border border-border p-1.5"
              >
                <For each={options()} keyed={(option) => option.value}>
                  {(option) => {
                    const selected = () => target()?.id === option().value
                    return (
                      <button
                        type="button"
                        role="radio"
                        {...busyControlAttrs(merge.isPending)}
                        tabindex={
                          (target()?.id ?? options()[0]?.value) ===
                          option().value
                            ? 0
                            : -1
                        }
                        aria-checked={selected() ? "true" : "false"}
                        onClick={() => choose(option().value)}
                        class={cn(
                          "flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm transition-colors [@media(pointer:coarse)]:min-h-11",
                          "hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          selected() && "bg-accent"
                        )}
                      >
                        <span class="min-w-0 flex-1 whitespace-normal [overflow-wrap:anywhere]">
                          {option().label}
                        </span>
                        <Show when={selected()}>
                          <Check
                            aria-hidden="true"
                            class="h-4 w-4 shrink-0 text-primary"
                          />
                        </Show>
                      </button>
                    )
                  }}
                </For>
              </div>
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

        <DialogPinnedActions>
          <DialogFailure failure={failure.current()} />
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
        </DialogPinnedActions>
      </DialogContent>
    </Dialog>
  )
}

export default MergeAgentsDialog
