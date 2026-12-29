import type { SharedAgentSummary } from "@/api/agentShares"
import type { ChatAgent } from "@/api/chatAgents"

/** An agent another person shares, as a row next to this account's own. */
export function sharedChatAgent(shared: SharedAgentSummary): ChatAgent {
  return {
    id: shared.id,
    kind: "chat",
    name: shared.name,
    mainThreadId: shared.mainThreadId,
    kgId: "",
    status: "active",
    pinned: false,
    threadCount: 1,
    metadata: shared.metadata ?? {},
    connections: [],
    lastActivityAt: shared.lastActivityAt
      ? new Date(shared.lastActivityAt)
      : null,
    createdAt: new Date(shared.createdAt || Date.now()),
    updatedAt: new Date(shared.updatedAt || Date.now()),
  }
}
