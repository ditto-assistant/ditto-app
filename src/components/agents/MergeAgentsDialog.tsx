import { GitMerge } from "lucide-solid"
import { type Component, createMemo, createSignal, Show } from "solid-js"
import { type ChatAgent, chatAgentDisplayName } from "@/api/chatAgents"
import { bothInferenceEndpoints } from "@/components/agents/agentMoveMerge"
import { AgentPicker } from "@/components/agents/AgentPicker"
import { MAIN_AGENT_ID } from "@/components/threads/agentFolders"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { useMergeChatAgents } from "@/hooks/useChatAgents"
import { msg, T, useT, Var } from "@/i18n"

/**
 * "Merge into another agent…": folds `agent` (the source) into a target agent
 * of the same graph. Everything the source owns joins the target and the
 * source is removed; the union semantics are spelled out in the dialog body.
 * The target comes from the grouped {@link AgentPicker}, so a graph with
 * hundreds of Telegram chats is one collapsed group, not a flat list.
 */
export const MergeAgentsDialog: Component<{
  /** The agent being merged AWAY. */
  agent: ChatAgent
  /** Other agents in the same graph (the Main Agent is a valid target). */
  candidates: readonly ChatAgent[]
  /** The graph both agents live in ("" = personal main). */
  currentKgID: string
  open: boolean
  onOpenChange: (open: boolean) => void
}> = (props) => {
  const t = useT()
  const merge = useMergeChatAgents()
  const [targetId, setTargetId] = createSignal(props.candidates[0]?.id ?? "")

  const displayName = (agent: ChatAgent) =>
    chatAgentDisplayName(agent, t(msg("Main agent")), t(msg("Untitled agent")))
  const sourceName = () => displayName(props.agent)
  const target = createMemo(() =>
    props.candidates.find((c) => c.id === targetId())
  )
  const targetName = () => {
    const found = target()
    return found ? displayName(found) : ""
  }
  const mainIsCandidate = () =>
    props.candidates.some((c) => c.id === MAIN_AGENT_ID)
  const endpointMerge = createMemo(() => {
    const found = target()
    return !!found && bothInferenceEndpoints(props.agent, found)
  })

  const confirm = () => {
    const found = target()
    if (!found || merge.isPending) return
    merge.mutate(
      {
        targetAgentId: found.id,
        input: { sourceAgentIds: [props.agent.id] },
        kg: props.currentKgID || undefined,
      },
      { onSuccess: () => props.onOpenChange(false) }
    )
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
          <Show
            when={props.candidates.length > 0}
            fallback={
              <p class="text-sm text-muted-foreground">
                <T>There is no other agent in this Ditto to merge into.</T>
              </p>
            }
          >
            <div class="space-y-2">
              <Label for={`merge-target-${props.agent.id}`}>
                <T>Merge into</T>
              </Label>
              <AgentPicker
                id={`merge-target-${props.agent.id}`}
                mode="single"
                value={targetId()}
                onChange={setTargetId}
                agents={props.candidates}
                exclude={[props.agent.id]}
                includeMain={mainIsCandidate()}
                placeholder={t(msg("Choose the agent that keeps everything"))}
                aria-label={t(msg("Merge into"))}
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
          <Button disabled={!target() || merge.isPending} onClick={confirm}>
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
