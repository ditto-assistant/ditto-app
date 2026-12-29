import { createMemo, createRoot, flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import {
  beginSharedAgentsLoading,
  confirmOwnThread,
  finishSharedAgentsLoading,
  forgetOwnThreads,
  getSharedAgentForThread,
  isSharedAgentsLoading,
  ownThreadConfirmations,
  setSharedAgentsRegistry,
  SharedAgentSummarySchema,
  sharedThreadOwner,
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
    forgetOwnThreads()
  })

  it("lets the last word decide whose a chat is", () => {
    const shared = SharedAgentSummarySchema.parse({
      id: "handed-over",
      ownerUid: "owner-alice",
      name: "Planner",
      mainThreadId: "handed-over-thread",
      shareId: "share-1",
    })
    const { topic, dispose } = createRoot((dispose) => ({
      topic: createMemo(() =>
        activeThreadChatTopic("", "guest-bob", "handed-over-thread")
      ),
      dispose,
    }))
    const theirs = "thread:owner-alice\0handed-over-thread"
    const mine = "thread:guest-bob\0handed-over-thread"
    setSharedAgentsRegistry([shared])
    flush()
    expect(topic()).toBe(theirs)

    // The agent changed hands. A list asked for before that is still on its way.
    const askedBefore = ownThreadConfirmations()
    confirmOwnThread("handed-over-thread")
    flush()
    expect(topic()).toBe(mine)
    expect(getSharedAgentForThread("handed-over")).toBeUndefined()
    setSharedAgentsRegistry([shared], askedBefore)
    flush()
    expect(topic()).toBe(mine)
    expect(sharedThreadOwner("handed-over-thread")).toBeUndefined()

    // One asked for afterwards knows better: it went back.
    setSharedAgentsRegistry([shared], ownThreadConfirmations())
    flush()
    expect(topic()).toBe(theirs)
    expect(sharedThreadOwner("handed-over-thread")).toBe("owner-alice")
    dispose()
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
