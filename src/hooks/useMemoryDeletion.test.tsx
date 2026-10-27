import { flush } from "solid-js"
import { createRoot } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  resetV2NotificationsForTest,
  setV2NotificationScope,
  v2NotificationPeek,
  v2NotificationPeekQueue,
  v2Notifications,
} from "@/components/v2/v2Notifications"
import { createMemoryDeletion } from "./useMemoryDeletion"

vi.unmock("@/lib/toast")
const mocks = vi.hoisted(() => ({
  deleteConversation: vi.fn(),
  memoryUpdated: vi.fn(),
  confirm: vi.fn(),
  user: { uid: "deletion-test" } as { uid: string } | null,
}))
vi.mock("@/api/userContent", () => ({
  deleteConversation: mocks.deleteConversation,
}))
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
  mocks.user = { uid: "deletion-test" }
  localStorage.clear()
  resetV2NotificationsForTest()
  setV2NotificationScope("deletion-test")
  vi.useFakeTimers()
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  dispose?.()
  dispose = undefined
  resetV2NotificationsForTest()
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
    const id = v2NotificationPeek()?.id
    expect(id).toBeDefined()
    flush()
    expect(v2NotificationPeek()).toMatchObject({
      title: "Deleting memory...",
      feedback: { status: "loading", duration: Infinity },
    })
    vi.advanceTimersByTime(60_000)
    flush()
    expect(v2NotificationPeek()?.id).toBe(id)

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
    expect(v2NotificationPeekQueue()).toEqual([id])
    flush()
    expect(v2Notifications()).toHaveLength(1)
    flush()
    expect(v2NotificationPeek()).toMatchObject({
      id,
      title: "Failed to delete memory",
      feedback: { status: "error", duration: 8000 },
    })
    vi.advanceTimersByTime(8000)
    flush()
    expect(v2NotificationPeek()).toBeUndefined()
    flush()
    expect(v2Notifications()[0].feedback?.status).toBe("error")
  })

  it("does not start a delete or loading notice without auth or an id", async () => {
    const memory = deletion()
    await memory.deleteMemory("")
    mocks.user = null
    await memory.deleteMemory("saved-memory")
    flush()
    expect(mocks.deleteConversation).not.toHaveBeenCalled()
    flush()
    expect(v2NotificationPeekQueue()).toEqual([])
  })

  it("keeps unsaved placeholder messages out of the deletion request", async () => {
    const onError = vi.fn()
    await deletion().deleteMemory("pending-123", { onError })
    flush()
    expect(mocks.deleteConversation).not.toHaveBeenCalled()
    flush()
    expect(onError).toHaveBeenCalledOnce()
    flush()
    expect(v2Notifications()).toHaveLength(1)
    flush()
    expect(v2NotificationPeek()).toMatchObject({
      title:
        "This message is still saving — try deleting it again in a moment.",
      feedback: { status: "error" },
    })
  })
})
