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
