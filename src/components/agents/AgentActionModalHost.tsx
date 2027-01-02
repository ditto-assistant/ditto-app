import { createEffect, createMemo, Match, Show, Switch } from "solid-js"
import {
  type AgentActionModalTarget,
  agentActionTarget,
  closeAgentActionModal,
} from "@/components/agents/agentActionModalState"
import {
  mergeCandidates,
  normalizeKg,
} from "@/components/agents/agentMoveMerge"
import MergeAgentsDialog from "@/components/agents/MergeAgentsDialog"
import TransferAgentDialog from "@/components/agents/TransferAgentDialog"
import { dittoCodeAgentIds } from "@/components/shell/dittoCodeFilter"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useChatAgents } from "@/hooks/useChatAgents"
import { useThreads } from "@/hooks/useThreads"
import { queryData } from "@/lib/queryData"

const closeOnDismiss = (open: boolean) => {
  if (!open) closeAgentActionModal()
}

/**
 * Merge targets come from the agent's Space. The dialog's own search follows
 * the active Space, and the menu offers Merge only for agents of that Space.
 * If the active Space changes while Merge is open (Back to another `?graph=`,
 * or a switch before this lazy host loaded), the picker would offer the new
 * Space's agents for a merge sent against the old one. The dialog renders only
 * while the two match, and a change to another Space closes it.
 */
function MergeAgentModal(props: { target: AgentActionModalTarget }) {
  const activeKgID = useActiveGraphKgID()
  const agents = useChatAgents({
    kg: () => props.target.currentKgID,
    dittoAgentsOnly: true,
  })
  const threads = useThreads()
  const inAgentSpace = () => {
    const active = activeKgID()
    return (
      active !== undefined &&
      normalizeKg(active) === normalizeKg(props.target.currentKgID)
    )
  }
  createEffect(
    () => activeKgID(),
    (active) => {
      if (
        active !== undefined &&
        normalizeKg(active) !== normalizeKg(props.target.currentKgID)
      ) {
        closeAgentActionModal()
      }
    }
  )
  const candidates = createMemo(() =>
    mergeCandidates(
      queryData(agents)?.agents ?? [],
      props.target.agent.id,
      dittoCodeAgentIds(threads.sessions())
    )
  )
  return (
    <Show when={inAgentSpace()}>
      <MergeAgentsDialog
        agent={props.target.agent}
        candidates={candidates()}
        directoryState={
          agents.isPending ? "pending" : agents.isError ? "error" : "ready"
        }
        onRetryDirectory={() => void agents.refetch()}
        currentKgID={props.target.currentKgID}
        open
        onOpenChange={closeOnDismiss}
        onMerged={props.target.onMerged}
      />
    </Show>
  )
}

/**
 * Shell-level host for the Merge and Transfer dialogs, opened from the agent
 * row menu and the sidebar right-click menu. Shell mounts it lazily, and only
 * while one is open, so sidebar rows pay nothing for it.
 */
export default function AgentActionModalHost() {
  return (
    <Switch>
      <Match
        when={(() => {
          const target = agentActionTarget()
          return target?.kind === "merge" ? target : undefined
        })()}
      >
        {(target) => <MergeAgentModal target={target()} />}
      </Match>
      <Match
        when={(() => {
          const target = agentActionTarget()
          return target?.kind === "transfer" ? target : undefined
        })()}
      >
        {(target) => (
          <TransferAgentDialog
            displayName={target().displayName}
            agent={target().agent}
            currentKgID={target().currentKgID}
            open
            onOpenChange={closeOnDismiss}
          />
        )}
      </Match>
    </Switch>
  )
}
