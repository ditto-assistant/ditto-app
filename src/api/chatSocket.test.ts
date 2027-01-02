import { AccountTransitionPendingError } from "@/lib/principalGate"
import type { User } from "firebase/auth"
import { getActiveAuth } from "@/lib/firebase"
import {
  forgetAccountStorage,
  LAST_EVENTS_STORAGE_PREFIX,
} from "@/lib/accountStorage"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import {
  CHAT_COMMAND_CAPABILITY,
  CHAT_COMPLETION_REPLAY_GRACE_MS,
  CHAT_DRAFT_EMOTE_CAPABILITY,
  CHAT_SOCKET_SUBPROTOCOL,
  ChatCommandError,
  type ChatSocketEvent,
  ChatSocketEventSchema,
  chatSocketRoutesAvailable,
  type ChatSocketStatus,
  type ChatSocketTicket,
  type ChatWebSocketLike,
  createChatSocketClient,
  enqueueChatMessageREST,
  isDefinitiveCommandRejection,
  isUnknownCommandOutcome,
  listChatQueueSummariesREST,
  mintChatSocketTicket,
  newClientMessageID,
  parseThreadTopic,
  readChatSocketLastEventIDs,
  threadTopic,
  userTopic,
  writeChatSocketLastEventIDs,
} from "./chatSocket"
import {
  clearDesktopMusicLease,
  setDesktopMusicLease,
} from "@/desktop/desktopMusicTools"
import {
  clearXLocalChatAccounts,
  publishXLocalChatAccounts,
} from "@/desktop/xLocalChatAccounts"

const mocks = vi.hoisted(() => ({
  fetchDittoAPI: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
  fetchEventSource: vi.fn(),
  getToken: vi.fn(),
}))

vi.mock("@/api/auth", () => ({
  getToken: (...args: unknown[]) => mocks.getToken(...args),
}))

vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://staging-api.heyditto.ai",
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mocks.fetchDittoAPI(...args),
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mocks.fetchDittoAPIOrThrow(...args),
}))

vi.mock("@/lib/fetch-event-source", () => ({
  fetchEventSource: (...args: unknown[]) => mocks.fetchEventSource(...args),
}))

vi.mock("@/lib/nativeStreamingFetch", () => ({
  getNativeEventSourceFetch: () => undefined,
}))

class MockWebSocket implements ChatWebSocketLike {
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  onclose: ((event: unknown) => void) | null = null
  sent: string[] = []

  constructor(
    public readonly url: string,
    public readonly protocols: string[]
  ) {}

  send(data: string) {
    this.sent.push(data)
  }

  close() {
    this.readyState = 3
  }

  open() {
    this.readyState = 1
    this.onopen?.()
  }

  serverEvent(event: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(event) })
  }

  serverClose() {
    this.readyState = 3
    this.onclose?.({})
  }

  sentFrames(): Array<Record<string, unknown>> {
    return this.sent.map((raw) => JSON.parse(raw) as Record<string, unknown>)
  }
}

function makeClient(
  overrides: Partial<Parameters<typeof createChatSocketClient>[0]> = {}
) {
  const sockets: MockWebSocket[] = []
  const mintTicket = vi.fn(
    async (): Promise<ChatSocketTicket> => ({
      ticket: `ticket-${mintTicket.mock.calls.length}`,
      expiresAt: "",
    })
  )
  const client = createChatSocketClient({
    userID: "u1",
    mintTicket,
    webSocketFactory: (url, protocols) => {
      const socket = new MockWebSocket(url, protocols)
      sockets.push(socket)
      return socket
    },
    random: () => 1,
    ...overrides,
  })
  return { client, sockets, mintTicket }
}

const flush = () => vi.advanceTimersByTimeAsync(0)

function setNavigatorOnline(value: boolean) {
  Object.defineProperty(window.navigator, "onLine", {
    configurable: true,
    value,
  })
}

function setDocumentVisibility(value: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value,
  })
}

beforeEach(() => {
  clearDesktopMusicLease("u1")
  vi.useFakeTimers()
  localStorage.clear()
  mocks.fetchDittoAPI.mockReset()
  mocks.fetchDittoAPIOrThrow.mockReset()
  mocks.fetchEventSource.mockReset()
  mocks.getToken.mockReset()
  mocks.getToken.mockResolvedValue({
    ok: { token: "token", userID: "u1", email: "u1@example.com" },
  })
  mocks.fetchEventSource.mockResolvedValue(undefined)
  mocks.fetchDittoAPIOrThrow.mockResolvedValue({
    ticket: "rest-ticket",
    expiresAt: "",
  })
  setDocumentVisibility("visible")
})

afterEach(() => {
  vi.useRealTimers()
  setNavigatorOnline(true)
  setDocumentVisibility("visible")
})

describe("topics", () => {
  it("builds user and thread topics with the NUL separator", () => {
    expect(userTopic("u1")).toBe("user:u1")
    expect(threadTopic("owner-1", "thread-9")).toBe(
      "thread:owner-1\x00thread-9"
    )
    expect(parseThreadTopic("thread:owner-1\x00thread-9")).toEqual({
      ownerUid: "owner-1",
      threadID: "thread-9",
    })
    expect(parseThreadTopic("user:u1")).toBeNull()
  })
})

describe("mintChatSocketTicket", () => {
  it("POSTs to the ws-session endpoint", async () => {
    await mintChatSocketTicket("u1")

    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
      "/api/v5/agents/chat/ws-session",
      expect.anything(),
      { method: "POST", body: {}, expectedUserID: "u1" }
    )
  })
})

describe("createChatSocketClient", () => {
  it("mints its tickets as its own account only", async () => {
    const { client } = makeClient({ mintTicket: undefined })
    client.connect()
    await flush()
    client.close()
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
      "/api/v5/agents/chat/ws-session",
      expect.anything(),
      expect.objectContaining({ expectedUserID: "u1" })
    )
  })

  it("does not store a forgotten account's record again when it closes", async () => {
    const key = (uid: string) => LAST_EVENTS_STORAGE_PREFIX + uid
    for (const uid of ["u1", "u10"])
      writeChatSocketLastEventIDs(uid, { "agent:main": "evt-1" })
    const leaving = makeClient().client
    const staying = makeClient({ userID: "u10" }).client
    for (const client of [leaving, staying]) client.connect()
    await flush()
    forgetAccountStorage("u1", "forget")
    for (const client of [leaving, staying]) client.close()
    expect(localStorage.getItem(key("u1"))).toBeNull()
    expect(localStorage.getItem(key("u10"))).toContain("evt-1")
  })

  it("mints a ticket and dials the ws URL with the ditto-agent-chat subprotocol", async () => {
    const { client, sockets, mintTicket } = makeClient()

    client.connect()
    await flush()

    expect(mintTicket).toHaveBeenCalledTimes(1)
    expect(sockets).toHaveLength(1)
    expect(sockets[0].url).toBe(
      "wss://staging-api.heyditto.ai/api/v5/agents/chat/ws?ticket=ticket-1"
    )
    expect(sockets[0].protocols).toEqual([CHAT_SOCKET_SUBPROTOCOL])
    expect(client.status()).toBe("connecting")
    client.close()
  })

  it("resumes with persisted sinceEventID and replayActive", async () => {
    writeChatSocketLastEventIDs("u1", { [userTopic("u1")]: "42" })
    const { client, sockets } = makeClient({ replayActiveStreams: true })

    client.connect()
    await flush()

    expect(sockets[0].url).toBe(
      "wss://staging-api.heyditto.ai/api/v5/agents/chat/ws?ticket=ticket-1&sinceEventID=42&replayActive=true"
    )
    client.close()
  })

  it("sends subscribe frames for the topic set on open with per-topic sinceEventID", async () => {
    writeChatSocketLastEventIDs("u1", {
      [userTopic("u1")]: "42",
      [threadTopic("u1", "t1")]: "7",
    })
    const { client, sockets } = makeClient()
    client.subscribe(userTopic("u1"))
    client.subscribe(threadTopic("u1", "t1"))

    client.connect()
    await flush()
    sockets[0].open()

    expect(sockets[0].sentFrames()).toEqual([
      {
        type: "subscribe",
        topics: [
          { topic: "user:u1", sinceEventID: "42" },
          { topic: "thread:u1\x00t1", sinceEventID: "7" },
        ],
      },
    ])
    expect(client.status()).toBe("open")
    client.close()
  })

  it("prunes a forbidden stale topic from future subscribes and reconnects", async () => {
    const { client, sockets } = makeClient()
    const stale = threadTopic("u1", "deleted")
    client.subscribe(stale)
    client.subscribe(userTopic("u1"))
    client.connect()
    await flush()
    sockets[0].open()
    sockets[0].serverEvent({
      type: "error",
      code: "topic_forbidden",
      topic: stale,
      ref: "ref-1",
    })
    expect(client.subscribedTopics()).not.toContain(stale)
    client.subscribe(threadTopic("u1", "healthy"))
    expect(JSON.stringify(sockets[0].sentFrames().at(-1))).not.toContain(
      "deleted"
    )
    sockets[0].serverClose()
    await vi.advanceTimersByTimeAsync(1_000)
    sockets[1].open()
    expect(JSON.stringify(sockets[1].sentFrames())).not.toContain("deleted")
    expect(client.subscribedTopics()).toContain(threadTopic("u1", "healthy"))
    client.close()
  })

  it("backs off explicit retries and surfaces one forbidden error per topic until recovery", async () => {
    const { client, sockets, mintTicket } = makeClient()
    const topic = threadTopic("u1", "new-thread")
    const events: ChatSocketEvent[] = []
    client.onEvent((event) => events.push(event))
    client.subscribe(topic)
    client.connect()
    await flush()
    sockets[0].open()
    sockets[0].serverEvent({
      type: "error",
      code: "topic_forbidden",
      topic,
      ref: "ref-1",
    })
    const frameCount = sockets[0].sent.length
    client.subscribe(topic)
    expect(sockets[0].sent).toHaveLength(frameCount)
    await vi.advanceTimersByTimeAsync(30_000)
    client.subscribe(topic)
    expect(sockets[0].sent).toHaveLength(frameCount + 1)
    sockets[0].serverEvent({
      type: "error",
      code: "topic_forbidden",
      topic,
      ref: "ref-2",
    })
    expect(
      events.filter((event) => event.code === "topic_forbidden")
    ).toHaveLength(1)
    expect(mintTicket).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(30_000)
    client.subscribe(topic)
    expect(sockets[0].sent).toHaveLength(frameCount + 1)
    await vi.advanceTimersByTimeAsync(30_000)
    client.subscribe(topic)
    sockets[0].serverEvent({ type: "subscribed", topic })
    sockets[0].serverEvent({
      type: "error",
      code: "topic_forbidden",
      topic,
      ref: "ref-3",
    })
    expect(
      events.filter((event) => event.code === "topic_forbidden")
    ).toHaveLength(2)
    client.close()
  })

  it("clears a rejected topic's persisted cursor even when the denial has an event ID", async () => {
    const topic = threadTopic("u1", "deleted")
    writeChatSocketLastEventIDs("u1", { [topic]: "42" })
    const { client, sockets } = makeClient()
    client.subscribe(topic)
    client.connect()
    await flush()
    sockets[0].open()
    sockets[0].serverEvent({
      type: "error",
      code: "topic_forbidden",
      topic,
      eventID: "43",
    })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(client.lastEventID(topic)).toBe("")
    expect(readChatSocketLastEventIDs("u1")[topic]).toBeUndefined()
    client.close()
  })

  it("does not rewrite storage for duplicate denials", async () => {
    const topic = threadTopic("u1", "deleted")
    writeChatSocketLastEventIDs("u1", { [topic]: "42" })
    const { client, sockets } = makeClient()
    client.subscribe(topic)
    client.connect()
    await flush()
    sockets[0].open()
    const write = vi.mocked(localStorage.setItem)
    write.mockClear()
    const denial = { type: "error", code: "topic_forbidden", topic }
    sockets[0].serverEvent(denial)
    expect(write).toHaveBeenCalledTimes(1)
    sockets[0].serverEvent({ ...denial, ref: "fresh-reference" })
    expect(write).toHaveBeenCalledTimes(1)
    client.close()
  })

  it("automatically retries a still-active topic, with a three-retry limit", async () => {
    const { client, sockets } = makeClient()
    const topic = threadTopic("u1", "active")
    client.subscribe(topic)
    client.connect()
    await flush()
    sockets[0].open()
    for (const delay of [30_000, 60_000, 120_000]) {
      sockets[0].serverEvent({ type: "error", code: "topic_forbidden", topic })
      const sent = sockets[0].sent.length
      await vi.advanceTimersByTimeAsync(delay - 1)
      expect(sockets[0].sent).toHaveLength(sent)
      await vi.advanceTimersByTimeAsync(1)
      expect(sockets[0].sent).toHaveLength(sent + 1)
    }
    sockets[0].serverEvent({ type: "error", code: "topic_forbidden", topic })
    const sent = sockets[0].sent.length
    await vi.advanceTimersByTimeAsync(600_000)
    expect(sockets[0].sent).toHaveLength(sent)
    expect(client.subscribedTopics()).not.toContain(topic)
    client.close()
  })

  it.each(["unsubscribe", "close"] as const)(
    "cancels a denied topic retry on %s",
    async (action) => {
      const { client, sockets } = makeClient()
      const topic = threadTopic("u1", "old")
      client.subscribe(topic)
      client.connect()
      await flush()
      sockets[0].open()
      sockets[0].serverEvent({ type: "error", code: "topic_forbidden", topic })
      if (action === "unsubscribe") client.unsubscribe(topic)
      else client.close()
      const sent = sockets[0].sent.length
      await vi.advanceTimersByTimeAsync(600_000)
      expect(sockets[0].sent).toHaveLength(sent)
      expect(client.subscribedTopics()).not.toContain(topic)
      client.close()
    }
  )

  it("does not reconnect a denied topic whose offline retry is no longer requested", async () => {
    const { client, sockets } = makeClient()
    const topic = threadTopic("u1", "old")
    client.subscribe(topic)
    client.connect()
    await flush()
    sockets[0].open()
    sockets[0].serverEvent({ type: "error", code: "topic_forbidden", topic })
    setNavigatorOnline(false)
    sockets[0].serverClose()
    await vi.advanceTimersByTimeAsync(30_000)
    client.unsubscribe(topic)
    setNavigatorOnline(true)
    window.dispatchEvent(new Event("online"))
    await flush()
    sockets[1].open()
    expect(JSON.stringify(sockets[1].sentFrames())).not.toContain("old")
    expect(client.subscribedTopics()).not.toContain(topic)
    client.close()
  })

  it("buffers verbs until open, then flushes after subscribes", async () => {
    const { client, sockets } = makeClient()
    client.subscribe(userTopic("u1"))
    client.connect()
    await flush()

    const clientMessageID = newClientMessageID()
    expect(
      client.enqueue(userTopic("u1"), {
        clientMessageID,
        content: "hello",
      })
    ).toBe(true)
    expect(sockets[0].sent).toHaveLength(0)

    sockets[0].open()

    expect(sockets[0].sentFrames()).toEqual([
      { type: "subscribe", topics: [{ topic: "user:u1" }] },
      {
        type: "enqueue",
        topic: "user:u1",
        clientMessageID,
        content: "hello",
      },
    ])
    client.close()
  })

  it("sends the status verb when open", async () => {
    const { client, sockets } = makeClient()
    client.connect()
    await flush()
    sockets[0].open()

    expect(client.sendStatus(userTopic("u1"), "m1", "completed")).toBe(true)

    expect(sockets[0].sentFrames()).toEqual([
      {
        type: "status",
        topic: "user:u1",
        messageID: "m1",
        status: "completed",
      },
    ])
    client.close()
  })

  it.each(["socket", "REST"])(
    "keeps music commands bound to the client account over %s",
    async (transport) => {
      const { client, sockets } = makeClient({
        mintTicket: async () => ({
          ticket: "ticket",
          expiresAt: "",
          capabilities: [CHAT_COMMAND_CAPABILITY],
        }),
      })
      client.connect()
      await flush()
      if (transport === "socket") {
        sockets[0].open()
        sockets[0].serverEvent({
          type: "ready",
          capabilities: [CHAT_COMMAND_CAPABILITY],
        })
      }
      setDesktopMusicLease(
        "u2",
        "other-account-lease",
        "https://staging-api.heyditto.ai",
        () => "u2"
      )
      try {
        mocks.fetchDittoAPIOrThrow.mockResolvedValueOnce({
          type: "command.ack",
          commandID: "turn.submit",
          data: {},
        })
        const pending = client.executeCommand({
          commandID: "turn.submit",
          name: "turn.submit",
          target: { threadID: "main" },
          payload: {
            content: "hello",
            metadata: { custom: "keep", desktopToolsLease: "stale" },
          },
        })
        const command =
          transport === "socket"
            ? sockets[0].sentFrames().at(-1)!
            : mocks.fetchDittoAPIOrThrow.mock.calls.at(-1)![2].body
        const ack = { type: "command.ack", commandID: "turn.submit", data: {} }
        if (transport === "socket") sockets[0].serverEvent(ack)
        await pending
        expect(command.payload.metadata).toEqual({ custom: "keep" })
      } finally {
        clearDesktopMusicLease("u2")
        client.close()
      }
    }
  )

  it("negotiates capabilities and resolves commands by commandID", async () => {
    const { client, sockets } = makeClient()
    const capabilityUpdates: (readonly string[])[] = []
    client.onCapabilities((capabilities) =>
      capabilityUpdates.push([...capabilities])
    )
    client.connect()
    await flush()
    sockets[0].open()
    sockets[0].serverEvent({
      type: "ready",
      protocolVersion: 2,
      capabilities: [CHAT_COMMAND_CAPABILITY],
    })

    expect(client.supports(CHAT_COMMAND_CAPABILITY)).toBe(true)
    const pending = client.executeCommand({
      name: "turn.cancel",
      target: { threadID: "main" },
      payload: { turnID: "turn-1" },
    })
    const frame = sockets[0].sentFrames().at(-1)!
    expect(frame).toEqual(
      expect.objectContaining({
        type: "command",
        name: "turn.cancel",
        target: { threadID: "main" },
        payload: { turnID: "turn-1" },
      })
    )
    expect(frame.commandID).toEqual(expect.any(String))

    sockets[0].serverEvent({
      type: "command.ack",
      commandID: frame.commandID,
      turnID: "turn-1",
      data: {},
    })
    await expect(pending).resolves.toEqual(
      expect.objectContaining({
        type: "command.ack",
        commandID: frame.commandID,
      })
    )
    expect(capabilityUpdates).toEqual([[], [CHAT_COMMAND_CAPABILITY]])
    client.close()
  })

  it("sends draft.emote frames ephemerally only when open and negotiated", async () => {
    const { client, sockets } = makeClient()
    // Closed socket never queues draft.emote.
    expect(
      client.sendDraftEmote({
        graphID: "",
        threadID: "main",
        content: "I am feeling sad today",
        draftSeq: 1,
      })
    ).toBe(false)

    client.connect()
    await flush()
    sockets[0].open()

    // Open socket without capability returns false and sends nothing.
    sockets[0].serverEvent({
      type: "ready",
      protocolVersion: 2,
      capabilities: [CHAT_COMMAND_CAPABILITY],
    })
    expect(
      client.sendDraftEmote({
        graphID: "",
        threadID: "main",
        content: "I am feeling sad today",
        draftSeq: 1,
      })
    ).toBe(false)
    expect(
      sockets[0].sentFrames().filter((f) => f.type === "draft.emote")
    ).toHaveLength(0)

    // Once draft_emote_v1 is negotiated, draft.emote transmits immediately.
    sockets[0].serverEvent({
      type: "ready",
      protocolVersion: 2,
      capabilities: [CHAT_COMMAND_CAPABILITY, CHAT_DRAFT_EMOTE_CAPABILITY],
    })
    expect(
      client.sendDraftEmote({
        graphID: "graph-1",
        threadID: "thread-2",
        content: "I am furious about this!",
        draftSeq: 4,
      })
    ).toBe(true)
    expect(sockets[0].sentFrames().at(-1)).toEqual({
      type: "draft.emote",
      graphID: "graph-1",
      threadID: "thread-2",
      content: "I am furious about this!",
      draftSeq: 4,
    })

    client.close()
    expect(client.supports(CHAT_DRAFT_EMOTE_CAPABILITY)).toBe(false)

    // Reconnecting must not reuse the closed session's capabilities before ready.
    client.connect()
    await flush()
    sockets[1].open()
    expect(
      client.sendDraftEmote({
        graphID: "graph-1",
        threadID: "thread-2",
        content: "I am furious about this!",
        draftSeq: 5,
      })
    ).toBe(false)
    client.close()
  })

  it("rejects a correlated command.nack without retrying it", async () => {
    const { client, sockets } = makeClient()
    client.connect()
    await flush()
    sockets[0].open()
    sockets[0].serverEvent({
      type: "ready",
      capabilities: [CHAT_COMMAND_CAPABILITY],
    })

    const pending = client.executeCommand({
      name: "turn.cancel",
      target: { threadID: "main" },
      payload: { turnID: "missing" },
    })
    const commandID = sockets[0].sentFrames().at(-1)!.commandID
    sockets[0].serverEvent({
      type: "command.nack",
      commandID,
      code: "invalid_turn",
      error: "Turn is missing",
      retryable: false,
    })

    await expect(pending).rejects.toMatchObject({
      code: "invalid_turn",
      retryable: false,
      message: "Turn is missing",
    })
    client.close()
  })

  it("asks again with the same commandID while the server is still executing it (DITTO-2541)", async () => {
    const { client, sockets } = makeClient()
    client.connect()
    await flush()
    sockets[0].open()
    sockets[0].serverEvent({
      type: "ready",
      capabilities: [CHAT_COMMAND_CAPABILITY],
    })
    const ackEvent = {
      type: "command.ack",
      data: {
        turnID: "turn-1",
        messageID: "turn-1",
        message: {
          type: "message",
          id: "turn-1",
          messageID: "turn-1",
          status: "queued",
        },
      },
    }
    mocks.fetchDittoAPIOrThrow
      .mockResolvedValueOnce({
        type: "command.nack",
        code: "command_in_progress",
        error: "chat command is still being processed",
        retryable: true,
      })
      .mockResolvedValueOnce(ackEvent)

    const pending = client.executeCommand({
      name: "turn.submit",
      target: { threadID: "main" },
      payload: { clientMessageID: "cmid-1", content: "hello" },
    })
    const commandID = sockets[0].sentFrames().at(-1)!.commandID
    // The socket drops before the answer: the command goes to REST, where the
    // first copy is still running.
    sockets[0].serverClose()
    // Past the first retry delay.
    await vi.advanceTimersByTimeAsync(600)

    await expect(pending).resolves.toMatchObject({ type: "command.ack" })
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(2)
    for (const call of mocks.fetchDittoAPIOrThrow.mock.calls)
      expect((call[2] as { body: { commandID: string } }).body.commandID).toBe(
        commandID
      )
    client.close()
  })

  it("still reports command_in_progress once its retries run out", async () => {
    const { client, sockets } = makeClient()
    client.connect()
    await flush()
    sockets[0].open()
    sockets[0].serverEvent({
      type: "ready",
      capabilities: [CHAT_COMMAND_CAPABILITY],
    })
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({
      type: "command.nack",
      code: "command_in_progress",
      error: "chat command is still being processed",
      retryable: true,
    })
    const pending = client.executeCommand({
      name: "turn.submit",
      target: { threadID: "main" },
      payload: { clientMessageID: "cmid-3", content: "hello" },
    })
    const settled = expect(pending).rejects.toMatchObject({
      code: "command_in_progress",
    })
    sockets[0].serverClose()
    await vi.advanceTimersByTimeAsync(20_000)
    // The caller can tell "still executing" from a failure.
    await settled
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(6)
    mocks.fetchDittoAPIOrThrow.mockReset()
    client.close()
  })

  it("does not retry a retryable nack other than command_in_progress", async () => {
    const { client, sockets } = makeClient()
    client.connect()
    await flush()
    sockets[0].open()
    sockets[0].serverEvent({
      type: "ready",
      capabilities: [CHAT_COMMAND_CAPABILITY],
    })
    mocks.fetchDittoAPIOrThrow.mockResolvedValueOnce({
      type: "command.nack",
      code: "temporarily_unavailable",
      error: "could not start chat command",
      retryable: true,
    })
    const pending = client.executeCommand({
      name: "turn.submit",
      target: { threadID: "main" },
      payload: { clientMessageID: "cmid-2", content: "hello" },
    })
    sockets[0].serverClose()
    await expect(pending).rejects.toMatchObject({
      code: "temporarily_unavailable",
    })
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
    client.close()
  })

  it("classifies a send's failure as refused, unknown or in progress", () => {
    const nack = (code: string, retryable: boolean) =>
      new ChatCommandError({
        type: "command.nack",
        code,
        error: "server text",
        retryable,
      } as ChatSocketEvent)
    // A deliberate refusal: the turn was not accepted.
    expect(isDefinitiveCommandRejection(nack("forbidden", false))).toBe(true)
    expect(isUnknownCommandOutcome(nack("forbidden", false))).toBe(false)
    // A retryable nack may follow a commit that landed: unknown.
    const retryable = nack("temporarily_unavailable", true)
    expect(isDefinitiveCommandRejection(retryable)).toBe(false)
    expect(isUnknownCommandOutcome(retryable)).toBe(true)
    // Still executing: the caller treats it as accepted, not unknown.
    expect(isUnknownCommandOutcome(nack("command_in_progress", true))).toBe(
      false
    )
    // Transport failures and gateway errors are unknown; API answers are not.
    expect(isUnknownCommandOutcome(new Error("socket closed"))).toBe(true)
    expect(isUnknownCommandOutcome(new DittoHTTPError(504, "x"))).toBe(true)
    expect(isUnknownCommandOutcome(new DittoHTTPError(400, "x"))).toBe(false)
  })

  it("uses REST commands when ticket negotiation succeeds but WS is unavailable", async () => {
    const mintTicket = vi.fn(
      async (): Promise<ChatSocketTicket> => ({
        ticket: "capability-ticket",
        expiresAt: "",
        protocolVersion: 2,
        capabilities: [CHAT_COMMAND_CAPABILITY],
      })
    )
    const { client } = makeClient({ mintTicket })
    const events: ChatSocketEvent[] = []
    client.onEvent((event) => events.push(event))
    mocks.fetchDittoAPIOrThrow.mockResolvedValueOnce({
      type: "command.ack",
      commandID: "rest-command",
      data: {
        turnID: "turn-1",
        messageID: "turn-1",
        revision: 2,
        message: {
          type: "message",
          id: "turn-1",
          messageID: "turn-1",
          agentID: "main",
          role: "user",
          status: "canceled",
          content: "hello",
        },
        messages: [
          {
            type: "message",
            id: "turn-1",
            messageID: "turn-1",
            agentID: "main",
            role: "user",
            status: "canceled",
            content: "hello",
          },
          {
            type: "message",
            id: "turn-2",
            messageID: "turn-2",
            agentID: "main",
            role: "user",
            status: "queued",
            content: "next",
          },
        ],
      },
    })
    client.connect()
    await flush()

    expect(client.supports(CHAT_COMMAND_CAPABILITY)).toBe(true)
    await client.executeCommand({
      commandID: "rest-command",
      name: "turn.cancel",
      target: { threadID: "main" },
      payload: { turnID: "turn-1" },
    })

    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
      "/api/v5/agents/chat/commands",
      expect.anything(),
      expect.objectContaining({
        method: "POST",
        body: expect.objectContaining({ commandID: "rest-command" }),
      })
    )
    expect(events).toEqual([
      expect.objectContaining({ type: "message", status: "canceled" }),
      expect.objectContaining({ type: "message", status: "queued" }),
    ])
    client.close()
  })

  it("feeds REST-command SSE fallback frames through the socket event pipeline", async () => {
    const mintTicket = vi.fn(
      async (): Promise<ChatSocketTicket> => ({
        ticket: "capability-ticket",
        expiresAt: "",
        capabilities: [CHAT_COMMAND_CAPABILITY],
      })
    )
    const { client } = makeClient({ mintTicket })
    const events: ChatSocketEvent[] = []
    client.onEvent((event) => events.push(event))
    mocks.fetchDittoAPIOrThrow.mockResolvedValueOnce({
      type: "command.ack",
      commandID: "submit-rest",
      data: {
        turnID: "turn-rest",
        messageID: "turn-rest",
        disposition: "starting",
        revision: 1,
        message: {
          type: "message",
          id: "turn-rest",
          messageID: "turn-rest",
          clientMessageID: "client-rest",
          agentID: "main",
          role: "user",
          status: "queued",
          content: "hello",
        },
      },
    })
    mocks.fetchEventSource.mockImplementationOnce(
      async (
        _url: string,
        init: {
          onopen?: (response: Response) => Promise<void>
          onmessage?: (message: { event: string; data: string }) => void
        }
      ) => {
        await init.onopen?.(
          new Response(null, {
            status: 200,
            headers: { "Content-Type": "text/event-stream" },
          })
        )
        for (const frame of [
          {
            type: "stream.start",
            streamID: "stream-rest",
            threadID: "main",
            messageID: "turn-rest",
            seq: 1,
            content: "hello",
          },
          {
            type: "chat.content",
            streamID: "stream-rest",
            threadID: "main",
            messageID: "turn-rest",
            seq: 2,
            content: "response",
          },
          {
            type: "stream.done",
            streamID: "stream-rest",
            threadID: "main",
            messageID: "turn-rest",
            seq: 3,
          },
        ]) {
          init.onmessage?.({ event: frame.type, data: JSON.stringify(frame) })
        }
      }
    )
    client.connect()
    await flush()

    await client.executeCommand({
      commandID: "submit-rest",
      name: "turn.submit",
      target: { threadID: "main" },
      payload: { clientMessageID: "client-rest", content: "hello" },
    })
    await vi.waitFor(() => {
      expect(mocks.fetchEventSource).toHaveBeenCalled()
    })

    expect(events.map((event) => event.type)).toEqual([
      "message",
      "stream.start",
      "chat.content",
      "stream.done",
    ])
    expect(mocks.fetchEventSource.mock.calls[0]?.[0]).toContain(
      "/api/v5/agents/chat/turns/turn-rest/events"
    )
    client.close()
  })

  it("records per-topic last event IDs and persists them", async () => {
    const { client, sockets } = makeClient()
    const events: ChatSocketEvent[] = []
    client.onEvent((event) => events.push(event))
    client.connect()
    await flush()
    sockets[0].open()

    sockets[0].serverEvent({
      type: "message",
      topic: userTopic("u1"),
      eventID: "5",
      content: "hi",
    })
    sockets[0].serverEvent({
      type: "stream.content",
      topic: threadTopic("u1", "t1"),
      eventID: "9",
      content: "chunk",
    })
    await vi.advanceTimersByTimeAsync(300)

    expect(client.lastEventID(userTopic("u1"))).toBe("5")
    expect(client.lastEventID(threadTopic("u1", "t1"))).toBe("9")
    expect(readChatSocketLastEventIDs("u1")).toEqual({
      "user:u1": "5",
      "thread:u1\x00t1": "9",
    })
    expect(events.map((event) => event.type)).toEqual([
      "message",
      "stream.content",
    ])
    client.close()
  })

  it("dedupes fan-out copies and fills sequence gaps through resume", async () => {
    const { client, sockets } = makeClient()
    const events: ChatSocketEvent[] = []
    client.onEvent((event) => events.push(event))
    client.connect()
    await flush()
    sockets[0].open()

    const frame = (seq: number, content: string, topic: string) => ({
      type: seq === 1 ? "stream.start" : "chat.content",
      topic,
      eventID: String(100 + seq),
      streamID: "stream-1",
      graphID: "app_graph_owner",
      threadID: "main",
      messageID: "turn-1",
      seq,
      content,
    })
    sockets[0].serverEvent(frame(1, "question", threadTopic("u1", "main")))
    sockets[0].serverEvent(frame(1, "question", "userstream:u1"))
    expect(client.lastEventID(threadTopic("u1", "main"))).toBe("101")
    expect(client.lastEventID("userstream:u1")).toBe("101")
    sockets[0].serverEvent(frame(3, "three", "userstream:u1"))

    expect(events.map((event) => event.seq)).toEqual([1])
    expect(sockets[0].sentFrames().at(-1)).toEqual({
      type: "resume",
      graphID: "app_graph_owner",
      threadID: "main",
      streamID: "stream-1",
      lastSeq: 1,
    })

    sockets[0].serverEvent(frame(2, "two", threadTopic("u1", "main")))
    sockets[0].serverEvent(frame(2, "two", "userstream:u1"))
    expect(events.map((event) => [event.seq, event.content])).toEqual([
      [1, "question"],
      [2, "two"],
      [3, "three"],
    ])
    sockets[0].serverEvent({
      type: "pair.created",
      streamID: "stream-1",
      graphID: "app_graph_owner",
      threadID: "main",
      messageID: "turn-1",
      seq: 4,
      id: "pair-1",
    })
    sockets[0].serverEvent({
      type: "stream.done",
      streamID: "stream-1",
      graphID: "app_graph_owner",
      threadID: "main",
      messageID: "turn-1",
      seq: 5,
    })
    expect(events.map((event) => event.type)).toEqual([
      "stream.start",
      "chat.content",
      "chat.content",
      "pair.created",
      "stream.done",
    ])
    client.close()
  })

  it("delivers a workflow suggestion that arrives after the turn's stream ended", async () => {
    const { client, sockets } = makeClient()
    const events: ChatSocketEvent[] = []
    client.onEvent((event) => events.push(event))
    client.connect()
    await flush()
    sockets[0].open()
    const turn = { streamID: "stream-9", graphID: "", threadID: "t1" }
    sockets[0].serverEvent({ type: "stream.start", ...turn, seq: 1 })
    sockets[0].serverEvent({ type: "stream.done", ...turn, seq: 2 })
    // Seconds later, from the judge job: no streamID, no seq.
    sockets[0].serverEvent({
      type: "workflow.suggestion",
      topic: "userstream:u1",
      eventID: "77",
      id: "pair-9",
      threadID: "t1",
      graphID: "",
      authorUID: "u1",
      data: { pairId: "pair-9", suggestion: { status: "open" } },
    })
    expect(events.map((event) => event.type)).toEqual([
      "stream.start",
      "stream.done",
      "workflow.suggestion",
    ])
    expect(events.at(-1)?.data).toEqual({
      pairId: "pair-9",
      suggestion: { status: "open" },
    })
    expect(client.lastEventID("userstream:u1")).toBe("77")
    client.close()
  })

  it("resumes active stream sequences after reconnect", async () => {
    const { client, sockets } = makeClient()
    client.connect()
    await flush()
    sockets[0].open()
    sockets[0].serverEvent({
      type: "stream.start",
      streamID: "stream-resume",
      graphID: "app_background_owner",
      threadID: "agent-b",
      seq: 1,
    })
    sockets[0].serverClose()

    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    sockets[1].open()

    expect(sockets[1].sentFrames()).toContainEqual({
      type: "resume",
      resumes: [
        {
          graphID: "app_background_owner",
          threadID: "agent-b",
          streamID: "stream-resume",
          lastSeq: 1,
        },
      ],
    })
    client.close()
  })

  describe("queue completion during a stream replay (DITTO-2041)", () => {
    const thread = threadTopic("u1", "main")
    const turn = {
      streamID: "stream-r",
      graphID: "",
      threadID: "main",
      messageID: "turn-r",
      turnID: "turn-r",
    }
    const frame = (seq: number, type: string, content = "") => ({
      ...turn,
      type,
      topic: thread,
      eventID: String(200 + seq),
      seq,
      content,
    })
    const completed = {
      type: "message",
      topic: "user:u1",
      eventID: "300",
      status: "completed",
      id: "turn-r",
      messageID: "turn-r",
      turnID: "turn-r",
      agentID: "main",
    }

    async function droppedMidAnswer() {
      const harness = makeClient()
      const events: ChatSocketEvent[] = []
      harness.client.onEvent((event) => events.push(event))
      harness.client.connect()
      await flush()
      harness.sockets[0].open()
      harness.sockets[0].serverEvent(frame(1, "stream.start", "question"))
      harness.sockets[0].serverEvent(frame(2, "chat.content", "Computing."))
      harness.sockets[0].serverEvent(frame(3, "tool.result"))
      harness.sockets[0].serverClose()
      await vi.advanceTimersByTimeAsync(1000)
      await flush()
      harness.sockets[1].open()
      return { ...harness, events }
    }

    it("delivers the replayed answer and stream.done before the completion", async () => {
      const { client, sockets, events } = await droppedMidAnswer()
      // The reconnect replays the user topic first: the queue row completed
      // while the socket was down.
      sockets[1].serverEvent(completed)
      expect(events.map((event) => event.type)).not.toContain("message")
      sockets[1].serverEvent(frame(4, "chat.content", " FINAL 391"))
      sockets[1].serverEvent(frame(5, "pair.created"))
      sockets[1].serverEvent(frame(6, "stream.done"))
      // The resume reply repeats the same frames; they must not duplicate.
      sockets[1].serverEvent({
        ...frame(4, "chat.content", " FINAL 391"),
        topic: "",
      })
      sockets[1].serverEvent({ ...frame(6, "stream.done"), topic: "" })
      // Delivered in a later task, never with the terminal frame's updates.
      expect(events.at(-1)?.type).toBe("stream.done")
      await vi.advanceTimersByTimeAsync(0)

      expect(
        events.slice(3).map((event) => [event.type, event.content])
      ).toEqual([
        ["chat.content", " FINAL 391"],
        ["pair.created", ""],
        ["stream.done", ""],
        ["message", ""],
      ])
      await vi.advanceTimersByTimeAsync(CHAT_COMPLETION_REPLAY_GRACE_MS)
      expect(events.filter((event) => event.type === "message")).toHaveLength(1)
      client.close()
    })

    it("asks for the missing frames when the completion arrives first", async () => {
      const { client, sockets } = await droppedMidAnswer()
      sockets[1].serverEvent(completed)
      expect(sockets[1].sentFrames()).toContainEqual({
        type: "resume",
        graphID: "",
        threadID: "main",
        streamID: "stream-r",
        lastSeq: 3,
      })
      client.close()
    })

    it("delivers the completion after a resume miss", async () => {
      const { client, sockets, events } = await droppedMidAnswer()
      sockets[1].serverEvent(completed)
      sockets[1].serverEvent({
        type: "resume.miss",
        streamID: "stream-r",
        threadID: "main",
      })
      expect(events.slice(-2).map((event) => event.type)).toEqual([
        "resume.miss",
        "message",
      ])
      client.close()
    })

    it("delivers the completion when no terminal frame follows", async () => {
      const { client, sockets, events } = await droppedMidAnswer()
      sockets[1].serverEvent(completed)
      await vi.advanceTimersByTimeAsync(CHAT_COMPLETION_REPLAY_GRACE_MS - 1)
      expect(events.map((event) => event.type)).not.toContain("message")
      await vi.advanceTimersByTimeAsync(1)
      expect(events.at(-1)?.type).toBe("message")
      client.close()
    })

    it("releases a held completion on the legacy stream.chat.done", async () => {
      const { client, sockets, events } = await droppedMidAnswer()
      sockets[1].serverEvent(completed)
      sockets[1].serverEvent(frame(4, "stream.chat.done"))
      await vi.advanceTimersByTimeAsync(0)
      expect(events.slice(-2).map((event) => event.type)).toEqual([
        "stream.chat.done",
        "message",
      ])
      client.close()
    })

    it("does not hold a completion whose stream already ended", async () => {
      const { client, sockets, events } = await droppedMidAnswer()
      sockets[1].serverEvent(frame(4, "stream.done"))
      sockets[1].serverEvent(completed)
      expect(events.at(-1)?.type).toBe("message")
      client.close()
    })
  })

  it("restores graph scope and turnID on a resume miss", async () => {
    const { client, sockets } = makeClient()
    const events: ChatSocketEvent[] = []
    client.onEvent((event) => events.push(event))
    client.connect()
    await flush()
    sockets[0].open()
    sockets[0].serverEvent({
      type: "stream.start",
      streamID: "stream-miss",
      turnID: "turn-miss-1",
      graphID: "app_company_owner",
      threadID: "main",
      seq: 1,
    })

    sockets[0].serverEvent({
      type: "resume.miss",
      streamID: "stream-miss",
      threadID: "main",
    })

    expect(events.at(-1)).toMatchObject({
      type: "resume.miss",
      graphID: "app_company_owner",
      threadID: "main",
      turnID: "turn-miss-1",
    })
    client.close()
  })

  it("ignores malformed and unparseable frames", async () => {
    const { client, sockets } = makeClient()
    const events: ChatSocketEvent[] = []
    client.onEvent((event) => events.push(event))
    client.connect()
    await flush()
    sockets[0].open()

    sockets[0].onmessage?.({ data: "{not json" })
    sockets[0].onmessage?.({ data: JSON.stringify({ eventID: "1" }) })

    expect(events).toHaveLength(0)
    client.close()
  })

  it("reconnects after a drop: backoff, fresh ticket, resubscribe with sinceEventID", async () => {
    const { client, sockets, mintTicket } = makeClient()
    client.subscribe(userTopic("u1"))
    client.connect()
    await flush()
    sockets[0].open()
    sockets[0].serverEvent({ type: "ready", topic: userTopic("u1") })
    sockets[0].serverEvent({
      type: "message",
      topic: userTopic("u1"),
      eventID: "12",
    })

    sockets[0].serverClose()
    expect(client.status()).toBe("degraded")

    // attempt 1: base 1s, random()=1 -> exactly 1s
    await vi.advanceTimersByTimeAsync(999)
    expect(sockets).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    await flush()

    expect(mintTicket).toHaveBeenCalledTimes(2)
    expect(sockets).toHaveLength(2)
    expect(sockets[1].url).toContain("ticket=ticket-2")
    expect(sockets[1].url).toContain("sinceEventID=12")

    sockets[1].open()
    expect(sockets[1].sentFrames()).toEqual([
      { type: "subscribe", topics: [{ topic: "user:u1", sinceEventID: "12" }] },
    ])
    expect(client.status()).toBe("open")
    client.close()
  })

  it("backs off exponentially while reconnects keep failing", async () => {
    const { client, sockets } = makeClient()
    client.connect()
    await flush()
    sockets[0].open()
    // No "ready" -> attempts are not reset by a transport-level open.
    sockets[0].serverClose()

    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    expect(sockets).toHaveLength(2)

    sockets[1].serverClose()
    // attempt 2: base 2s
    await vi.advanceTimersByTimeAsync(1999)
    expect(sockets).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    await flush()
    expect(sockets).toHaveLength(3)
    client.close()
  })

  it("does not strand the client when ticket mint hangs (timeout -> reconnect)", async () => {
    let rejectHang: ((e: Error) => void) | undefined
    const mintTicket = vi
      .fn<() => Promise<ChatSocketTicket>>()
      // First dial hangs forever until the 30s timeout rejects it.
      .mockImplementationOnce(
        () => new Promise((_, reject) => (rejectHang = reject))
      )
      // The reconnect after the timeout succeeds.
      .mockResolvedValue({ ticket: "ticket-2", expiresAt: "" })
    const { client, sockets } = makeClient({ mintTicket })

    client.connect()
    await flush()
    // Still dialing the hung mint — no socket, no second mint attempt.
    expect(sockets).toHaveLength(0)
    expect(mintTicket).toHaveBeenCalledTimes(1)
    expect(client.status()).toBe("connecting")

    // Advance past the mint timeout: it rejects, status -> degraded, reconnect scheduled.
    await vi.advanceTimersByTimeAsync(30_000)
    await flush()
    expect(client.status()).toBe("degraded")

    // The backoff fires and a fresh mint dials a socket — client recovered.
    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    expect(mintTicket).toHaveBeenCalledTimes(2)
    expect(sockets).toHaveLength(1)
    rejectHang?.(new Error("late")) // resolving the original hang is a no-op
    client.close()
  })

  it("drops resume state on sync.required", async () => {
    writeChatSocketLastEventIDs("u1", { [userTopic("u1")]: "42" })
    const { client, sockets } = makeClient()
    const events: ChatSocketEvent[] = []
    client.onEvent((event) => events.push(event))
    client.connect()
    await flush()
    sockets[0].open()

    sockets[0].serverEvent({ type: "sync.required" })

    expect(client.lastEventID(userTopic("u1"))).toBe("")
    expect(readChatSocketLastEventIDs("u1")).toEqual({})
    expect(events.map((event) => event.type)).toEqual(["sync.required"])
    client.close()
  })

  it("parks while offline and reconnects immediately on online", async () => {
    const { client, sockets, mintTicket } = makeClient()
    client.connect()
    await flush()
    sockets[0].open()

    setNavigatorOnline(false)
    window.dispatchEvent(new Event("offline"))
    expect(client.status()).toBe("degraded")

    await vi.advanceTimersByTimeAsync(120_000)
    expect(mintTicket).toHaveBeenCalledTimes(1)

    setNavigatorOnline(true)
    window.dispatchEvent(new Event("online"))
    await flush()
    expect(mintTicket).toHaveBeenCalledTimes(2)
    expect(sockets).toHaveLength(2)
    client.close()
  })

  it("parks an idle socket in the background and resumes with replay state", async () => {
    const { client, sockets, mintTicket } = makeClient({
      replayActiveStreams: true,
    })
    client.subscribe(userTopic("u1"))
    client.connect()
    await flush()
    sockets[0].open()
    sockets[0].serverEvent({
      type: "message",
      topic: userTopic("u1"),
      eventID: "21",
    })

    setDocumentVisibility("hidden")
    document.dispatchEvent(new Event("visibilitychange"))

    expect(sockets[0].readyState).toBe(3)
    expect(client.status()).toBe("degraded")
    await vi.advanceTimersByTimeAsync(120_000)
    expect(mintTicket).toHaveBeenCalledTimes(1)

    setDocumentVisibility("visible")
    document.dispatchEvent(new Event("visibilitychange"))
    await flush()

    expect(mintTicket).toHaveBeenCalledTimes(2)
    expect(sockets[1].url).toContain("sinceEventID=21")
    expect(sockets[1].url).toContain("replayActive=true")
    client.close()
  })

  it("keeps an active stream connected until its terminal frame", async () => {
    const { client, sockets } = makeClient()
    client.connect()
    await flush()
    sockets[0].open()
    sockets[0].serverEvent({ type: "stream.start", streamID: "stream-1" })

    setDocumentVisibility("hidden")
    document.dispatchEvent(new Event("visibilitychange"))
    expect(sockets[0].readyState).toBe(1)
    expect(client.status()).toBe("open")

    sockets[0].serverEvent({ type: "stream.done", streamID: "stream-1" })
    expect(sockets[0].readyState).toBe(3)
    expect(client.status()).toBe("degraded")
    client.close()
  })

  it("parks and resumes across pagehide and pageshow", async () => {
    const { client, sockets, mintTicket } = makeClient()
    client.connect()
    await flush()
    sockets[0].open()

    window.dispatchEvent(new Event("pagehide"))
    expect(sockets[0].readyState).toBe(3)

    window.dispatchEvent(new Event("pageshow"))
    await flush()
    expect(mintTicket).toHaveBeenCalledTimes(2)
    expect(sockets).toHaveLength(2)
    client.close()
  })

  it("retries transient mint failures with backoff", async () => {
    const { client, sockets, mintTicket } = makeClient()
    mintTicket.mockRejectedValueOnce(new Error("network down"))

    client.connect()
    await flush()
    expect(client.status()).toBe("degraded")
    expect(sockets).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    expect(mintTicket).toHaveBeenCalledTimes(2)
    expect(sockets).toHaveLength(1)
    client.close()
  })

  // NOTE: flips the module-level chatSocketRoutesAvailable signal to false;
  // any later test that dials successfully resets it via a successful mint.
  it("stops retrying when the backend has no chat routes (missing-route detector)", async () => {
    const missingRoute = new DittoHTTPError(
      200,
      "HTTP 200: expected application/json, got text/html",
      { bodyText: "<html><script>datastar</script></html>" }
    )
    const { client, sockets, mintTicket } = makeClient()
    mintTicket.mockRejectedValue(missingRoute)

    client.connect()
    await flush()

    expect(client.status()).toBe("degraded")
    expect(chatSocketRoutesAvailable()).toBe(false)
    await vi.advanceTimersByTimeAsync(300_000)
    expect(mintTicket).toHaveBeenCalledTimes(1)
    expect(sockets).toHaveLength(0)
    client.close()
  })

  it("close() cancels reconnects and returns to idle", async () => {
    const { client, sockets, mintTicket } = makeClient()
    client.connect()
    await flush()
    sockets[0].open()
    sockets[0].serverClose()

    client.close()
    expect(client.status()).toBe("idle")

    await vi.advanceTimersByTimeAsync(120_000)
    expect(mintTicket).toHaveBeenCalledTimes(1)
    expect(sockets).toHaveLength(1)
  })

  it("ignores stale mintTicket resolution after close() without repopulating capabilities", async () => {
    let resolveMint!: (ticket: {
      ticket: string
      expiresAt: string
      capabilities?: string[]
    }) => void
    const { client, sockets, mintTicket } = makeClient()
    mintTicket.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveMint = resolve
        })
    )

    client.connect()
    client.close()
    expect(client.status()).toBe("idle")
    expect(client.capabilities()).toEqual([])

    resolveMint({
      ticket: "stale-ticket",
      expiresAt: "2030-01-01T00:00:00Z",
      capabilities: [CHAT_COMMAND_CAPABILITY],
    })
    await flush()

    expect(client.status()).toBe("idle")
    expect(client.capabilities()).toEqual([])
    expect(sockets).toHaveLength(0)
  })

  it("ignores stale mintTicket settlement without clearing the active session dialing guard", async () => {
    let resolveFirstMint!: (ticket: {
      ticket: string
      expiresAt: string
      capabilities?: string[]
    }) => void
    let resolveSecondMint!: (ticket: {
      ticket: string
      expiresAt: string
      capabilities?: string[]
    }) => void
    const { client, sockets, mintTicket } = makeClient()
    mintTicket
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirstMint = resolve
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecondMint = resolve
          })
      )

    client.connect()
    client.close()
    client.connect()
    expect(mintTicket).toHaveBeenCalledTimes(2)

    // Stale first session mint resolves while second session is still dialing.
    resolveFirstMint({
      ticket: "stale-ticket",
      expiresAt: "2030-01-01T00:00:00Z",
    })
    await flush()

    // Explicit connect() must still see dialing=true and must not start a third concurrent dial.
    client.connect()
    expect(mintTicket).toHaveBeenCalledTimes(2)

    resolveSecondMint({
      ticket: "fresh-ticket",
      expiresAt: "2030-01-01T00:00:00Z",
    })
    await flush()

    expect(sockets).toHaveLength(1)
    client.close()
  })

  it("reports status transitions to subscribers", async () => {
    const { client, sockets } = makeClient()
    const statuses: ChatSocketStatus[] = []
    client.onStatus((status) => statuses.push(status))

    client.connect()
    await flush()
    sockets[0].open()
    sockets[0].serverClose()
    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    sockets[1].open()
    client.close()

    expect(statuses).toEqual([
      "idle",
      "connecting",
      "open",
      "degraded",
      "open",
      "idle",
    ])
  })
})

// The composer gives a message back only when it was never sent.
describe("a command refused because the account changed", () => {
  const ready = async () => {
    vi.useFakeTimers()
    const { client, sockets } = makeClient()
    client.connect()
    await flush()
    sockets[0].open()
    sockets[0].serverEvent({
      type: "ready",
      protocolVersion: 2,
      capabilities: [CHAT_COMMAND_CAPABILITY],
    })
    await flush()
    return { client, socket: sockets[0] }
  }
  const submit = (client: ReturnType<typeof makeClient>["client"]) =>
    client
      .executeCommand({
        name: "turn.submit",
        target: { graphID: "", threadID: "main" },
        payload: { content: "hi" },
      })
      .catch((error: unknown) => error)

  it("says so when nothing was tried", async () => {
    const { client, socket } = await ready()
    socket.readyState = 3
    mocks.fetchDittoAPIOrThrow.mockRejectedValueOnce(
      new AccountTransitionPendingError()
    )
    expect(await submit(client)).toBeInstanceOf(AccountTransitionPendingError)
    client.close()
  })

  it("does not say so after the socket may have carried it", async () => {
    const { client } = await ready()
    mocks.fetchDittoAPIOrThrow.mockRejectedValueOnce(
      new AccountTransitionPendingError()
    )
    const outcome = submit(client)
    await vi.advanceTimersByTimeAsync(10_000)
    const error = await outcome
    expect(error).not.toBeInstanceOf(AccountTransitionPendingError)
    expect(isUnknownCommandOutcome(error)).toBe(true)
    client.close()
  })
})

describe("REST fallbacks", () => {
  beforeEach(() => {
    vi.spyOn(getActiveAuth(), "currentUser", "get").mockReturnValue({
      uid: "u1",
    } as User)
  })

  it("sends the canonical kg on non-main queue writes", async () => {
    await enqueueChatMessageREST(
      "thread-1",
      {
        clientMessageID: "client-1",
        content: "follow up",
      },
      "app_company_owner"
    )

    const endpoint = mocks.fetchDittoAPIOrThrow.mock
      .calls[0]?.[0] as () => string
    expect(endpoint()).toBe(
      "/api/v5/agents/thread-1/chat/messages?kg=app_company_owner"
    )
  })

  it("marks personal main as an explicit authoritative queue target", async () => {
    await enqueueChatMessageREST(
      "thread-1",
      { clientMessageID: "client-main", content: "follow up" },
      ""
    )

    const endpoint = mocks.fetchDittoAPIOrThrow.mock
      .calls[0]?.[0] as () => string
    expect(endpoint()).toBe("/api/v5/agents/thread-1/chat/messages?kg=")
  })

  it("sends the signed-in sender's Desktop X accounts on a shared agent's REST turn", async () => {
    publishXLocalChatAccounts("u1", [
      { app: "x", id: "11", username: "peyton" },
    ])
    try {
      // ownerUid names the shared agent's owner, not the sender.
      await enqueueChatMessageREST(
        "thread-1",
        { clientMessageID: "client-shared", content: "hi" },
        "",
        "agent-owner"
      )
      const body = mocks.fetchDittoAPIOrThrow.mock.calls[0]?.[2]?.body as {
        metadata?: { localConnectedAccounts?: unknown }
      }
      expect(body.metadata?.localConnectedAccounts).toEqual([
        { app: "x", id: "11", username: "peyton" },
      ])
    } finally {
      clearXLocalChatAccounts()
    }
  })

  it("never sends another account's leftover Desktop X accounts on a REST turn", async () => {
    // Published for the previous signed-in account; the sender is u1.
    publishXLocalChatAccounts("u0", [{ app: "x", id: "11", username: "old" }])
    try {
      await enqueueChatMessageREST(
        "thread-1",
        {
          clientMessageID: "client-switch",
          content: "hi",
          metadata: { localConnectedAccounts: [{ app: "x", id: "11" }] },
        },
        ""
      )
      const body = mocks.fetchDittoAPIOrThrow.mock.calls[0]?.[2]?.body as {
        metadata?: { localConnectedAccounts?: unknown }
      }
      expect(body.metadata?.localConnectedAccounts).toBeUndefined()
    } finally {
      clearXLocalChatAccounts()
    }
  })

  it("returns queue summaries from the REST endpoint", async () => {
    mocks.fetchDittoAPI.mockResolvedValue({
      ok: {
        items: [
          {
            agentID: "main",
            agentTitle: "Main",
            queuedCount: 1,
            runningCount: 0,
            lastActivityAt: "",
          },
        ],
      },
    })

    const result = await listChatQueueSummariesREST()

    expect(mocks.fetchDittoAPI).toHaveBeenCalledWith(
      "/api/v5/agents/chat/queue-summary",
      expect.anything()
    )
    expect(result.items).toHaveLength(1)
  })

  it("degrades to an empty list when the read fails", async () => {
    mocks.fetchDittoAPI.mockResolvedValue({ err: new Error("boom") })

    const result = await listChatQueueSummariesREST()

    expect(result).toEqual({ items: [] })
  })
})

describe("delivery origin forward compatibility", () => {
  it.each(["future-surface", null, 42, { kind: "mcp" }])(
    "retains chat content when origin is unrecognized: %j",
    (messageOrigin) => {
      const frame = ChatSocketEventSchema.parse({
        type: "chat.content",
        streamID: "s",
        messageID: "turn",
        content: "Keep this message",
        messageOrigin,
      })
      expect(frame.content).toBe("Keep this message")
      expect(frame.messageID).toBe("turn")
      expect(frame.messageOrigin).toBeUndefined()
    }
  )
  it("retains the approval outcome origin", () => {
    expect(
      ChatSocketEventSchema.parse({
        type: "stream.start",
        messageOrigin: "approval_outcome",
      }).messageOrigin
    ).toBe("approval_outcome")
  })
  it("retains recognized MCP origin", () => {
    expect(
      ChatSocketEventSchema.parse({
        type: "stream.start",
        messageOrigin: "mcp",
      }).messageOrigin
    ).toBe("mcp")
  })
  it.each([
    "mcp",
    "workflow_authoring",
    "system_notification",
    "background_task",
  ])("retains recognized %s origin", (origin) => {
    expect(
      ChatSocketEventSchema.parse({
        type: "stream.start",
        messageOrigin: origin,
      }).messageOrigin
    ).toBe(origin)
  })
})
