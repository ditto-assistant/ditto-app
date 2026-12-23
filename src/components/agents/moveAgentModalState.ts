import { createSignal } from "solid-js"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { ChatAgent } from "@/api/chatAgents"

export interface MoveAgentModalTarget {
  agent: ChatAgent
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
  options?: { onMoved?: (destination: AccessibleKnowledgeGraph) => void }
): void {
  setMoveAgentTarget({
    agent,
    currentKgID,
    onMoved: options?.onMoved,
  })
}

export function closeMoveAgentModal(): void {
  setMoveAgentTarget(null)
}
