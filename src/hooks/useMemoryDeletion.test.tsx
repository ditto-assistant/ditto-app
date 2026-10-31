import { flush } from "solid-js"
import { createRoot } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  notificationList,
  notificationPeek,
  notificationPeekQueue,
  resetNotificationsForTest,
  setNotificationScope,
} from "@/components/notifications/notificationList"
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
    expect(notificationList()).toHaveLength(1)
    flush()
    expect(notificationPeek()).toMatchObject({
      id,
      title: "Failed to delete memory",
      feedback: { status: "error", duration: 8000 },
    })
    vi.advanceTimersByTime(8000)
    flush()
    expect(notificationPeek()).toBeUndefined()
    flush()
    expect(notificationList()[0].feedback?.status).toBe("error")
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

  it("keeps unsaved placeholder messages out of the deletion request", async () => {
    const onError = vi.fn()
    await deletion().deleteMemory("pending-123", { onError })
    flush()
    expect(mocks.deleteConversation).not.toHaveBeenCalled()
    flush()
    expect(onError).toHaveBeenCalledOnce()
    flush()
    expect(notificationList()).toHaveLength(1)
    flush()
    expect(notificationPeek()).toMatchObject({
      title:
        "This message is still saving — try deleting it again in a moment.",
      feedback: { status: "error" },
    })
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

    // The provider renders the content under its own owner.
    const { content } = mocks.confirm.mock.calls[0][0] as {
      content: () => unknown
    }
    const host = document.createElement("div")
    createRoot((cleanup) => {
      for (const node of [content()].flat(Infinity)) {
        if (node instanceof Node) host.append(node)
      }
      flush()
      cleanup()
    })
    expect(host.textContent).toContain("saved-memory")
  })
})
