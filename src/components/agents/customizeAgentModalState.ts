import { createSignal } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"

export interface CustomizeAgentModalTarget {
  agent: ChatAgent
  focusField?: "name" | "avatar"
}

const [customizeAgentTarget, setCustomizeAgentTarget] =
  createSignal<CustomizeAgentModalTarget | null>(null)

export { customizeAgentTarget }

export function openCustomizeAgentModal(
  agent: ChatAgent,
  options?: { focusField?: "name" | "avatar" }
): void {
  setCustomizeAgentTarget({
    agent,
    focusField: options?.focusField ?? "avatar",
  })
}

export function closeCustomizeAgentModal(): void {
  setCustomizeAgentTarget(null)
}
