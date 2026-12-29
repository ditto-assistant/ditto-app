import { createSignal, snapshot } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"

export interface CustomizeAgentModalTarget {
  agent: ChatAgent
  /** Sidebar label for namesakes, never the editable name. */
  displayName?: string
  focusField?: "name" | "avatar"
}

const [customizeAgentTarget, setCustomizeAgentTarget] =
  createSignal<CustomizeAgentModalTarget | null>(null)

export { customizeAgentTarget }

export function openCustomizeAgentModal(
  agent: ChatAgent,
  options?: Omit<CustomizeAgentModalTarget, "agent">
): void {
  // Callers pass live directory rows. Detach them: a background refetch must
  // not rewrite the agent under an open form (AGENTS.md, Solid 2 contracts).
  setCustomizeAgentTarget({
    agent: snapshot(agent),
    displayName: options?.displayName,
    focusField: options?.focusField ?? "avatar",
  })
}

export function closeCustomizeAgentModal(): void {
  setCustomizeAgentTarget(null)
}
