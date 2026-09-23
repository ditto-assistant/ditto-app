import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  cancelChatQueueMessage,
  type ChatQueueSocketAck,
  claimChatQueueMessage,
  editChatQueueMessage,
  enqueueChatQueueMessage,
  pauseChatQueue,
  reorderChatQueueMessage,
  retryChatQueueMessage,
  steerChatQueueMessage,
  steerInlineChatQueueMessage,
} from "./chatQueueTransport"
import {
  cancelChatMessageREST,
  claimChatMessageREST,
  editQueuedChatMessageREST,
  enqueueChatMessageREST,
  steerChatMessageREST,
} from "@/api/chatSocket"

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
    CHAT_QUEUE_REORDER_CAPABILITY: "queue_reorder_v1",
    CHAT_QUEUE_STEER_CAPABILITY: "queue_steer_inline_v1",
    chatCommandResult: (event: { data?: unknown }) => event.data ?? null,
    enqueueChatMessageREST: vi.fn(async () => restEvent()),
    editQueuedChatMessageREST: vi.fn(async () => restEvent()),
    cancelChatMessageREST: vi.fn(async () => restEvent({ status: "canceled" })),
    claimChatMessageREST: vi.fn(async () => restEvent({ status: "running" })),
    steerChatMessageREST: vi.fn(async () => restEvent({ status: "running" })),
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
    claim: vi.fn(() => true),
    update: vi.fn(() => true),
    sendStatus: vi.fn(() => true),
    steer: vi.fn(() => true),
  }
}

describe("chatQueueTransport", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("uses REST for native enqueue even when the socket is open", async () => {
    const client = makeClient("open")
    const waitForSocketAck = vi.fn(() => makeAck())

    const result = await enqueueChatQueueMessage({
      client,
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
      ""
    )
  })

  it("uses REST for native fallback when the socket is degraded", async () => {
    const client = makeClient("degraded")

    const result = await enqueueChatQueueMessage({
      client,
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
      "app_company_owner"
    )
  })

  it("does not create a native socket ack that could later reject after REST succeeds", async () => {
    const client = makeClient("open")
    client.enqueue.mockReturnValueOnce(false)
    const ack = makeAck()
    const waitForSocketAck = vi.fn(() => ack)

    const result = await enqueueChatQueueMessage({
      client,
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

  it("uses socket for native steer when the socket is open", async () => {
    const client = makeClient("open")

    const result = await steerChatQueueMessage({
      client,
      topic: "thread:u1\u0000main",
      agentID: "main",
      graphID: "",
      messageID: "row-1",
      allowRestFallback: true,
    })

    expect(result.transport).toBe("socket")
    expect(result.event).toEqual(
      expect.objectContaining({
        type: "message",
        topic: "thread:u1\u0000main",
        agentID: "main",
        id: "row-1",
        messageID: "row-1",
        status: "running",
      })
    )
    expect(client.steer).toHaveBeenCalledWith("thread:u1\u0000main", "row-1")
    expect(steerChatMessageREST).not.toHaveBeenCalled()
  })

  it("uses REST for native claim even when the socket is open", async () => {
    const client = makeClient("open")

    const result = await claimChatQueueMessage({
      client,
      topic: "thread:u1\u0000main",
      agentID: "main",
      graphID: "",
      allowRestFallback: true,
    })

    expect(result.transport).toBe("rest")
    expect(result.event).toEqual(expect.objectContaining({ status: "running" }))
    expect(client.claim).not.toHaveBeenCalled()
    expect(claimChatMessageREST).toHaveBeenCalledWith("main", "")
  })

  it("uses REST fallbacks for queued row mutations when native socket is unavailable", async () => {
    const common = {
      client: null,
      topic: "thread:u1\u0000main",
      agentID: "main",
      graphID: "app_company_owner",
      messageID: "row-1",
      allowRestFallback: true,
    }

    await editChatQueueMessage({
      ...common,
      input: { content: "edited" },
    })
    await cancelChatQueueMessage(common)
    await claimChatQueueMessage(common)
    await steerChatQueueMessage(common)

    expect(editQueuedChatMessageREST).toHaveBeenCalledWith(
      "main",
      "row-1",
      { content: "edited" },
      "app_company_owner"
    )
    expect(cancelChatMessageREST).toHaveBeenCalledWith(
      "main",
      "row-1",
      "app_company_owner"
    )
    expect(claimChatMessageREST).toHaveBeenCalledWith(
      "main",
      "app_company_owner"
    )
    expect(steerChatMessageREST).toHaveBeenCalledWith(
      "main",
      "row-1",
      "app_company_owner"
    )
  })

  it("pauses and reorders through the idempotent command protocol", async () => {
    const client = makeClient("open")
    client.supports.mockReturnValue(true)
    client.executeCommand.mockImplementation(async (command) => ({
      type: "command.ack",
      data: {
        turnID: "row-1",
        messageID: "row-1",
        queuePosition: command.payload.queuePosition ?? 0,
        message: {
          type: "message",
          id: "row-1",
          messageID: "row-1",
          status: "queued",
          agentID: "main",
          role: "user",
          content: "queued",
        },
      },
    }))
    const common = {
      client,
      topic: "thread:u1\u0000main",
      agentID: "main",
      graphID: "graph-1",
      messageID: "row-1",
      allowRestFallback: true,
    }

    await pauseChatQueue(common)
    await reorderChatQueueMessage({ ...common, queuePosition: 2 })

    expect(client.executeCommand).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        name: "queue.pause",
        target: { graphID: "graph-1", threadID: "main" },
        payload: { turnID: "row-1" },
      })
    )
    expect(client.executeCommand).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        name: "turn.reorder",
        payload: { turnID: "row-1", queuePosition: 2 },
      })
    )
  })

  it("steers a queued row inline through the turn.steer command", async () => {
    const client = makeClient("open")
    client.supports.mockReturnValue(true)
    client.executeCommand.mockResolvedValue({
      type: "command.ack",
      data: {
        turnID: "row-1",
        messageID: "row-1",
        message: {
          type: "message",
          id: "row-1",
          messageID: "row-1",
          status: "queued",
          agentID: "main",
          role: "user",
          content: "use Rust instead",
          metadata: { steer: true },
        },
      },
    })

    const result = await steerInlineChatQueueMessage({
      client,
      topic: "thread:u1\u0000main",
      agentID: "main",
      graphID: "graph-1",
      messageID: "row-1",
      allowRestFallback: true,
    })

    expect(client.executeCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "turn.steer",
        target: { graphID: "graph-1", threadID: "main" },
        payload: { turnID: "row-1" },
      })
    )
    expect(client.steer).not.toHaveBeenCalled()
    expect(result.event).toEqual(
      expect.objectContaining({ id: "row-1", status: "queued" })
    )
  })

  it("rejects inline steer when the server lacks the capability", async () => {
    const client = makeClient("open")
    client.supports.mockImplementation(
      (capability) => capability === "chat_commands_v2"
    )

    await expect(
      steerInlineChatQueueMessage({
        client,
        topic: "thread:u1\u0000main",
        agentID: "main",
        graphID: "",
        messageID: "row-1",
        allowRestFallback: true,
      })
    ).rejects.toThrow("Steering is unavailable")
    expect(client.executeCommand).not.toHaveBeenCalled()
    expect(client.steer).not.toHaveBeenCalled()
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

  it("does not pretend a local-only reorder can pause server ingestion", async () => {
    const client = makeClient("open")

    await expect(
      reorderChatQueueMessage({
        client,
        topic: "thread:u1\u0000main",
        agentID: "main",
        graphID: "",
        messageID: "row-1",
        queuePosition: 1,
        allowRestFallback: true,
      })
    ).rejects.toThrow("Queue reordering is unavailable")
    expect(client.executeCommand).not.toHaveBeenCalled()
  })
})
