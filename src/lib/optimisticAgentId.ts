/**
 * Ids of an agent that is still being created. Kept apart from
 * optimisticAgentCreation.ts so the list helpers can use them without pulling
 * in drafts and caches.
 */
export const OPTIMISTIC_AGENT_ID_PREFIX = "optimistic-agent:"

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export function isOptimisticAgentId(id: string | null | undefined): boolean {
  return typeof id === "string" && id.startsWith(OPTIMISTIC_AGENT_ID_PREFIX)
}

export function createOptimisticAgentId(): string {
  const suffix =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  return `${OPTIMISTIC_AGENT_ID_PREFIX}${suffix}`
}

/**
 * The `clientRequestID` to create this agent with, or undefined where the
 * browser could not make a UUID (the backend takes nothing else).
 */
export function creationRequestId(optimisticId: string): string | undefined {
  if (!isOptimisticAgentId(optimisticId)) return undefined
  const id = optimisticId.slice(OPTIMISTIC_AGENT_ID_PREFIX.length)
  return UUID.test(id) ? id : undefined
}

/**
 * The id the backend gives the agent (and its main chat) that a create request
 * with this `clientRequestID` makes: backend `core.CreatedSessionID`. It is
 * known before any answer, so the real agent can be recognised in a list, or
 * read, when the answer is late or lost (DITTO-5034).
 */
export function createdSessionIdFor(clientRequestID: string): string {
  return `created-${clientRequestID}`
}

/** Ids whose placeholder is among `ids`: the same agent, already listed. */
export function idsShownByPlaceholders(
  ids: readonly { id: string }[]
): Set<string> | undefined {
  let shown: Set<string> | undefined
  for (const { id } of ids) {
    const requestID = creationRequestId(id)
    if (requestID) (shown ??= new Set()).add(createdSessionIdFor(requestID))
  }
  return shown
}
