import { createMemo, createRoot, flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import {
  beginSharedAgentsLoading,
  finishSharedAgentsLoading,
  getSharedAgentForThread,
  isSharedAgentsLoading,
  setSharedAgentsRegistry,
  SharedAgentSummarySchema,
  waitForSharedAgentsRegistry,
} from "@/api/agentShares"
import {
  activeThreadChatTopic,
  activeThreadChatTopicForGraph,
} from "@/lib/chatSocketBridge"

describe("agentShares registry and topic routing", () => {
  afterEach(() => {
    setSharedAgentsRegistry([])
    finishSharedAgentsLoading()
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

  it("carries whose AI account answers, and reads a missing answer as the owner's", () => {
    const base = {
      id: "agent-1",
      ownerUid: "owner",
      name: "Agent",
      mainThreadId: "thread-1",
      shareId: "share-1",
    }
    const answers = (row: object) => {
      setSharedAgentsRegistry([SharedAgentSummarySchema.parse(row)])
      return getSharedAgentForThread("thread-1")?.ownerAccountAnswers
    }
    expect(answers({ ...base, ownerAccountAnswers: false })).toBe(false)
    expect(answers({ ...base, ownerAccountAnswers: true })).toBe(true)
    expect(answers(base)).toBe(true)
  })

  it("releases loading gate on owner cleanup and bounds waitForSharedAgentsRegistry", async () => {
    const release = beginSharedAgentsLoading()
    expect(isSharedAgentsLoading()).toBe(true)

    let resolved = false
    const waiter = waitForSharedAgentsRegistry(50).then(() => {
      resolved = true
    })
    release()
    await waiter
    expect(resolved).toBe(true)
    expect(isSharedAgentsLoading()).toBe(false)

    // Even if a loader never settles, waitForSharedAgentsRegistry resolves on timeout.
    const stuckRelease = beginSharedAgentsLoading()
    await waitForSharedAgentsRegistry(10)
    stuckRelease()
  })

  it("notifies reactive topic consumers when finishSharedAgentsLoading clears via cleanup without setSharedAgentsRegistry (r4749334736)", () => {
    createRoot((dispose) => {
      const release = beginSharedAgentsLoading()
      const topic = createMemo(() =>
        activeThreadChatTopicForGraph(
          { kgID: "", ready: true },
          "self-uid",
          "thread-1"
        )
      )
      expect(topic()).toBeNull()
      // Unmount cleanup releases loading directly without calling setSharedAgentsRegistry.
      release()
      flush()
      expect(isSharedAgentsLoading()).toBe(false)
      expect(topic()).toBe("thread:self-uid\0thread-1")
      dispose()
    })
  })
})
