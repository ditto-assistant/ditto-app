import { createSignal } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"

/** The agent lifecycle dialogs the sidebar menus open besides Move. */
export type AgentActionKind = "merge" | "transfer"

export interface AgentActionModalTarget {
  kind: AgentActionKind
  agent: ChatAgent
  displayName?: string
  /** The agent's current graph ("" = personal main). */
  currentKgID: string
  /** Called after a merge removed the agent. */
  onMerged?: () => void
}

const [agentActionTarget, setAgentActionTarget] =
  createSignal<AgentActionModalTarget | null>(null)

export { agentActionTarget }

export function openMergeAgentModal(
  agent: ChatAgent,
  currentKgID: string,
  options?: { onMerged?: () => void }
): void {
  setAgentActionTarget({
    kind: "merge",
    agent,
    currentKgID,
    onMerged: options?.onMerged,
  })
}

export function openTransferAgentModal(
  agent: ChatAgent,
  currentKgID: string,
  displayName?: string
): void {
  setAgentActionTarget({ kind: "transfer", agent, currentKgID, displayName })
}

export function closeAgentActionModal(): void {
  setAgentActionTarget(null)
}
