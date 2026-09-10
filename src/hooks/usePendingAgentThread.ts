import { createSignal } from "solid-js"

/**
 * A thread the user asked for but that does not exist yet.
 *
 * Clicking an agent's write icon does not create a row: the composer opens
 * with this target set, and the first message send creates the thread through
 * `POST /api/v5/chat-agents/{id}/threads`, then sends into it. Leaving the
 * composer (opening another thread, switching graphs) clears it, so no empty
 * threads are ever created.
 */
export interface PendingAgentThread {
  agentId: string
  agentName: string
}

const [pendingAgentThread, setPendingAgentThreadSignal] =
  createSignal<PendingAgentThread | null>(null)

export function startNewAgentThread(target: PendingAgentThread) {
  setPendingAgentThreadSignal(target)
}

export function clearPendingAgentThread() {
  setPendingAgentThreadSignal(null)
}

export { pendingAgentThread }
