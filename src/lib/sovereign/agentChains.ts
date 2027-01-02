import { type Dse1Envelope, SyncError } from "./dse1"
import type { SpaceAgent } from "./agents"
import type { AgentChains, VaultState } from "./opfsStore"

/**
 * Finds agent envelopes that the relay left out.
 *
 * An agent that sends something unreadable must not stop its space, so the pull
 * skips that, and everything after it in the agent's chain. A missing envelope
 * must not pass for such a fault. The relay takes an agent's envelopes one
 * sequence number at a time, and the number is signed, so counting the signed
 * envelopes, readable or not, tells the two apart: only the relay can leave out
 * a number. (It can still hold back the newest ones, until a later one arrives.)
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
  if (saved?.cursor === cursor) return { ...saved, next: { ...saved.next } }
  return {
    cursor,
    uncounted: {
      epoch,
      // One that is approved later cannot have sent anything before.
      agents: cursor > 0 ? agents.map((agent) => agent.agentId) : [],
    },
    next: {},
  }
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
