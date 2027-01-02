import { type Dse1Envelope, SyncError } from "./dse1"
import type { SpaceAgent } from "./agents"
import type { AgentChains, VaultState } from "./opfsStore"

/**
 * Finds envelopes that the relay left out, by remembering what it sent before.
 *
 * An agent that sends something unreadable must not stop its space, so the pull
 * skips that, and everything after it in the agent's chain. A missing envelope
 * must not pass for such a fault. What an honest relay never does:
 *
 * - Leave out a number. It takes an agent's envelopes one sequence number at a
 *   time, and the number is signed, so signed ones are counted, readable or not.
 * - Give an agent its access back. Once it is not approved in a new epoch, or
 *   its approver is revoked, it needs a new id.
 * - Send something from an old epoch after a newer one was read to its end.
 *
 * It can still hold back the newest envelopes, until a later one arrives.
 */
export function loadAgentChains(
  state: VaultState,
  namespaceId: string,
  /** The namespace's epoch on this device before this pull. */
  epoch: number,
  agents: readonly SpaceAgent[]
): AgentChains {
  const cursor = state.cursors[namespaceId] ?? 0
  const saved = state.agentChains?.[namespaceId]
  // Another cursor means that an older app, which does not count, pulled since.
  if (saved?.cursor === cursor)
    return { ...saved, next: { ...saved.next }, ended: [...saved.ended] }
  return {
    cursor,
    uncounted: {
      epoch,
      // One that is approved later cannot have sent anything before.
      agents: cursor > 0 ? agents.map((agent) => agent.agentId) : [],
    },
    next: {},
    ended: [],
    finishedEpoch: 0,
  }
}

/**
 * The agents that have access again although their envelopes were skipped. Once
 * noticed, that holds until the next epoch, whatever the relay says by then.
 */
export function findStopped(
  { ended, stopped }: AgentChains,
  epoch: number,
  agents: readonly SpaceAgent[]
): AgentChains["stopped"] {
  const returned = new Set(stopped?.epoch === epoch ? stopped.agents : [])
  for (const { agentId, active } of agents)
    if (active && ended.includes(agentId)) returned.add(agentId)
  return returned.size ? { epoch, agents: [...returned] } : undefined
}

/** Counts an envelope whose agent signature was checked. */
export function countAgentEnvelope(
  chains: AgentChains,
  { epoch, deviceId, seq }: Dse1Envelope
) {
  const key = `${epoch}:${deviceId}`
  const { uncounted } = chains
  const next =
    chains.next[key] ??
    (epoch <= uncounted.epoch && uncounted.agents.includes(deviceId) ? seq : 0)
  if (seq > next) throw new SyncError("ERR_SYNC_CHAIN_GAP")
  chains.next[key] = Math.max(next, seq + 1)
}
