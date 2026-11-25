import type { ChatAgent } from "@/api/chatAgents"
import {
  type ForwardTarget,
  forwardTargets,
} from "@/components/chat-message/ForwardToAgentMenu"
import type { resolveMainAgentIdentity } from "@/lib/mainAgentIdentity"
import type { ShareContact } from "./nativeShareTarget"

/** An agent something can be shared to: the same set a message forwards to. */
export type ShareTarget = ForwardTarget

/**
 * Main plus the person's active chat agents in this space. Unlike forwarding,
 * no agent is excluded: a share comes from outside every chat.
 */
export function shareTargetsFor(args: {
  kgID: string | undefined
  agents: readonly ChatAgent[]
  main: ReturnType<typeof resolveMainAgentIdentity>
  mainLabel: string
  untitledLabel: string
}): ShareTarget[] {
  return forwardTargets({ ...args, currentAgentId: "" })
}

/** The agent a share-sheet contact named, if it is still one of the targets. */
export function resolveShareTarget(
  targets: readonly ShareTarget[],
  agentId: string | undefined
): ShareTarget | undefined {
  if (!agentId) return undefined
  return targets.find((target) => target.agentId === agentId)
}

/** How many agents to offer as share-sheet contacts. Both OSes show ~4-8. */
export const SHARE_CONTACT_LIMIT = 8

/**
 * Agents to publish as share-sheet contacts, Main first and then the agents
 * most recently active.
 */
export function shareContactsFor(
  targets: readonly ShareTarget[],
  agents: readonly ChatAgent[]
): ShareContact[] {
  const activity = new Map(
    agents.map((agent) => [agent.id, agent.lastActivityAt?.getTime() ?? 0])
  )
  const [main, ...others] = targets
  const ordered = [
    ...(main ? [main] : []),
    ...[...others].sort(
      (a, b) => (activity.get(b.agentId) ?? 0) - (activity.get(a.agentId) ?? 0)
    ),
  ]
  return ordered
    .slice(0, SHARE_CONTACT_LIMIT)
    .map((target) => ({ id: target.agentId, name: target.name }))
}

/** Stable identity of a contact list, so an unchanged list is not republished. */
export function shareContactsSignature(contacts: readonly ShareContact[]) {
  return contacts
    .map((contact) => `${contact.id}\u0000${contact.name}`)
    .join("\u0001")
}
