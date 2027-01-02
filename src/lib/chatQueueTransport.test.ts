import type { User } from "firebase/auth"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  beginSharedAgentsLoading,
  finishSharedAgentsLoading,
  setSharedAgentsRegistry,
} from "@/api/agentShares"
import {
  cancelChatQueueMessage,
  type ChatQueueSocketAck,
  enqueueChatQueueMessage,
  retryChatQueueMessage,
} from "./chatQueueTransport"
import { cancelChatMessageREST, enqueueChatMessageREST } from "@/api/chatSocket"

vi.mock("@/api/chatSocket", () => {
  const restEvent = (overrides: Record<string, unknown> = {}) => ({
    type: "message",
    id: "row-1",
    messageID: "row-1",
    status: "queued",
    agentID: "main",
    role: "user",
    content: "queued",
    ...overrides,
  })

  return {
    CHAT_COMMAND_CAPABILITY: "chat_commands_v2",
    CHAT_FAILED_TURN_RETRY_CAPABILITY: "failed_turn_retry_v1",
    chatCommandResult: (event: { data?: unknown }) => event.data ?? null,
    enqueueChatMessageREST: vi.fn(async () => restEvent()),
    cancelChatMessageREST: vi.fn(async () => restEvent({ status: "canceled" })),
  }
})

function makeAck(): ChatQueueSocketAck {
  return {
    promise: Promise.resolve(),
    cancel: vi.fn(),
  }
}

function makeClient(status: "open" | "degraded" = "open") {
  return {
    connect: vi.fn(),
    close: vi.fn(),
    status: () => status,
    onStatus: vi.fn(() => vi.fn()),
    onCapabilities: vi.fn(() => vi.fn()),
    capabilities: vi.fn(() => []),
    supports: vi.fn((_capability: string) => false),
    onEvent: vi.fn(() => vi.fn()),
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
    subscribedTopics: vi.fn(() => []),
    lastEventID: vi.fn(() => ""),
    executeCommand: vi.fn(),
    enqueue: vi.fn(() => true),
    sendStatus: vi.fn(() => true),
    sendDraftEmote: vi.fn(() => false),
  }
}

const signedIn = vi.hoisted(() => ({ uid: "u1" }))
vi.mock("@/lib/firebase", () => ({
  getActiveAuth: () => ({ currentUser: { uid: signedIn.uid } }),
}))
const sender = { uid: "u1" } as User

describe("chatQueueTransport", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    signedIn.uid = "u1"
  })

  it("uses REST for native enqueue even when the socket is open", async () => {
    const client = makeClient("open")
    const waitForSocketAck = vi.fn(() => makeAck())

    const result = await enqueueChatQueueMessage({
      client,
      user: sender,
      topic: "thread:u1\u0000main",
      agentID: "main",
      graphID: "",
      allowRestFallback: true,
      waitForSocketAck,
      input: {
        clientMessageID: "cm-1",
        content: "hello",
      },
    })

    expect(result.transport).toBe("rest")
    expect(client.enqueue).not.toHaveBeenCalled()
    expect(waitForSocketAck).not.toHaveBeenCalled()
    expect(enqueueChatMessageREST).toHaveBeenCalledWith(
      "main",
      {
        clientMessageID: "cm-1",
        content: "hello",
      },
      "",
      undefined,
      sender
    )
  })

  it("uses REST for native fallback when the socket is degraded", async () => {
    const client = makeClient("degraded")

    const result = await enqueueChatQueueMessage({
      client,
      user: sender,
      topic: "thread:u1\u0000main",
      agentID: "main",
      graphID: "app_company_owner",
      allowRestFallback: true,
      waitForSocketAck: vi.fn(() => makeAck()),
      input: {
        clientMessageID: "cm-1",
        content: "hello",
      },
    })

    expect(result.transport).toBe("rest")
    expect(client.enqueue).not.toHaveBeenCalled()
    expect(enqueueChatMessageREST).toHaveBeenCalledWith(
      "main",
      {
        clientMessageID: "cm-1",
        content: "hello",
      },
      "app_company_owner",
      undefined,
      sender
    )
  })

  it("does not create a native socket ack that could later reject after REST succeeds", async () => {
    const client = makeClient("open")
    client.enqueue.mockReturnValueOnce(false)
    const ack = makeAck()
    const waitForSocketAck = vi.fn(() => ack)

    const result = await enqueueChatQueueMessage({
      client,
      user: sender,
      topic: "thread:u1\u0000main",
      agentID: "main",
      graphID: "",
      allowRestFallback: true,
      waitForSocketAck,
      input: {
        clientMessageID: "cm-1",
        content: "hello",
      },
    })

    expect(result.transport).toBe("rest")
    expect(client.enqueue).not.toHaveBeenCalled()
    expect(waitForSocketAck).not.toHaveBeenCalled()
    expect(ack.cancel).not.toHaveBeenCalled()
    expect(enqueueChatMessageREST).toHaveBeenCalled()
  })

  it("keeps web socket buffering behavior when REST fallback is disabled", async () => {
    const client = makeClient("degraded")

    const result = await enqueueChatQueueMessage({
      client,
      user: sender,
      topic: "thread:u1\u0000main",
      agentID: "main",
      graphID: "",
      allowRestFallback: false,
      waitForSocketAck: vi.fn(() => makeAck()),
      input: {
        clientMessageID: "cm-1",
        content: "hello",
      },
    })

    expect(result.transport).toBe("socket")
    expect(client.enqueue).toHaveBeenCalled()
    expect(enqueueChatMessageREST).not.toHaveBeenCalled()
  })

  it("uses REST fallback for cancel when native socket is unavailable", async () => {
    const common = {
      client: null,
      user: sender,
      topic: "thread:u1\u0000main",
      agentID: "main",
      graphID: "app_company_owner",
      messageID: "row-1",
      allowRestFallback: true,
    }

    await cancelChatQueueMessage(common)

    expect(cancelChatMessageREST).toHaveBeenCalledWith(
      "main",
      "row-1",
      "app_company_owner",
      undefined,
      sender
    )
  })

  it("retries the original saved turn through the command protocol", async () => {
    const client = makeClient("degraded")
    client.supports.mockImplementation(
      (capability) =>
        capability === "chat_commands_v2" ||
        capability === "failed_turn_retry_v1"
    )
    client.executeCommand.mockResolvedValue({
      type: "command.ack",
      data: {
        turnID: "row-failed",
        messageID: "row-failed",
        disposition: "starting",
        message: {
          type: "message",
          id: "row-failed",
          messageID: "row-failed",
          status: "queued",
          agentID: "main",
          role: "user",
          content: "saved prompt",
        },
      },
    })

    const result = await retryChatQueueMessage({
      client,
      user: sender,
      topic: "thread:u1\u0000main",
      agentID: "main",
      graphID: "graph-1",
      messageID: "row-failed",
      allowRestFallback: true,
    })

    expect(result.transport).toBe("rest")
    expect(result.event).toEqual(
      expect.objectContaining({ id: "row-failed", status: "queued" })
    )
    expect(client.executeCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "turn.retry",
        target: { graphID: "graph-1", threadID: "main" },
        payload: { turnID: "row-failed" },
      })
    )
  })

  afterEach(() => {
    finishSharedAgentsLoading()
    setSharedAgentsRegistry([])
  })

  it("includes agentOwner on v2 chat commands for shared personal agents without kg", async () => {
    setSharedAgentsRegistry([
      {
        id: "shared-agent-1",
        ownerUid: "owner-uid-1",
        ownerHandle: "alice",
        ownerName: "Alice",
        name: "Helper",
        status: "active",
        mainThreadId: "shared-agent-1",
        shareId: "share-1",
        role: "editor",
        ownerAccountAnswers: false,
        metadata: {},
        sharedAt: "",
        createdAt: "",
        updatedAt: "",
      },
    ])
    const client = makeClient("open")
    client.supports.mockImplementation(
      (capability) =>
        capability === "chat_commands_v2" ||
        capability === "failed_turn_retry_v1"
    )
    client.executeCommand.mockResolvedValue({
      type: "command.ack",
      data: {
        turnID: "turn-shared-1",
        messageID: "turn-shared-1",
        disposition: "starting",
        message: {
          type: "message",
          id: "turn-shared-1",
          messageID: "turn-shared-1",
          status: "queued",
          agentID: "shared-agent-1",
          role: "user",
          content: "hi shared",
        },
      },
    })

    await enqueueChatQueueMessage({
      client,
      user: sender,
      topic: "thread:owner-uid-1\u0000shared-agent-1",
      agentID: "shared-agent-1",
      graphID: "",
      allowRestFallback: false,
      waitForSocketAck: vi.fn(() => makeAck()),
      input: { clientMessageID: "cm-shared-1", content: "hi shared" },
    })

    expect(client.executeCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "turn.submit",
        target: {
          graphID: "",
          threadID: "shared-agent-1",
          agentOwner: "owner-uid-1",
        },
      })
    )

    // Never attach agentOwner when a workspace graphID is active.
    client.executeCommand.mockClear()
    await enqueueChatQueueMessage({
      client,
      user: sender,
      topic: "thread:storage\u0000shared-agent-1",
      agentID: "shared-agent-1",
      graphID: "app_space_owner",
      allowRestFallback: false,
      waitForSocketAck: vi.fn(() => makeAck()),
      input: { clientMessageID: "cm-space-1", content: "hi space" },
    })
    expect(client.executeCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        target: {
          graphID: "app_space_owner",
          threadID: "shared-agent-1",
        },
      })
    )
  })

  it("sends nothing when the account changes while it waits", async () => {
    const client = makeClient("open")
    client.supports.mockReturnValue(true)
    const loaded = beginSharedAgentsLoading()
    const done = cancelChatQueueMessage({
      client,
      user: sender,
      topic: "thread:u1\u0000thread-1",
      agentID: "thread-1",
      graphID: "",
      messageID: "turn-1",
      allowRestFallback: true,
    })
    signedIn.uid = "u2"
    loaded()
    await expect(done).rejects.toMatchObject({ name: "AbortError" })
    expect(client.executeCommand).not.toHaveBeenCalled()
  })

  it("runs nothing that nobody started", async () => {
    const target = {
      client: null,
      user: null,
      topic: "",
      agentID: "main",
      graphID: "",
      allowRestFallback: true,
    }
    await expect(
      cancelChatQueueMessage({ ...target, messageID: "turn-1" })
    ).rejects.toMatchObject({ name: "AbortError" })
    await expect(
      enqueueChatQueueMessage({
        ...target,
        waitForSocketAck: vi.fn(() => makeAck()),
        input: { clientMessageID: "c", content: "hi" },
      })
    ).rejects.toMatchObject({ name: "AbortError" })
    expect(cancelChatMessageREST).not.toHaveBeenCalled()
    expect(enqueueChatMessageREST).not.toHaveBeenCalled()
  })

  it.each([
    ["nobody", null],
    ["an account that left", { uid: "u9" } as User],
  ])("sends no command started by %s over the socket", async (_who, user) => {
    const client = makeClient("open")
    client.supports.mockReturnValue(true)
    const target = {
      client,
      user,
      topic: "",
      agentID: "main",
      graphID: "",
      messageID: "turn-1",
      allowRestFallback: true,
    }
    for (const send of [
      () => cancelChatQueueMessage(target),
      () => retryChatQueueMessage(target),
      () =>
        enqueueChatQueueMessage({
          ...target,
          waitForSocketAck: vi.fn(() => makeAck()),
          input: { clientMessageID: "c", content: "hi" },
        }),
    ])
      await expect(send()).rejects.toMatchObject({ name: "AbortError" })
    expect(client.executeCommand).not.toHaveBeenCalled()
  })

  it("names the account that started it on the REST path", async () => {
    const target = {
      client: null,
      user: sender,
      topic: "",
      agentID: "main",
      graphID: "",
      allowRestFallback: true,
    }
    await cancelChatQueueMessage({ ...target, messageID: "turn-1" })
    await enqueueChatQueueMessage({
      ...target,
      waitForSocketAck: vi.fn(() => makeAck()),
      input: { clientMessageID: "c", content: "hi" },
    })
    expect(vi.mocked(cancelChatMessageREST).mock.calls[0].at(-1)).toBe(sender)
    expect(vi.mocked(enqueueChatMessageREST).mock.calls[0].at(-1)).toBe(sender)
  })

  it("waits for the shared-agents registry when loading before sending cancel/retry commands", async () => {
    const client = makeClient("open")
    client.supports.mockImplementation(
      (capability) =>
        capability === "chat_commands_v2" ||
        capability === "failed_turn_retry_v1"
    )
    client.executeCommand.mockResolvedValue({
      type: "command.ack",
      data: {
        turnID: "turn-shared-2",
        messageID: "turn-shared-2",
        disposition: "canceled",
        message: {
          type: "message",
          id: "turn-shared-2",
          messageID: "turn-shared-2",
          status: "canceled",
          agentID: "shared-agent-loading",
          role: "user",
          content: "hi",
        },
      },
    })

    const release = beginSharedAgentsLoading()
    const cancelPromise = cancelChatQueueMessage({
      client,
      user: sender,
      topic: "thread:owner-uid-2\u0000shared-agent-loading",
      agentID: "shared-agent-loading",
      graphID: "",
      messageID: "turn-shared-2",
      allowRestFallback: false,
    })

    // Must not dispatch before the shared-agents registry resolves.
    await Promise.resolve()
    expect(client.executeCommand).not.toHaveBeenCalled()

    setSharedAgentsRegistry([
      {
        id: "shared-agent-loading",
        ownerUid: "owner-uid-2",
        ownerHandle: "alice",
        ownerName: "Alice",
        name: "Helper",
        status: "active",
        mainThreadId: "shared-agent-loading",
        shareId: "share-2",
        role: "editor",
        ownerAccountAnswers: false,
        metadata: {},
        sharedAt: "",
        createdAt: "",
        updatedAt: "",
      },
    ])
    release()

    await cancelPromise
    expect(client.executeCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "turn.cancel",
        target: {
          graphID: "",
          threadID: "shared-agent-loading",
          agentOwner: "owner-uid-2",
        },
      })
    )
  })
})
