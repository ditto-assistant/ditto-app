import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  rememberMessageRenderKey,
  resetMessageRenderKeys,
} from "@/lib/messageRenderKeys"
import {
  isMessagePendingDelete,
  isTurnPendingDelete,
  isUnsavedMessageId,
  linkPendingDeleteTurn,
  loadPendingDeletesForAccount,
  rememberDeletedMessage,
  requestPendingMessageDelete,
  resetPendingMessageDeletesForTesting,
  setPendingDeleteHost,
  withoutPendingDeletes,
} from "./pendingMessageDeletes"

const mocks = vi.hoisted(() => ({
  deleteConversation: vi.fn(),
  memoryUpdated: vi.fn(),
}))
vi.mock("@/api/userContent", () => ({
  deleteConversation: mocks.deleteConversation,
}))
vi.mock("@/lib/memoryEvents", () => ({
  dispatchMemoryUpdated: mocks.memoryUpdated,
}))

const cancelTurn = vi.fn(async () => undefined)
let releaseHost: () => void = () => {}

// Flush the queued microtask that starts a pair delete and its awaited call.
const settle = async () => {
  for (let index = 0; index < 5; index++) await Promise.resolve()
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  resetMessageRenderKeys()
  resetPendingMessageDeletesForTesting()
  mocks.deleteConversation.mockResolvedValue({ success: true })
  loadPendingDeletesForAccount("user-a")
  releaseHost = setPendingDeleteHost({
    cancelTurn,
    currentScope: () => ({ agentID: "agent-1", graphID: "graph-a" }),
  })
})
afterEach(() => {
  releaseHost()
  vi.useRealTimers()
})

describe("pending message deletes", () => {
  it("recognises every client-only turn id", () => {
    expect(isUnsavedMessageId("sending-abc")).toBe(true)
    expect(isUnsavedMessageId("remote-turn")).toBe(true)
    expect(isUnsavedMessageId("pending-123")).toBe(true)
    expect(isUnsavedMessageId("2f2c-saved-pair")).toBe(false)
    expect(isUnsavedMessageId("")).toBe(false)
  })

  it("aborts a send before it persists: hides the row and cancels the turn once named", async () => {
    requestPendingMessageDelete("sending-cm1")
    expect(isMessagePendingDelete("sending-cm1")).toBe(true)
    // No turn id yet: nothing to cancel, nothing to delete.
    expect(cancelTurn).not.toHaveBeenCalled()

    // The acknowledgement renames the row to its queued turn.
    rememberMessageRenderKey("remote-turn-1", "sending-cm1")
    expect(isMessagePendingDelete("remote-turn-1")).toBe(true)
    expect(cancelTurn).toHaveBeenCalledExactlyOnceWith("turn-1", {
      agentID: "agent-1",
      graphID: "graph-a",
    })
    // A queued turn cancelled before it ran saves no pair: no delete request.
    await settle()
    expect(mocks.deleteConversation).not.toHaveBeenCalled()
    expect(isTurnPendingDelete("turn-1")).toBe(true)
  })

  it("deletes the saved pair when a running turn persists anyway", async () => {
    requestPendingMessageDelete("remote-turn-2", { kgID: "graph-b" })
    expect(cancelTurn).toHaveBeenCalledExactlyOnceWith("turn-2", {
      agentID: "agent-1",
      graphID: "graph-b",
    })

    // The stopped turn's pair lands; the rename is reported twice, as a cache
    // updater may run more than once.
    rememberMessageRenderKey("pair-2", "remote-turn-2")
    rememberMessageRenderKey("pair-2", "remote-turn-2")
    await settle()
    expect(mocks.deleteConversation).toHaveBeenCalledExactlyOnceWith(
      "pair-2",
      "graph-b"
    )
    expect(mocks.memoryUpdated).toHaveBeenCalledWith({
      memoryId: "pair-2",
      action: "deleted",
      kgID: "graph-b",
    })
    expect(isMessagePendingDelete("pair-2")).toBe(true)
  })

  it("deletes after persist on the legacy stream path", async () => {
    requestPendingMessageDelete("pending-99", { kgID: "" })
    expect(cancelTurn).not.toHaveBeenCalled()
    rememberMessageRenderKey("pair-99", "pending-99")
    await settle()
    expect(mocks.deleteConversation).toHaveBeenCalledExactlyOnceWith("pair-99")
  })

  it("keeps the row hidden from a refetch and a reload after delete", async () => {
    requestPendingMessageDelete("remote-turn-3")
    rememberMessageRenderKey("pair-3", "remote-turn-3")
    await settle()

    // A refetch or socket projection brings the saved pair back.
    const refetched = [{ id: "pair-0" }, { id: "pair-3" }, { id: "pair-4" }]
    expect(withoutPendingDeletes(refetched).map((row) => row.id)).toEqual([
      "pair-0",
      "pair-4",
    ])
    const untouched = [{ id: "pair-0" }]
    expect(withoutPendingDeletes(untouched)).toBe(untouched)

    // Reload: in-memory state and render keys are gone; storage is not.
    resetMessageRenderKeys()
    resetPendingMessageDeletesForTesting()
    expect(isMessagePendingDelete("pair-3")).toBe(false)
    loadPendingDeletesForAccount("user-a")
    expect(isMessagePendingDelete("pair-3")).toBe(true)
    expect(isMessagePendingDelete("remote-turn-3")).toBe(true)
    // The delete had completed, so the reload does not send it again.
    await settle()
    expect(mocks.deleteConversation).toHaveBeenCalledOnce()
  })

  it("retries a failed pair delete, and again after a reload", async () => {
    vi.useFakeTimers()
    mocks.deleteConversation.mockResolvedValue(new Error("offline"))
    requestPendingMessageDelete("remote-turn-5")
    rememberMessageRenderKey("pair-5", "remote-turn-5")
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.deleteConversation).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(mocks.deleteConversation).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.deleteConversation).toHaveBeenCalledTimes(4)

    resetPendingMessageDeletesForTesting()
    mocks.deleteConversation.mockResolvedValue({ success: true })
    loadPendingDeletesForAccount("user-a")
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.deleteConversation).toHaveBeenCalledTimes(5)
    expect(mocks.deleteConversation).toHaveBeenLastCalledWith(
      "pair-5",
      "graph-a"
    )
  })

  it("cancels a turn deleted before a canceller registered, once one does", () => {
    releaseHost()
    requestPendingMessageDelete("remote-turn-10", { kgID: "graph-a" })
    expect(cancelTurn).not.toHaveBeenCalled()
    releaseHost = setPendingDeleteHost({ cancelTurn })
    expect(cancelTurn).toHaveBeenCalledExactlyOnceWith("turn-10", {
      agentID: undefined,
      graphID: "graph-a",
    })
    // Registering again does not cancel twice.
    releaseHost = setPendingDeleteHost({ cancelTurn })
    expect(cancelTurn).toHaveBeenCalledOnce()
  })

  it("sends the cancel again after a reload until the turn has a saved pair", async () => {
    requestPendingMessageDelete("remote-turn-11")
    requestPendingMessageDelete("remote-turn-12")
    rememberMessageRenderKey("pair-12", "remote-turn-12")
    await settle()
    cancelTurn.mockClear()

    resetMessageRenderKeys()
    resetPendingMessageDeletesForTesting()
    releaseHost = setPendingDeleteHost({ cancelTurn })
    loadPendingDeletesForAccount("user-a")
    // turn-11 never reached a saved pair; turn-12 did and needs no cancel.
    expect(cancelTurn).toHaveBeenCalledExactlyOnceWith("turn-11", {
      agentID: "agent-1",
      graphID: "graph-a",
    })
  })

  it("deletes the saved pair when the turn saved before Delete was confirmed", async () => {
    // The confirmation was opened on `remote-turn-13`; the pair landed first.
    rememberMessageRenderKey("remote-turn-13", "sending-cm13")
    rememberMessageRenderKey("pair-13", "remote-turn-13")
    requestPendingMessageDelete("remote-turn-13", { kgID: "graph-a" })
    expect(isMessagePendingDelete("pair-13")).toBe(true)
    expect(isMessagePendingDelete("sending-cm13")).toBe(true)
    // Already saved: delete the pair, no cancel.
    expect(cancelTurn).not.toHaveBeenCalled()
    await settle()
    expect(mocks.deleteConversation).toHaveBeenCalledExactlyOnceWith(
      "pair-13",
      "graph-a"
    )
  })

  it("hides a failed send deleted before its acknowledgement", () => {
    requestPendingMessageDelete("sending-cm14")
    expect(isTurnPendingDelete("cm14")).toBe(true)
    expect(isTurnPendingDelete("cm15")).toBe(false)
  })

  it("never prunes a tombstone that still has work to do", async () => {
    const now = Date.now()
    requestPendingMessageDelete("remote-turn-old", { now })
    for (let index = 0; index < 120; index++) {
      requestPendingMessageDelete(`remote-turn-f${index}`, { now: now + index })
      rememberMessageRenderKey(`pair-f${index}`, `remote-turn-f${index}`)
    }
    await settle()
    requestPendingMessageDelete("remote-turn-new", { now: now + 500 })
    // The oldest tombstone never reached a pair, so it survives the cap.
    expect(isMessagePendingDelete("remote-turn-old")).toBe(true)
    // Finished ones beyond the cap are dropped, oldest first.
    expect(isMessagePendingDelete("pair-f0")).toBe(false)
    expect(isMessagePendingDelete("pair-f119")).toBe(true)
  })

  it("does not retry a failed delete after the account changed", async () => {
    vi.useFakeTimers()
    mocks.deleteConversation.mockResolvedValue(new Error("offline"))
    requestPendingMessageDelete("remote-turn-16")
    rememberMessageRenderKey("pair-16", "remote-turn-16")
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.deleteConversation).toHaveBeenCalledTimes(1)
    loadPendingDeletesForAccount("user-b")
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.deleteConversation).toHaveBeenCalledTimes(1)
  })

  it("reports a delete that failed every retry", async () => {
    vi.useFakeTimers()
    const onDeleteFailed = vi.fn()
    releaseHost = setPendingDeleteHost({ cancelTurn, onDeleteFailed })
    mocks.deleteConversation.mockResolvedValue(new Error("offline"))
    requestPendingMessageDelete("remote-turn-17")
    rememberMessageRenderKey("pair-17", "remote-turn-17")
    await vi.advanceTimersByTimeAsync(60_000)
    expect(onDeleteFailed).toHaveBeenCalledExactlyOnceWith("pair-17")
  })

  it("hides and deletes a pair saved while the app was closed, via its queue row", async () => {
    requestPendingMessageDelete("remote-turn-20", { kgID: "graph-a" })
    // Reload before the stopped pair landed: no rename will ever link it.
    resetMessageRenderKeys()
    resetPendingMessageDeletesForTesting()
    releaseHost = setPendingDeleteHost({ cancelTurn })
    loadPendingDeletesForAccount("user-a")
    expect(withoutPendingDeletes([{ id: "pair-20" }])).toHaveLength(1)

    // The queue snapshot names the pair the canceled turn saved.
    linkPendingDeleteTurn("turn-20", "pair-20", "cm20")
    expect(withoutPendingDeletes([{ id: "pair-20" }])).toHaveLength(0)
    await settle()
    expect(mocks.deleteConversation).toHaveBeenCalledExactlyOnceWith(
      "pair-20",
      "graph-a"
    )
    // A queue row for a turn nobody deleted links nothing.
    linkPendingDeleteTurn("turn-21", "pair-21")
    expect(isMessagePendingDelete("pair-21")).toBe(false)
  })

  it("links a turn deleted before its acknowledgement by clientMessageID", () => {
    requestPendingMessageDelete("sending-cm22")
    linkPendingDeleteTurn("turn-22", "pair-22", "cm22")
    expect(isMessagePendingDelete("pair-22")).toBe(true)
  })

  it("follows a rename chain recorded out of order", async () => {
    rememberMessageRenderKey("pair-23", "remote-turn-23")
    rememberMessageRenderKey("remote-turn-23", "sending-cm23")
    requestPendingMessageDelete("sending-cm23")
    expect(isMessagePendingDelete("pair-23")).toBe(true)
    await settle()
    expect(mocks.deleteConversation).toHaveBeenCalledOnce()
  })

  it("ignores malformed stored tombstones", () => {
    localStorage.setItem(
      "ditto:pending-message-deletes:user-c",
      JSON.stringify([
        { ids: [1], deleted: [], createdAt: Date.now() },
        { ids: ["remote-turn-24"], deleted: [], createdAt: Date.now() },
      ])
    )
    expect(() => loadPendingDeletesForAccount("user-c")).not.toThrow()
    expect(isMessagePendingDelete("remote-turn-24")).toBe(true)
  })

  it("never runs two deletes of one pair across an account round trip", async () => {
    let resolveFirst!: (value: unknown) => void
    mocks.deleteConversation.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFirst = resolve
      })
    )
    requestPendingMessageDelete("remote-turn-25")
    rememberMessageRenderKey("pair-25", "remote-turn-25")
    await settle()
    expect(mocks.deleteConversation).toHaveBeenCalledOnce()
    loadPendingDeletesForAccount("user-b")
    loadPendingDeletesForAccount("user-a")
    await settle()
    // The first request is still in flight: no second one.
    expect(mocks.deleteConversation).toHaveBeenCalledOnce()
    resolveFirst({ success: true })
    await settle()
    resetPendingMessageDeletesForTesting()
    loadPendingDeletesForAccount("user-a")
    await settle()
    // Recorded as done on the reloaded entry: nothing to retry.
    expect(mocks.deleteConversation).toHaveBeenCalledOnce()
  })

  it("retries a cancel that was rejected, on the next load", async () => {
    cancelTurn.mockRejectedValueOnce(new Error("offline"))
    requestPendingMessageDelete("remote-turn-26")
    await settle()
    expect(cancelTurn).toHaveBeenCalledOnce()
    loadPendingDeletesForAccount("user-b")
    loadPendingDeletesForAccount("user-a")
    expect(cancelTurn).toHaveBeenCalledTimes(2)
  })

  it("never shows one account's tombstones to another", () => {
    requestPendingMessageDelete("remote-turn-6")
    loadPendingDeletesForAccount("user-b")
    expect(isMessagePendingDelete("remote-turn-6")).toBe(false)
    loadPendingDeletesForAccount("user-a")
    expect(isMessagePendingDelete("remote-turn-6")).toBe(true)
  })

  it("forgets tombstones after a day", () => {
    const now = Date.now()
    requestPendingMessageDelete("remote-turn-7", { now })
    resetPendingMessageDeletesForTesting()
    loadPendingDeletesForAccount("user-a", now + 25 * 60 * 60 * 1000)
    expect(isMessagePendingDelete("remote-turn-7")).toBe(false)
  })

  it("leaves rows nobody deleted alone when renamed", () => {
    rememberMessageRenderKey("remote-turn-8", "sending-cm8")
    rememberMessageRenderKey("pair-8", "remote-turn-8")
    expect(isMessagePendingDelete("pair-8")).toBe(false)
    expect(cancelTurn).not.toHaveBeenCalled()
  })
})

describe("deleted saved pairs", () => {
  it("hides a deleted pair across reloads without deleting it again", async () => {
    rememberDeletedMessage("pair-gone")
    expect(isMessagePendingDelete("pair-gone")).toBe(true)
    expect(
      withoutPendingDeletes([{ id: "pair-gone" }, { id: "pair-kept" }])
    ).toEqual([{ id: "pair-kept" }])

    // A reload reads the tombstone back; it is already deleted, so nothing
    // is sent to the server.
    resetPendingMessageDeletesForTesting()
    loadPendingDeletesForAccount("user-a")
    await settle()
    expect(isMessagePendingDelete("pair-gone")).toBe(true)
    expect(mocks.deleteConversation).not.toHaveBeenCalled()

    // Another account never sees it.
    loadPendingDeletesForAccount("user-b")
    expect(isMessagePendingDelete("pair-gone")).toBe(false)
  })

  it("ignores client-only ids and pairs it already tracks", () => {
    rememberDeletedMessage("remote-turn")
    expect(isMessagePendingDelete("remote-turn")).toBe(false)
    rememberDeletedMessage("pair-twice")
    rememberDeletedMessage("pair-twice")
    expect(
      JSON.parse(
        localStorage.getItem("ditto:pending-message-deletes:user-a") ?? "[]"
      )
    ).toHaveLength(1)
  })

  it("records a confirmed delete on a tombstone whose own delete gave up", async () => {
    vi.useFakeTimers()
    mocks.deleteConversation.mockResolvedValue(new Error("offline"))
    requestPendingMessageDelete("remote-turn-30")
    rememberMessageRenderKey("pair-30", "remote-turn-30")
    await vi.advanceTimersByTimeAsync(60_000)
    const attempts = mocks.deleteConversation.mock.calls.length

    // The user deletes the pair another way and the server confirms it.
    rememberDeletedMessage("pair-30")
    resetPendingMessageDeletesForTesting()
    loadPendingDeletesForAccount("user-a")
    await vi.advanceTimersByTimeAsync(60_000)
    expect(isMessagePendingDelete("pair-30")).toBe(true)
    expect(mocks.deleteConversation).toHaveBeenCalledTimes(attempts)
  })

  it("stops retrying a pair once another delete confirmed it", async () => {
    vi.useFakeTimers()
    mocks.deleteConversation.mockResolvedValue(new Error("offline"))
    requestPendingMessageDelete("remote-turn-31")
    rememberMessageRenderKey("pair-31", "remote-turn-31")
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.deleteConversation).toHaveBeenCalledTimes(1)

    rememberDeletedMessage("pair-31")
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.deleteConversation).toHaveBeenCalledTimes(1)
  })

  it("keeps a just-confirmed delete when the cap is full of pending work", () => {
    const now = Date.now()
    // 100 rows deleted while saving whose turns never reached a pair.
    for (let index = 0; index < 100; index++)
      requestPendingMessageDelete(`remote-turn-p${index}`, { now: now + index })
    rememberDeletedMessage("pair-confirmed", { now: now + 200 })
    expect(isMessagePendingDelete("pair-confirmed")).toBe(true)
    expect(isMessagePendingDelete("remote-turn-p0")).toBe(true)
  })

  it("expires with the other tombstones", () => {
    const now = Date.now()
    rememberDeletedMessage("pair-old", { now: now - 25 * 60 * 60 * 1000 })
    resetPendingMessageDeletesForTesting()
    loadPendingDeletesForAccount("user-a", now)
    expect(isMessagePendingDelete("pair-old")).toBe(false)
  })
})
