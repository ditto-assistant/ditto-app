import { flush } from "solid-js"
import { createRoot } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  getNotification,
  getNotificationIds,
  notificationList,
  notificationPeek,
  notificationPeekQueue,
  resetNotificationsForTest,
  setNotificationScope,
} from "@/components/notifications/notificationList"
import {
  isMessagePendingDelete,
  resetPendingMessageDeletesForTesting,
  setPendingDeleteHost,
} from "@/lib/pendingMessageDeletes"
import { DittoHTTPError } from "@/types/errors"
import { createMemoryDeletion } from "./useMemoryDeletion"

vi.unmock("@/lib/toast")
const mocks = vi.hoisted(() => ({
  deleteConversation: vi.fn(),
  memoryUpdated: vi.fn(),
  confirm: vi.fn(),
  isMessageGone: vi.fn(async (..._args: unknown[]) => false),
  user: { uid: "deletion-test" } as { uid: string } | null,
}))
vi.mock("@/api/userContent", () => ({
  deleteConversation: mocks.deleteConversation,
}))
vi.mock("@/lib/goneMessage", () => ({ isMessageGone: mocks.isMessageGone }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.user }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: mocks.confirm }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/lib/memoryEvents", () => ({
  dispatchMemoryUpdated: mocks.memoryUpdated,
}))

let dispose: (() => void) | undefined
const deletion = () =>
  createRoot((cleanup) => {
    dispose = cleanup
    return createMemoryDeletion()
  })

beforeEach(() => {
  vi.clearAllMocks()
  resetPendingMessageDeletesForTesting()
  mocks.user = { uid: "deletion-test" }
  localStorage.clear()
  resetNotificationsForTest()
  setNotificationScope("deletion-test")
  vi.useFakeTimers()
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  dispose?.()
  dispose = undefined
  resetNotificationsForTest()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe("memory deletion feedback", () => {
  it("replaces the pending notice with an error when the delete request rejects", async () => {
    let reject!: (error: Error) => void
    mocks.deleteConversation.mockReturnValueOnce(
      new Promise((_resolve, fail) => {
        reject = fail
      })
    )
    const onError = vi.fn()
    const onSuccess = vi.fn()
    const pending = deletion().deleteMemory("saved-memory", {
      kgID: "graph-a",
      onError,
      onSuccess,
    })
    flush()
    const id = notificationPeek()?.id
    expect(id).toBeDefined()
    flush()
    expect(notificationPeek()).toMatchObject({
      title: "Deleting memory...",
      feedback: { status: "loading", duration: Infinity },
    })
    vi.advanceTimersByTime(60_000)
    flush()
    expect(notificationPeek()?.id).toBe(id)

    const error = new Error("The delete request failed")
    reject(error)
    await pending

    flush()
    expect(mocks.deleteConversation).toHaveBeenCalledWith(
      "saved-memory",
      "graph-a"
    )
    flush()
    expect(onError).toHaveBeenCalledExactlyOnceWith(error)
    flush()
    expect(onSuccess).not.toHaveBeenCalled()
    flush()
    expect(mocks.memoryUpdated).not.toHaveBeenCalled()
    flush()
    expect(notificationPeekQueue()).toEqual([id])
    flush()
    expect(notificationList()).toHaveLength(0)
    flush()
    expect(notificationPeek()).toMatchObject({
      id,
      title: "Failed to delete memory",
      feedback: { status: "error", duration: 8000, retention: "transient" },
    })
    vi.advanceTimersByTime(8000)
    flush()
    expect(notificationPeek()).toBeUndefined()
    flush()
    expect(notificationList()).toHaveLength(0)
  })

  it("does not start a delete or loading notice without auth or an id", async () => {
    const memory = deletion()
    await memory.deleteMemory("")
    mocks.user = null
    await memory.deleteMemory("saved-memory")
    flush()
    expect(mocks.deleteConversation).not.toHaveBeenCalled()
    flush()
    expect(notificationPeekQueue()).toEqual([])
  })

  // ditto-app#4064: a message still saving used to be refused with "try
  // again in a moment". It is now hidden, its turn cancelled, and its pair
  // deleted once saved (pendingMessageDeletes).
  it("deletes a message that is still saving instead of refusing it", async () => {
    const cancelTurn = vi.fn(async () => undefined)
    const releaseHost = setPendingDeleteHost({ cancelTurn })
    const onError = vi.fn()
    const onSuccess = vi.fn()
    await deletion().deleteMemory("remote-turn-1", {
      kgID: "graph-a",
      onError,
      onSuccess,
    })
    flush()
    expect(mocks.deleteConversation).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
    expect(onSuccess).toHaveBeenCalledExactlyOnceWith("remote-turn-1")
    expect(isMessagePendingDelete("remote-turn-1")).toBe(true)
    expect(cancelTurn).toHaveBeenCalledExactlyOnceWith("turn-1", {
      agentID: undefined,
      graphID: "graph-a",
    })
    expect(notificationPeek()).toMatchObject({
      title: "Message deleted. It won't be saved.",
      feedback: { status: "success" },
    })
    releaseHost()
  })

  it("asks for confirmation before deleting a message that is still saving", () => {
    deletion().confirmMemoryDeletion("remote-turn-9")
    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(isMessagePendingDelete("remote-turn-9")).toBe(false)
  })

  // A menu item's tap handler runs with no reactive owner. Building the
  // confirmation's JSX there made <T> read context and create a memo without
  // one: production Solid throws NoOwnerError, so on the Android PWA Delete
  // buzzed and then nothing opened. Dev Solid only warns, which is why the
  // simulator never showed it — the warning is the signal this test reads.
  it("asks for confirmation from an ownerless event handler", () => {
    const memory = deletion()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    memory.confirmMemoryDeletion("saved-memory", { kgID: "graph-a" })
    const ownerless = warn.mock.calls.filter((args) =>
      args.some((arg) => String(arg).includes("NO_OWNER"))
    )
    expect(ownerless).toEqual([])
    expect(mocks.confirm).toHaveBeenCalledOnce()
  })

  it("names what was deleted, without ids or cleanup details", async () => {
    mocks.deleteConversation.mockResolvedValue({
      success: true,
      cleanupStats: {
        firestoreDeleted: true,
        kgPairDeleted: true,
        subjectsOrphaned: 2,
        orphanPairsCleaned: 1,
      },
    })
    const memory = deletion()
    for (const [kind, title, done] of [
      ["message", "Delete message?", "Message deleted"],
      ["memory", "Delete memory?", "Memory deleted"],
    ] as const) {
      memory.confirmMemoryDeletion("saved-memory", { kind })
      const dialog = mocks.confirm.mock.lastCall![0]
      expect(dialog.title).toBe(title)
      expect(dialog.content).toContain(kind)
      expect(dialog.content).not.toMatch(/saved-memory|orphaned|index/)
      await dialog.onConfirm()
      flush()
      expect(notificationPeek()?.title).toBe(done)
      resetNotificationsForTest()
      setNotificationScope("deletion-test")
    }
  })

  it("says the message could not be deleted when that fails", async () => {
    mocks.deleteConversation.mockRejectedValueOnce(new Error("offline"))
    await deletion().deleteMemory("saved-memory", { kind: "message" })
    flush()
    expect(notificationPeek()?.title).toBe("Failed to delete message")

    // A refusal keeps the server's own words out of the notice.
    mocks.deleteConversation.mockResolvedValueOnce(new Error("pgx: no rows"))
    await deletion().deleteMemory("saved-memory", { kind: "message" })
    flush()
    const notice = notificationPeek()
    expect(notice?.title).toBe("Failed to delete message")
    // Nothing is left saying that it is still being deleted.
    expect(
      getNotificationIds().filter(
        (id) => getNotification(id)?.feedback?.status === "loading"
      )
    ).toEqual([])
    expect(JSON.stringify(notice)).not.toContain("pgx")
  })

  it.each([
    [true, "Message deleted"],
    [false, "Failed to delete message"],
  ])(
    "counts a message deleted elsewhere as deleted only if it is gone: %s",
    async (gone, title) => {
      const error = new DittoHTTPError(404, "HTTP 404: memory not found")
      mocks.deleteConversation.mockResolvedValueOnce(error)
      mocks.isMessageGone.mockResolvedValueOnce(gone)
      const onSuccess = vi.fn()
      const options = {
        kind: "message" as const,
        kgID: "graph-a",
        sessionID: "thread-a",
        onSuccess,
      }
      await deletion().deleteMemory("saved-memory", options)
      flush()
      expect(mocks.isMessageGone).toHaveBeenCalledWith(
        error,
        "saved-memory",
        options
      )
      expect(notificationPeek()?.title).toBe(title)
      expect(onSuccess).toHaveBeenCalledTimes(gone ? 1 : 0)
      expect(mocks.memoryUpdated).toHaveBeenCalledTimes(gone ? 1 : 0)
    }
  )
})
