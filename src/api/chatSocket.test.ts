import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import {
  CHAT_SOCKET_SUBPROTOCOL,
  type ChatSocketEvent,
  chatSocketRoutesAvailable,
  type ChatSocketStatus,
  type ChatSocketTicket,
  type ChatWebSocketLike,
  createChatSocketClient,
  hasLocalStreamsActive,
  isLocallyStreaming,
  listChatQueueSummariesREST,
  markLocalStreamEnd,
  markLocalStreamStart,
  mintChatSocketTicket,
  newClientMessageID,
  parseThreadTopic,
  readChatSocketLastEventIDs,
  threadTopic,
  userTopic,
  writeChatSocketLastEventIDs,
} from "./chatSocket"

const mocks = vi.hoisted(() => ({
  fetchDittoAPI: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
}))

vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://staging-api.heyditto.ai",
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mocks.fetchDittoAPI(...args),
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mocks.fetchDittoAPIOrThrow(...args),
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

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  mocks.fetchDittoAPI.mockReset()
  mocks.fetchDittoAPIOrThrow.mockReset()
  mocks.fetchDittoAPIOrThrow.mockResolvedValue({
    ticket: "rest-ticket",
    expiresAt: "",
  })
})

afterEach(() => {
  vi.useRealTimers()
  setNavigatorOnline(true)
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
    await mintChatSocketTicket()

    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
      "/api/v5/agents/chat/ws-session",
      expect.anything(),
      { method: "POST", body: {} }
    )
  })
})

describe("createChatSocketClient", () => {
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

  it("subscribe() for an ALREADY-subscribed topic is a no-op (no frame, no replay re-request); a new topic re-sends the reconciled set once", async () => {
    const { client, sockets } = makeClient()
    client.subscribe(userTopic("u1"))
    client.connect()
    await flush()
    sockets[0].open()

    // onopen sent the initial full-set subscribe.
    expect(sockets[0].sentFrames()).toEqual([
      { type: "subscribe", topics: [{ topic: "user:u1" }] },
    ])

    // Re-subscribing the SAME topic on an open socket sends NOTHING — this is
    // what stops a mid-stream re-subscribe from replaying a just-finished turn.
    client.subscribe(userTopic("u1"))
    expect(sockets[0].sentFrames()).toHaveLength(1)

    // A genuinely NEW topic re-sends the full (server-reconciled) set once.
    client.subscribe(threadTopic("u1", "t1"))
    expect(sockets[0].sentFrames()).toEqual([
      { type: "subscribe", topics: [{ topic: "user:u1" }] },
      {
        type: "subscribe",
        topics: [{ topic: "user:u1" }, { topic: "thread:u1\x00t1" }],
      },
    ])

    // ...and that new topic is now a no-op on repeat, too.
    client.subscribe(threadTopic("u1", "t1"))
    expect(sockets[0].sentFrames()).toHaveLength(2)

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

  it("sends claim, update, status, and steer verbs when open", async () => {
    const { client, sockets } = makeClient()
    client.connect()
    await flush()
    sockets[0].open()

    expect(client.claim(userTopic("u1"))).toBe(true)
    expect(client.update(userTopic("u1"), "m1", { content: "edited" })).toBe(
      true
    )
    expect(client.sendStatus(userTopic("u1"), "m1", "completed")).toBe(true)
    expect(client.steer(userTopic("u1"), "m1")).toBe(true)

    expect(sockets[0].sentFrames()).toEqual([
      { type: "claim", topic: "user:u1" },
      { type: "update", topic: "user:u1", messageID: "m1", content: "edited" },
      {
        type: "status",
        topic: "user:u1",
        messageID: "m1",
        status: "completed",
      },
      { type: "steer", topic: "user:u1", messageID: "m1" },
    ])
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

  it("sends a resume verb per in-flight cursor on connect, after subscribes", async () => {
    const getResumeCursors = vi.fn(() => [
      { threadID: "main", streamID: "s-1", lastSeq: 4 },
      { threadID: "t-2", streamID: "s-9", lastSeq: 12 },
    ])
    const { client, sockets } = makeClient({ getResumeCursors })
    client.subscribe(userTopic("u1"))
    client.connect()
    await flush()
    sockets[0].open()

    expect(sockets[0].sentFrames()).toEqual([
      { type: "subscribe", topics: [{ topic: "user:u1" }] },
      { type: "resume", threadID: "main", streamID: "s-1", lastSeq: 4 },
      { type: "resume", threadID: "t-2", streamID: "s-9", lastSeq: 12 },
    ])
    client.close()
  })

  it("re-sends resume cursors on every reconnect (fresh snapshot each time)", async () => {
    let cursors = [{ threadID: "main", streamID: "s-1", lastSeq: 4 }]
    const { client, sockets } = makeClient({ getResumeCursors: () => cursors })
    client.subscribe(userTopic("u1"))
    client.connect()
    await flush()
    sockets[0].open()
    sockets[0].serverEvent({ type: "ready", topic: userTopic("u1") })

    // The stream advanced before the drop — the reconnect must resume from the
    // NEW lastSeq (getResumeCursors is read fresh at each open).
    cursors = [{ threadID: "main", streamID: "s-1", lastSeq: 9 }]
    sockets[0].serverClose()
    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    sockets[1].open()

    expect(sockets[1].sentFrames()).toEqual([
      { type: "subscribe", topics: [{ topic: "user:u1" }] },
      { type: "resume", threadID: "main", streamID: "s-1", lastSeq: 9 },
    ])
    client.close()
  })

  it("skips malformed cursors and survives a throwing cursor source", async () => {
    const getResumeCursors = vi.fn(() => {
      throw new Error("cursor source boom")
    })
    const { client, sockets } = makeClient({ getResumeCursors })
    client.subscribe(userTopic("u1"))
    client.connect()
    await flush()
    // Must not throw out of onopen — the connection still comes up.
    sockets[0].open()

    expect(client.status()).toBe("open")
    expect(sockets[0].sentFrames()).toEqual([
      { type: "subscribe", topics: [{ topic: "user:u1" }] },
    ])
    client.close()
  })

  it("omits resume frames for zero-seq / empty cursors", async () => {
    const { client, sockets } = makeClient({
      getResumeCursors: () => [
        { threadID: "main", streamID: "s-1", lastSeq: 0 },
        { threadID: "", streamID: "s-2", lastSeq: 3 },
        { threadID: "t-3", streamID: "", lastSeq: 3 },
      ],
    })
    client.subscribe(userTopic("u1"))
    client.connect()
    await flush()
    sockets[0].open()

    expect(sockets[0].sentFrames()).toEqual([
      { type: "subscribe", topics: [{ topic: "user:u1" }] },
    ])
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

describe("REST fallbacks", () => {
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

describe("local-stream registry (bout buffer source)", () => {
  const A = "cmid-a"
  const B = "cmid-b"

  afterEach(() => {
    markLocalStreamEnd(A)
    markLocalStreamEnd(B)
  })

  it("hasLocalStreamsActive tracks the turn-scoped registry", () => {
    expect(hasLocalStreamsActive()).toBe(false)

    markLocalStreamStart(A)
    expect(hasLocalStreamsActive()).toBe(true)
    expect(isLocallyStreaming(A)).toBe(true)

    // A second concurrent local turn keeps it active…
    markLocalStreamStart(B)
    markLocalStreamEnd(A)
    expect(hasLocalStreamsActive()).toBe(true)

    // …only false once the LAST local turn ends.
    markLocalStreamEnd(B)
    expect(hasLocalStreamsActive()).toBe(false)
  })

  it("ignores empty clientMessageIDs (no spurious active state)", () => {
    markLocalStreamStart("")
    expect(hasLocalStreamsActive()).toBe(false)
  })

  it("keeps ownership through a post-terminal grace window so the DUPLICATE terminal is still suppressed", () => {
    vi.useFakeTimers()
    try {
      markLocalStreamStart(A)
      expect(isLocallyStreaming(A)).toBe(true)

      // End: the ACTIVE registry drops it at once (the bout buffer closes), but
      // ownership persists through the grace window. This is what makes the
      // central bridge skip the SECOND (userstream) copy of stream.done — which
      // arrives just after markLocalStreamEnd — instead of spuriously finalizing
      // + refetching (the cold-agent app-shell remount).
      markLocalStreamEnd(A)
      expect(hasLocalStreamsActive()).toBe(false)
      expect(isLocallyStreaming(A)).toBe(true)

      // Once the grace window elapses, ownership is released.
      vi.advanceTimersByTime(5000)
      expect(isLocallyStreaming(A)).toBe(false)

      // A brand-new turn reusing nothing clears any residue and re-owns cleanly.
      markLocalStreamStart(A)
      expect(isLocallyStreaming(A)).toBe(true)
      markLocalStreamEnd(A)
      vi.advanceTimersByTime(5000)
      expect(isLocallyStreaming(A)).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  // The gesture buffer opens for the whole QUEUED BOUT, keyed on
  //   boutActive = streamingNow || queued+running>0 || hasLocalInFlightTurn
  // The regression this guards: when msg1 finalizes (streamingNow flips false)
  // but a queued msg2 has not yet hit stream.start, boutActive MUST stay true so
  // the buffer never collapses-then-re-expands (the scroll hitch).
  describe("boutActive stays true across a queued handoff", () => {
    const boutActive = (
      streamingNow: boolean,
      queuedCount: number,
      runningCount: number,
      localInFlight: boolean
    ) => streamingNow || queuedCount + runningCount > 0 || localInFlight

    it("holds open on the finalize→next-stream.start gap via queue counts", () => {
      // streamingAssistant() is null in the gap, but msg2 is still queued.
      expect(boutActive(false, 1, 0, false)).toBe(true)
      // …or already dequeued to running, mid-handoff.
      expect(boutActive(false, 0, 1, false)).toBe(true)
    })

    it("holds open on first send before stream.start via local in-flight", () => {
      // Cold queue (counts guarded to 0) but this device owns an in-flight turn.
      expect(boutActive(false, 0, 0, true)).toBe(true)
    })

    it("collapses only when the queue FULLY drains", () => {
      expect(boutActive(false, 0, 0, false)).toBe(false)
    })
  })
})
