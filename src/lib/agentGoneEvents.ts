/**
 * Says that agents left the list they were in: archived, moved to another
 * Space or merged into another agent. The thread provider keeps its own copy
 * of opened agents, which no refetch can drop.
 */
type Listener = (agentIds: readonly string[]) => void

const listeners = new Set<Listener>()

export function onAgentsGone(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function emitAgentsGone(agentIds: readonly string[]): void {
  for (const listener of listeners) listener(agentIds)
}

/**
 * Says that an agent came back from Archived agents, by the id of its main
 * chat: that page restores the chat, not the agent. The sidebar hides an
 * archived agent itself and must stop.
 */
type RestoredListener = (mainThreadId: string) => void

const restoredListeners = new Set<RestoredListener>()

export function onAgentRestored(listener: RestoredListener): () => void {
  restoredListeners.add(listener)
  return () => restoredListeners.delete(listener)
}

export function emitAgentRestored(mainThreadId: string): void {
  for (const listener of restoredListeners) listener(mainThreadId)
}
