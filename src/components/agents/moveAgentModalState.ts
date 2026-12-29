import { createSignal } from "solid-js"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { ChatAgent } from "@/api/chatAgents"

export interface MoveAgentModalTarget {
  agent: ChatAgent
  displayName?: string
  /** The agent's current graph ("" = personal main). */
  currentKgID: string
  onMoved?: (destination: AccessibleKnowledgeGraph) => void
}

const [moveAgentTarget, setMoveAgentTarget] =
  createSignal<MoveAgentModalTarget | null>(null)

export { moveAgentTarget }

export function openMoveAgentModal(
  agent: ChatAgent,
  currentKgID: string,
  options?: Pick<MoveAgentModalTarget, "displayName" | "onMoved">
): void {
  setMoveAgentTarget({
    agent,
    currentKgID,
    displayName: options?.displayName,
    onMoved: options?.onMoved,
  })
}

export function closeMoveAgentModal(): void {
  setMoveAgentTarget(null)
}
