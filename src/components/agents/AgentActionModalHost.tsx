import { createMemo, Match, Switch } from "solid-js"
import {
  type AgentActionModalTarget,
  agentActionTarget,
  closeAgentActionModal,
} from "@/components/agents/agentActionModalState"
import { mergeCandidates } from "@/components/agents/agentMoveMerge"
import MergeAgentsDialog from "@/components/agents/MergeAgentsDialog"
import TransferAgentDialog from "@/components/agents/TransferAgentDialog"
import { useChatAgents } from "@/hooks/useChatAgents"
import { queryData } from "@/lib/queryData"

const closeOnDismiss = (open: boolean) => {
  if (!open) closeAgentActionModal()
}

/**
 * Merge targets come from the active Space's agent list, the same scope the
 * dialog's search uses. The menu offers Merge only for agents of that Space.
 */
function MergeAgentModal(props: { target: AgentActionModalTarget }) {
  const agents = useChatAgents()
  const candidates = createMemo(() =>
    mergeCandidates(queryData(agents)?.agents ?? [], props.target.agent.id)
  )
  return (
    <MergeAgentsDialog
      agent={props.target.agent}
      candidates={candidates()}
      currentKgID={props.target.currentKgID}
      open
      onOpenChange={closeOnDismiss}
      onMerged={props.target.onMerged}
    />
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
