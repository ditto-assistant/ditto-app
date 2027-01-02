import { QueryClient } from "@tanstack/solid-query"
import type { User } from "firebase/auth"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatSocketEvent } from "@/api/chatSocket"
import { chatQueueKey, type ChatQueueState } from "./chatSocketBridge"
import { dismissFailedTurn } from "./dismissFailedTurn"

const cancel = vi.hoisted(() => vi.fn())
vi.mock("@/api/chatSocket", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/chatSocket")>()),
  cancelChatMessageREST: cancel,
}))

const user = { uid: "user-a" } as User
const queue = (): ChatQueueState => ({
  agentID: "thread-1",
  agentTitle: "",
  queuedCount: 0,
  runningCount: 0,
  lastActivityAt: "",
  items: [{ id: "turn-1", messageID: "turn-1" } as ChatSocketEvent],
})

describe("dismissFailedTurn", () => {
  const client = new QueryClient()
  const discardCommandMessage = vi.fn()
  const dismiss = () =>
    dismissFailedTurn({
      user,
      threadID: "thread-1",
      graphID: "kg",
      agentID: "thread-1",
      messageID: "turn-1",
      queryClient: client,
      conversation: { discardCommandMessage },
    })
  const key = (uid: string) => chatQueueKey(uid, "kg", "thread-1")

  beforeEach(() => {
    client.clear()
    discardCommandMessage.mockClear()
    cancel.mockReset().mockResolvedValue(undefined)
  })

  it("tidies the chat and queue of the account that dismissed it", async () => {
    for (const uid of ["user-a", "user-b"])
      client.setQueryData(key(uid), queue())
    await dismiss()
    expect(cancel).toHaveBeenCalledWith(
      "thread-1",
      "turn-1",
      "kg",
      undefined,
      user
    )
    expect(discardCommandMessage).toHaveBeenCalledExactlyOnceWith(
      "thread-1",
      "kg",
      "turn-1",
      "user-a"
    )
    const items = (uid: string) =>
      client.getQueryData<ChatQueueState>(key(uid))?.items.length
    expect(items("user-a")).toBe(0)
    expect(items("user-b")).toBe(1)
  })

  it("stores nothing for an account removed meanwhile", async () => {
    await dismiss()
    expect(client.getQueryCache().findAll()).toHaveLength(0)
  })

  it("leaves the turn in place when the request fails", async () => {
    client.setQueryData(key("user-a"), queue())
    cancel.mockRejectedValue(new Error("offline"))
    await expect(dismiss()).rejects.toThrow("offline")
    expect(discardCommandMessage).not.toHaveBeenCalled()
    expect(
      client.getQueryData<ChatQueueState>(key("user-a"))?.items
    ).toHaveLength(1)
  })
})
