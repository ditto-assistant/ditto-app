import { afterEach, describe, expect, it } from "vitest"
import {
  getSharedAgentForThread,
  setSharedAgentsRegistry,
  SharedAgentSummarySchema,
} from "@/api/agentShares"
import { activeThreadChatTopic } from "@/lib/chatSocketBridge"

describe("agentShares registry and topic routing", () => {
  afterEach(() => {
    setSharedAgentsRegistry([])
  })

  it("maps shared agent thread and agent IDs to ownerUid for WS topic routing", () => {
    const shared = SharedAgentSummarySchema.parse({
      id: "agent-shared-1",
      ownerUid: "owner-alice",
      ownerHandle: "alice",
      ownerName: "Alice Owner",
      name: "T3 Task Runner",
      mainThreadId: "thread-shared-1",
      shareId: "share-1",
    })
    setSharedAgentsRegistry([shared])

    expect(getSharedAgentForThread("thread-shared-1")?.ownerUid).toBe(
      "owner-alice"
    )
    expect(getSharedAgentForThread("agent-shared-1")?.ownerHandle).toBe("alice")
    // Topic for personal space (kgID = "") targets owner-alice, not self!
    expect(activeThreadChatTopic("", "guest-bob", "thread-shared-1")).toBe(
      "thread:owner-alice\0thread-shared-1"
    )
    // Unshared thread stays owned by self.
    expect(activeThreadChatTopic("", "guest-bob", "my-own-thread")).toBe(
      "thread:guest-bob\0my-own-thread"
    )
  })
})
