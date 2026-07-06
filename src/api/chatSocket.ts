/**
 * Realtime chat socket client for the v5 agent-chat WebSocket protocol.
 *
 * Protocol (must match backend):
 * - Ticket: POST /api/v5/agents/chat/ws-session -> { ticket, expiresAt }
 * - Connect: GET /api/v5/agents/chat/ws?ticket=&sinceEventID=&replayActive=
 *   with subprotocol "ditto-agent-chat"
 * - Client verbs: subscribe / enqueue / claim / update / status / resume
 * - Server events: ready / keepalive / subscribed / queue.summary.snapshot /
 *   queue.messages.snapshot / message / stream.start / stream.content /
 *   stream.done / stream.error / prompt.status / sync.required / resume.miss /
 *   error
 * - Topics: "user:<uid>", "thread:<ownerUid>\x00<threadID>", and the unified
 *   fan-out "userstream:<uid>" (every stream frame the user may see, across all
 *   their threads/graphs — see Wave 3 multi-stream ingest)
 * - Per-topic monotonic eventID; resume via sinceEventID; on sync.required
 *   the client drops resume state and callers rehydrate via REST.
 * - Per-STREAM resume (Wave 4): on every (re)connect the client re-sends its
 *   subscription set AND a `resume { threadID, streamID, lastSeq }` verb for each
 *   in-flight stream cursor (supplied by getResumeCursors). The server replays
 *   ring frames with Seq > lastSeq to this connection, or answers with a
 *   `resume.miss { threadID, streamID }` when the stream is unknown/evicted, and
 *   callers rehydrate the durable pair via REST.
 *
 * Pure API layer: no UI imports. Reconnection (exponential backoff w/ jitter,
 * ticket re-mint, online/visibility wakeups) lives inside the client so UI
 * layers only consume events and status.
 */

import { createSignal } from "solid-js"
import { z } from "zod"
import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchDittoAPI, fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { DittoHTTPError } from "@/types/errors"

export const CHAT_SOCKET_SUBPROTOCOL = "ditto-agent-chat"

// ---------------------------------------------------------------------------
// Topics
// ---------------------------------------------------------------------------

/** Separator between ownerUid and threadID inside a thread topic. */
export const THREAD_TOPIC_SEPARATOR = "\x00"

export function userTopic(uid: string): string {
  return `user:${uid}`
}

/**
 * The unified per-user stream fan-out topic (Wave 3). The server publishes
 * EVERY stream frame the user is entitled to see — across all their threads,
 * graphs, and companies — onto this ONE topic, so a single subscription keeps
 * every in-flight turn caught up in the background regardless of which thread
 * is on screen. Kept subscribed for the whole session, like the user topic.
 */
export function userStreamTopic(uid: string): string {
  return `userstream:${uid}`
}

export function threadTopic(ownerUid: string, threadID: string): string {
  return `thread:${ownerUid}${THREAD_TOPIC_SEPARATOR}${threadID}`
}

export function parseThreadTopic(
  topic: string
): { ownerUid: string; threadID: string } | null {
  if (!topic.startsWith("thread:")) return null
  const rest = topic.slice("thread:".length)
  const sep = rest.indexOf(THREAD_TOPIC_SEPARATOR)
  if (sep < 0) return null
  return { ownerUid: rest.slice(0, sep), threadID: rest.slice(sep + 1) }
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const MetadataSchema = z.record(z.string(), z.unknown()).optional().nullable()
const DateStringSchema = z.string().optional().default("")

export const CHAT_SERVER_EVENT_TYPES = [
  "ready",
  "keepalive",
  "subscribed",
  "queue.summary.snapshot",
  "queue.messages.snapshot",
  "message",
  "stream.start",
  "stream.content",
  "stream.done",
  "stream.error",
  "prompt.status",
  "sync.required",
  // Wave 4: the server's answer when a `resume` verb names a stream it no longer
  // has (unknown/evicted from the ring). The client rehydrates the durable pair
  // via REST instead of waiting for a replay that will never come.
  "resume.miss",
  "error",
] as const

export type ChatServerEventType = (typeof CHAT_SERVER_EVENT_TYPES)[number]

/**
 * Server frame. `type` stays an open string (with a typed union of known
 * values above) so new server events degrade gracefully instead of dropping
 * whole frames on the floor.
 */
export const ChatSocketEventSchema = z.object({
  type: z.string(),
  topic: z.string().optional().default(""),
  eventID: z.string().optional().default(""),
  id: z.string().optional().default(""),
  clientMessageID: z.string().optional().default(""),
  messageID: z.string().optional().default(""),
  status: z.string().optional().default(""),
  sequence: z.number().optional().default(0),
  // Wave 3 unified-stream fan-out fields. Every frame on the userstream topic
  // carries the thread/graph it belongs to (so the client can route it to the
  // right thread's buffer without a per-thread topic), plus a stable per-turn
  // `streamID` and a monotonic `seq` (from 1) used to order and DEDUPE frames —
  // the same stream frame is also delivered on the active-thread topic, so seq
  // dedupe is what makes the belt-and-suspenders double subscription safe. Also
  // the substrate for Wave 4 resume (resume-from-lastSeq). All optional so
  // pre-Wave-3 backends (which omit them) degrade to topic-based routing.
  streamID: z.string().optional().default(""),
  seq: z.number().optional().default(0),
  graphID: z.string().optional().default(""),
  threadID: z.string().optional().default(""),
  agentID: z.string().optional().default(""),
  agentTitle: z.string().optional().default(""),
  role: z.string().optional().default(""),
  content: z.string().optional().default(""),
  metadata: MetadataSchema,
  data: z.unknown().optional(),
  error: z.string().optional().default(""),
  createdAt: DateStringSchema,
  updatedAt: DateStringSchema,
})

export const ChatHistorySchema = z.object({
  items: z.array(ChatSocketEventSchema),
})

export const ChatQueueSummarySchema = z.object({
  agentID: z.string(),
  agentTitle: z.string().optional().default(""),
  queuedCount: z.number().optional().default(0),
  runningCount: z.number().optional().default(0),
  lastActivityAt: DateStringSchema,
})

export const ChatQueueSummaryListSchema = z.object({
  items: z.array(ChatQueueSummarySchema),
})

const ChatSocketTicketSchema = z.object({
  ticket: z.string(),
  expiresAt: z.string().optional().default(""),
})

export type ChatSocketEvent = z.infer<typeof ChatSocketEventSchema>
export type ChatHistory = z.infer<typeof ChatHistorySchema>
export type ChatQueueSummary = z.infer<typeof ChatQueueSummarySchema>
export type ChatQueueSummaryList = z.infer<typeof ChatQueueSummaryListSchema>
export type ChatSocketTicket = z.infer<typeof ChatSocketTicketSchema>

export type ChatMessageTerminalStatus = "completed" | "failed" | "canceled"

/**
 * A single in-flight stream's resume cursor: the point up to which this device
 * has already applied frames for `streamID` on `threadID`. Sent as a `resume`
 * verb on every (re)connect so the server replays only `Seq > lastSeq`.
 */
export interface StreamResumeCursor {
  threadID: string
  streamID: string
  lastSeq: number
}

export interface EnqueueChatMessageInput {
  clientMessageID: string
  content: string
  metadata?: Record<string, unknown>
}

/** Idempotency key for enqueue verbs; server dedupes on clientMessageID. */
export function newClientMessageID(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `cmid-${Date.now()}-${Math.random().toString(36).slice(2)}`
  )
}

// ---------------------------------------------------------------------------
// Locally-owned stream registry (turn-scoped, keyed by clientMessageID)
// ---------------------------------------------------------------------------

/**
 * clientMessageIDs whose stream this device is ACTIVELY rendering itself
 * (the composer's just-sent interactive turn, driven by
 * streamAppChatOverSocket). The central ChatSocketContext bridge skips these
 * frames so a turn is rendered by exactly ONE consumer — no double-write.
 *
 * This replaces the old session-keyed `isLocalSessionStreaming` /
 * `kind: "suppress"` dedupe: ownership is now turn-scoped by clientMessageID,
 * which is unambiguous under interleaving (a queued turn dequeued on the same
 * session is a DIFFERENT clientMessageID, so it is still rendered centrally).
 */
const locallyStreamingClientMessageIDs = new Set<string>()

// A local turn's TERMINAL frame (stream.done/error) is fan-delivered TWICE — once
// on the thread topic and once on the userstream fan-out — and reconnect replay
// can resend it later still. The composer unregisters the id the instant it
// processes its OWN copy (markLocalStreamEnd), so without a grace window the
// DUPLICATE terminal arrives a beat later, no longer matches the ownership guard
// in ChatSocketContext, and the central bridge spuriously "finalizes" it: a
// finalizeRemoteStream MISS → clearRemoteStream + a feed refetch. On a cold
// agent that refetch reads the conversation query while pending and suspends the
// app-wide <Suspense>, remounting #main-content and stealing composer focus.
// Keep the id recognized as locally-owned for a short TTL after it ends so every
// duplicate/replayed terminal is still skipped by exactly the one owner.
const LOCAL_STREAM_GRACE_MS = 5000
const recentlyLocalClientMessageIDs = new Map<
  string,
  ReturnType<typeof setTimeout>
>()

function clearGrace(clientMessageID: string): void {
  const timer = recentlyLocalClientMessageIDs.get(clientMessageID)
  if (timer !== undefined) {
    clearTimeout(timer)
    recentlyLocalClientMessageIDs.delete(clientMessageID)
  }
}

export function markLocalStreamStart(clientMessageID: string): void {
  if (!clientMessageID) return
  clearGrace(clientMessageID)
  locallyStreamingClientMessageIDs.add(clientMessageID)
}

export function markLocalStreamEnd(clientMessageID: string): void {
  if (!clientMessageID) return
  if (!locallyStreamingClientMessageIDs.delete(clientMessageID)) return
  // Move to the grace set (populated SYNCHRONOUSLY; the timer only schedules
  // eviction) so a duplicate terminal delivered right after this call is still
  // recognized as locally-owned.
  clearGrace(clientMessageID)
  recentlyLocalClientMessageIDs.set(
    clientMessageID,
    setTimeout(() => {
      recentlyLocalClientMessageIDs.delete(clientMessageID)
    }, LOCAL_STREAM_GRACE_MS)
  )
}

/**
 * True while this device's composer owns the render for `clientMessageID` —
 * either actively streaming OR within the post-terminal grace window (so the
 * duplicate/replayed terminal frame is suppressed by the same one owner).
 */
export function isLocallyStreaming(clientMessageID: string): boolean {
  return (
    !!clientMessageID &&
    (locallyStreamingClientMessageIDs.has(clientMessageID) ||
      recentlyLocalClientMessageIDs.has(clientMessageID))
  )
}

/**
 * True while THIS device's composer owns at least one actively-rendered turn —
 * i.e. we have sent an interactive turn and are between `markLocalStreamStart`
 * and `markLocalStreamEnd`. Used by ChatFeed's "make room" buffer to keep the
 * gesture buffer open across the first-send window BEFORE the central bridge's
 * `stream.start` lands (where `streamingAssistant()` and the queue counts are
 * both still null/zero), so a fresh bout doesn't open with a scroll hitch.
 */
export function hasLocalStreamsActive(): boolean {
  return locallyStreamingClientMessageIDs.size > 0
}

// ---------------------------------------------------------------------------
// Missing-route detector
// ---------------------------------------------------------------------------

const [chatSocketRoutesAvailable, setChatSocketRoutesAvailable] =
  createSignal(true)

/**
 * False when the backend build we're pointed at doesn't serve the v5 chat
 * routes (the router falls through to the Datastar HTML shell). UI layers use
 * this to fall back to polling instead of hammering a route that isn't there.
 */
export { chatSocketRoutesAvailable }

const [chatSocketConnected, setChatSocketConnectedSignal] = createSignal(false)

/**
 * True while the app-session chat socket is OPEN. Published by
 * ChatSocketProvider from the live connection status. Lets non-context hooks —
 * e.g. background job/list pollers — gate their refetch cadence on live socket
 * health WITHOUT depending on the provider tree. Defaults to `false` (poll),
 * the safe fallback, so nothing regresses before the provider mounts or in
 * tests that render a hook in isolation.
 */
export { chatSocketConnected }

/** Publish the app-session socket's open/closed health (ChatSocketProvider only). */
export function publishChatSocketConnected(connected: boolean) {
  setChatSocketConnectedSignal(connected)
}

function isMissingRouteFallback(error: unknown): boolean {
  if (!(error instanceof DittoHTTPError)) return false
  const message = error.message.toLowerCase()
  const bodyText = error.bodyText?.toLowerCase() ?? ""
  return (
    error.status === 200 &&
    message.includes("text/html") &&
    bodyText.includes("datastar")
  )
}

function handleChatReadError(
  scope: string,
  error: unknown
): "disabled" | "transient" {
  if (isMissingRouteFallback(error)) {
    setChatSocketRoutesAvailable(false)
    if (import.meta.env.DEV) {
      console.warn(`[chatSocket] Disabling chat reads for ${scope}:`, error)
    }
    return "disabled"
  }
  if (import.meta.env.DEV) {
    console.warn(`[chatSocket] Chat read failed for ${scope}:`, error)
  }
  return "transient"
}

// ---------------------------------------------------------------------------
// Resume state (per-topic last event IDs, persisted per user)
// ---------------------------------------------------------------------------

const lastEventStoragePrefix = "ditto:chat-socket:last-events:"

export function readChatSocketLastEventIDs(
  userID: string
): Record<string, string> {
  if (!userID || typeof localStorage === "undefined") return {}
  try {
    const raw = localStorage.getItem(lastEventStoragePrefix + userID)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {}
    }
    const result: Record<string, string> = {}
    for (const [topic, eventID] of Object.entries(parsed)) {
      if (typeof eventID === "string" && eventID) result[topic] = eventID
    }
    return result
  } catch {
    return {}
  }
}

export function writeChatSocketLastEventIDs(
  userID: string,
  lastEventIDs: Record<string, string>
) {
  if (!userID || typeof localStorage === "undefined") return
  try {
    localStorage.setItem(
      lastEventStoragePrefix + userID,
      JSON.stringify(lastEventIDs)
    )
  } catch {
    // Best-effort resume state. Private browsing/storage failures must not
    // affect chat delivery.
  }
}

export function clearChatSocketLastEventIDs(userID: string) {
  if (!userID || typeof localStorage === "undefined") return
  try {
    localStorage.removeItem(lastEventStoragePrefix + userID)
  } catch {
    // Best-effort.
  }
}

// ---------------------------------------------------------------------------
// Ticket + URL
// ---------------------------------------------------------------------------

/**
 * Mint a short-lived WS ticket. Auth rides on fetchWithDittoHeaders, which
 * fetches a fresh Firebase ID token per call — so re-minting on every
 * reconnect also refreshes auth.
 */
export async function mintChatSocketTicket(): Promise<ChatSocketTicket> {
  const session = await fetchDittoAPIOrThrow(
    "/api/v5/agents/chat/ws-session",
    ChatSocketTicketSchema,
    { method: "POST", body: {} }
  )
  setChatSocketRoutesAvailable(true)
  return session
}

export interface ChatSocketConnectOptions {
  sinceEventID?: string
  replayActiveStreams?: boolean
}

export function chatSocketURL(
  ticket: string,
  options: ChatSocketConnectOptions = {}
): string {
  const baseURL = new URL(getAPIBaseURL())
  baseURL.protocol = baseURL.protocol === "https:" ? "wss:" : "ws:"
  baseURL.pathname = "/api/v5/agents/chat/ws"
  const params = new URLSearchParams()
  params.set("ticket", ticket)
  if (options.sinceEventID) params.set("sinceEventID", options.sinceEventID)
  if (options.replayActiveStreams) params.set("replayActive", "true")
  baseURL.search = params.toString()
  return baseURL.toString()
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export type ChatSocketStatus = "idle" | "connecting" | "open" | "degraded"

/** Minimal WebSocket surface so tests and platforms can inject their own. */
export interface ChatWebSocketLike {
  readyState: number
  send(data: string): void
  close(code?: number, reason?: string): void
  onopen: (() => void) | null
  onmessage: ((event: { data: unknown }) => void) | null
  onerror: ((event: unknown) => void) | null
  onclose: ((event: unknown) => void) | null
}

const WS_OPEN = 1

export interface ChatSocketClientOptions {
  /** Authenticated user's uid; scopes resume state and the user topic. */
  userID: string
  /** Ask the server to replay active streams on (re)connect. */
  replayActiveStreams?: boolean
  /** Override ticket minting (tests). Defaults to mintChatSocketTicket. */
  mintTicket?: () => Promise<ChatSocketTicket>
  /** Override socket construction (tests / native platforms). */
  webSocketFactory?: (url: string, protocols: string[]) => ChatWebSocketLike
  /** Reconnect backoff bounds. Defaults: 1s..30s. */
  minReconnectDelayMs?: number
  maxReconnectDelayMs?: number
  /** Cap on frames buffered while the socket isn't open. Default 200. */
  maxPendingSends?: number
  /** Jitter source (tests). Defaults to Math.random. */
  random?: () => number
  /**
   * In-flight stream cursors to RESUME on every (re)connect (Wave 4). Called
   * once per open, right after the subscription set is re-sent; the client emits
   * one `resume { threadID, streamID, lastSeq }` verb per returned cursor. Reads
   * are best-effort — a throw is swallowed so a cursor-source hiccup can't break
   * the connection. Omitted → no per-stream resume (e.g. tests without streams).
   */
  getResumeCursors?: () => StreamResumeCursor[]
}

export interface ChatSocketClient {
  /** Start connecting (no-op if already started). */
  connect(): void
  /** Stop for good: closes the socket, cancels reconnects, goes idle. */
  close(): void
  status(): ChatSocketStatus
  /** Subscribe to status changes; fires immediately with current status. */
  onStatus(listener: (status: ChatSocketStatus) => void): () => void
  /** Subscribe to all server events (including keepalive/sync.required). */
  onEvent(listener: (event: ChatSocketEvent) => void): () => void
  /**
   * Add a topic to the subscription set. Sends a subscribe frame now if the
   * socket is open; the whole set is re-sent on every reconnect with each
   * topic's last-seen eventID.
   */
  subscribe(topic: string): void
  /** Remove a topic from the resubscribe set (local bookkeeping only). */
  unsubscribe(topic: string): void
  subscribedTopics(): string[]
  lastEventID(topic: string): string
  enqueue(topic: string, input: EnqueueChatMessageInput): boolean
  claim(topic: string): boolean
  update(
    topic: string,
    messageID: string,
    input: { content: string; metadata?: Record<string, unknown> }
  ): boolean
  sendStatus(
    topic: string,
    messageID: string,
    status: ChatMessageTerminalStatus
  ): boolean
  /**
   * Interrupt the in-flight turn and run an ALREADY-QUEUED message now. Unlike
   * sendStatus/update (which mutate a queued row in place) this preempts the
   * running turn, so it needs its own verb. Returns whether the frame was
   * sent/buffered (mirrors enqueue).
   */
  steer(topic: string, messageID: string): boolean
}

const PERSIST_DEBOUNCE_MS = 250
// A hung ws-session mint must not pin `dialing=true` forever (that permanently
// blocks all reconnection). Bound it and fall through to the reconnect path.
const MINT_TICKET_TIMEOUT_MS = 30_000

export function createChatSocketClient(
  options: ChatSocketClientOptions
): ChatSocketClient {
  if (import.meta.env.VITE_SIMULATOR) {
    return createSimulatorChatSocketClient(options)
  }

  const {
    userID,
    replayActiveStreams = false,
    mintTicket = mintChatSocketTicket,
    webSocketFactory = (url, protocols) =>
      new WebSocket(url, protocols) as unknown as ChatWebSocketLike,
    minReconnectDelayMs = 1_000,
    maxReconnectDelayMs = 30_000,
    maxPendingSends = 200,
    random = Math.random,
    getResumeCursors,
  } = options

  let started = false
  let session = 0
  let status: ChatSocketStatus = "idle"
  let socket: ChatWebSocketLike | null = null
  let socketOpen = false
  let attempts = 0
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let persistTimer: ReturnType<typeof setTimeout> | null = null
  let dialing = false

  const topics = new Set<string>()
  const lastEventIDs = readChatSocketLastEventIDs(userID)
  const pendingSends: string[] = []
  const statusListeners = new Set<(status: ChatSocketStatus) => void>()
  const eventListeners = new Set<(event: ChatSocketEvent) => void>()

  function setStatus(next: ChatSocketStatus) {
    if (status === next) return
    status = next
    for (const listener of [...statusListeners]) {
      try {
        listener(next)
      } catch (error) {
        if (import.meta.env.DEV) {
          console.error("[chatSocket] status listener failed:", error)
        }
      }
    }
  }

  function emitEvent(event: ChatSocketEvent) {
    for (const listener of [...eventListeners]) {
      try {
        listener(event)
      } catch (error) {
        if (import.meta.env.DEV) {
          console.error("[chatSocket] event listener failed:", error)
        }
      }
    }
  }

  function schedulePersist() {
    if (persistTimer !== null) return
    persistTimer = setTimeout(() => {
      persistTimer = null
      writeChatSocketLastEventIDs(userID, lastEventIDs)
    }, PERSIST_DEBOUNCE_MS)
  }

  function flushPersist() {
    if (persistTimer !== null) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
    writeChatSocketLastEventIDs(userID, lastEventIDs)
  }

  function clearReconnectTimer() {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
  }

  function isOnline(): boolean {
    return typeof navigator === "undefined" || navigator.onLine !== false
  }

  function teardownSocket() {
    if (!socket) return
    const closing = socket
    socket = null
    socketOpen = false
    closing.onopen = null
    closing.onmessage = null
    closing.onerror = null
    closing.onclose = null
    try {
      closing.close()
    } catch {
      // Already closed.
    }
  }

  function sendFrame(frame: Record<string, unknown>): boolean {
    if (!started) return false
    const payload = JSON.stringify(frame)
    if (socket && socketOpen && socket.readyState === WS_OPEN) {
      socket.send(payload)
      return true
    }
    if (pendingSends.length >= maxPendingSends) return false
    pendingSends.push(payload)
    return true
  }

  // The server's subscribe handler treats each frame as the FULL desired topic
  // set (it reads `topics` and UNSUBSCRIBES anything not in it), so we must send
  // the whole set in ONE frame keyed `topics`. Sending one `{topic}` frame per
  // topic (the old shape) left `topics` empty server-side, so thread topics
  // never registered and only the auto-subscribed `user:` topic delivered —
  // which is why queued-message stream frames never reached the client.
  function sendFullSubscribe(target: ChatWebSocketLike) {
    // Nothing desired yet → no frame (the server auto-keeps the personal topic).
    if (topics.size === 0) return
    const topicSubs = [...topics].map((topic) => {
      const sub: Record<string, unknown> = { topic }
      const sinceEventID = lastEventIDs[topic]
      if (sinceEventID) sub.sinceEventID = sinceEventID
      return sub
    })
    target.send(JSON.stringify({ type: "subscribe", topics: topicSubs }))
  }

  function sendSubscribes(target: ChatWebSocketLike) {
    sendFullSubscribe(target)
  }

  // Wave 4 per-stream resume: after the subscription set is re-sent, replay each
  // in-flight cursor so the server re-delivers only the frames this device hasn't
  // applied (Seq > lastSeq), or answers resume.miss. Runs on the initial connect
  // AND every reconnect (a refresh seeds the cursors from sessionStorage). The
  // cursor read is best-effort: a throw must not abort the (re)connect.
  function sendResumeFrames(target: ChatWebSocketLike) {
    if (!getResumeCursors) return
    let cursors: StreamResumeCursor[]
    try {
      cursors = getResumeCursors()
    } catch (error) {
      if (import.meta.env.DEV) {
        console.warn("[chatSocket] resume cursor read failed:", error)
      }
      return
    }
    for (const cursor of cursors) {
      if (!cursor.threadID || !cursor.streamID || cursor.lastSeq <= 0) continue
      target.send(
        JSON.stringify({
          type: "resume",
          threadID: cursor.threadID,
          streamID: cursor.streamID,
          lastSeq: cursor.lastSeq,
        })
      )
    }
  }

  function scheduleReconnect() {
    if (!started || reconnectTimer !== null || dialing) return
    if (!isOnline() || !chatSocketRoutesAvailable()) {
      // Parked: an online/visibility wakeup (or explicit connect()) resumes.
      return
    }
    attempts += 1
    const exponent = Math.min(attempts - 1, 31)
    const base = Math.min(
      maxReconnectDelayMs,
      minReconnectDelayMs * 2 ** exponent
    )
    const delay = base / 2 + random() * (base / 2)
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      void openConnection()
    }, delay)
  }

  async function openConnection() {
    if (!started || dialing || socket) return
    if (!isOnline()) {
      setStatus("degraded")
      return
    }
    const mySession = session
    dialing = true
    setStatus(attempts === 0 ? "connecting" : "degraded")

    let ticket: ChatSocketTicket
    let mintTimer: ReturnType<typeof setTimeout> | undefined
    try {
      // Fresh ticket every dial: tickets are single-use and short-lived, and
      // minting re-derives a fresh Firebase ID token. Race a timeout so a
      // hung/unresponsive request can't strand the client in "dialing".
      ticket = await Promise.race([
        mintTicket(),
        new Promise<never>((_, reject) => {
          mintTimer = setTimeout(
            () => reject(new Error("ws-session mint timed out")),
            MINT_TICKET_TIMEOUT_MS
          )
        }),
      ])
      // Any successful mint proves the chat routes exist on this backend.
      setChatSocketRoutesAvailable(true)
    } catch (error) {
      dialing = false
      if (!started || session !== mySession) return
      setStatus("degraded")
      if (handleChatReadError("ws-session", error) === "disabled") {
        // Backend build has no chat routes; stop hammering. connect() or an
        // online/visibility wakeup after a deploy can try again.
        return
      }
      scheduleReconnect()
      return
    } finally {
      clearTimeout(mintTimer)
    }
    if (!started || session !== mySession) {
      dialing = false
      return
    }

    const sinceEventID = lastEventIDs[userTopic(userID)] ?? ""
    let ws: ChatWebSocketLike
    try {
      ws = webSocketFactory(
        chatSocketURL(ticket.ticket, {
          sinceEventID: sinceEventID || undefined,
          replayActiveStreams,
        }),
        [CHAT_SOCKET_SUBPROTOCOL]
      )
    } catch (error) {
      dialing = false
      if (!started || session !== mySession) return
      if (import.meta.env.DEV) {
        console.warn("[chatSocket] WebSocket construction failed:", error)
      }
      setStatus("degraded")
      scheduleReconnect()
      return
    }
    dialing = false
    socket = ws

    ws.onopen = () => {
      if (socket !== ws || !started) return
      socketOpen = true
      sendSubscribes(ws)
      // Resume in-flight streams AFTER (re)subscribing so the server has the
      // topic set registered before it replays ring frames for this connection.
      sendResumeFrames(ws)
      for (const payload of pendingSends.splice(0)) {
        ws.send(payload)
      }
      setStatus("open")
    }
    ws.onmessage = (message) => {
      if (socket !== ws || !started) return
      if (typeof message.data !== "string") return
      let raw: unknown
      try {
        raw = JSON.parse(message.data)
      } catch {
        // Ignore malformed frames; the next well-formed event resyncs state.
        return
      }
      const parsed = ChatSocketEventSchema.safeParse(raw)
      if (!parsed.success) return
      handleServerEvent(parsed.data)
    }
    ws.onerror = () => {
      // onclose always follows; reconnect is handled there.
    }
    ws.onclose = () => {
      if (socket !== ws || !started) return
      socket = null
      socketOpen = false
      setStatus("degraded")
      scheduleReconnect()
    }
  }

  function handleServerEvent(event: ChatSocketEvent) {
    if (event.type === "ready") {
      // Server-confirmed session: reset backoff only once the server accepts
      // us, so an accept-then-drop loop still backs off.
      attempts = 0
    }
    if (event.type === "sync.required") {
      // We missed events beyond the server's replay window. Drop resume state
      // so the next (re)connect starts clean; listeners rehydrate via REST.
      if (event.topic) {
        delete lastEventIDs[event.topic]
      } else {
        for (const topic of Object.keys(lastEventIDs)) {
          delete lastEventIDs[topic]
        }
      }
      flushPersist()
    } else if (event.eventID && event.topic) {
      // Server guarantees per-topic monotonic delivery; last write wins.
      lastEventIDs[event.topic] = event.eventID
      schedulePersist()
    }
    emitEvent(event)
  }

  function reconnectNow() {
    if (!started || socketOpen || dialing) return
    clearReconnectTimer()
    attempts = 0
    void openConnection()
  }

  function handleOnline() {
    reconnectNow()
  }

  function handleOffline() {
    if (!started) return
    clearReconnectTimer()
    teardownSocket()
    flushPersist()
    setStatus("degraded")
  }

  function handleVisibilityChange() {
    if (typeof document === "undefined") return
    if (document.visibilityState === "hidden") {
      flushPersist()
      return
    }
    if (status === "degraded") reconnectNow()
  }

  function addLifecycleListeners() {
    if (typeof window !== "undefined") {
      window.addEventListener("online", handleOnline)
      window.addEventListener("offline", handleOffline)
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange)
    }
  }

  function removeLifecycleListeners() {
    if (typeof window !== "undefined") {
      window.removeEventListener("online", handleOnline)
      window.removeEventListener("offline", handleOffline)
    }
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleVisibilityChange)
    }
  }

  return {
    connect() {
      if (started) {
        // Explicit connect while degraded/parked retries immediately.
        if (!socket && !dialing) {
          clearReconnectTimer()
          attempts = 0
          void openConnection()
        }
        return
      }
      started = true
      session += 1
      attempts = 0
      addLifecycleListeners()
      void openConnection()
    },
    close() {
      if (!started) return
      started = false
      session += 1
      dialing = false
      removeLifecycleListeners()
      clearReconnectTimer()
      teardownSocket()
      pendingSends.length = 0
      flushPersist()
      setStatus("idle")
    },
    status: () => status,
    onStatus(listener) {
      statusListeners.add(listener)
      try {
        listener(status)
      } catch (error) {
        if (import.meta.env.DEV) {
          console.error("[chatSocket] status listener failed:", error)
        }
      }
      return () => statusListeners.delete(listener)
    },
    onEvent(listener) {
      eventListeners.add(listener)
      return () => eventListeners.delete(listener)
    },
    subscribe(topic) {
      // A per-call subscribe for an ALREADY-tracked topic is a strict no-op: no
      // frame, no replay re-request. Re-sending the full set (each topic with
      // its sinceEventID) would ask the server to REPLAY every subscribed topic,
      // and a mid-stream trigger (the active-thread effect re-running, a churny
      // sessions invalidation) would then replay a just-finished turn and could
      // re-open a ghost slot — today only the store's seq high-water marks absorb
      // those dupes. Only a genuinely NEW topic sends a frame. The reconnect path
      // (onopen → sendFullSubscribe) still re-sends the whole set on a fresh
      // socket, which is correct: a new socket has delivered nothing yet.
      if (!topic || topics.has(topic)) return
      topics.add(topic)
      // Send the FULL set (server reconciles to it). Not open: resent in onopen.
      if (socket && socketOpen && socket.readyState === WS_OPEN) {
        sendFullSubscribe(socket)
      }
    },
    unsubscribe() {
      // Intentionally ADDITIVE: keep thread subscriptions for the session and
      // never drop them here. The server's subscribe reconciler drops whatever
      // is absent from a received set, so shrinking the set (then re-sending it
      // on the next subscribe) races the churny ChatSocketContext effect: after
      // each turn's `["sessions"]` invalidation, activeThreadId()/activeKgID()
      // can transiently flip, re-running the effect and — if we dropped — killing
      // the live thread subscription mid-stream (the "streams stop after 1-2
      // messages" bug). Extra subscriptions are harmless (the FE renders only the
      // active thread; off-thread frames are ignored/rehydrated) and are exactly
      // the multi-stream direction. The set is re-sent verbatim on reconnect.
    },
    subscribedTopics: () => [...topics],
    lastEventID: (topic) => lastEventIDs[topic] ?? "",
    enqueue(topic, input) {
      return sendFrame({
        type: "enqueue",
        topic,
        clientMessageID: input.clientMessageID,
        content: input.content,
        metadata: input.metadata,
      })
    },
    claim(topic) {
      return sendFrame({ type: "claim", topic })
    },
    update(topic, messageID, input) {
      return sendFrame({
        type: "update",
        topic,
        messageID,
        content: input.content,
        metadata: input.metadata,
      })
    },
    sendStatus(topic, messageID, statusValue) {
      return sendFrame({
        type: "status",
        topic,
        messageID,
        status: statusValue,
      })
    },
    steer(topic, messageID) {
      return sendFrame({ type: "steer", topic, messageID })
    },
  }
}

/**
 * Simulator stub: no network. Reports open immediately, acks subscribes with
 * `subscribed` events, and emits a synthetic `message` echo for enqueues so
 * simulator flows can exercise the happy path.
 */
function createSimulatorChatSocketClient(
  options: ChatSocketClientOptions
): ChatSocketClient {
  let status: ChatSocketStatus = "idle"
  const topics = new Set<string>()
  const statusListeners = new Set<(status: ChatSocketStatus) => void>()
  const eventListeners = new Set<(event: ChatSocketEvent) => void>()
  let sequence = 0

  function setStatus(next: ChatSocketStatus) {
    if (status === next) return
    status = next
    for (const listener of [...statusListeners]) {
      try {
        listener(next)
      } catch (error) {
        if (import.meta.env.DEV) {
          console.error("[chatSocket] status listener failed:", error)
        }
      }
    }
  }

  function emit(partial: Record<string, unknown>) {
    sequence += 1
    const parsed = ChatSocketEventSchema.safeParse({
      eventID: String(sequence),
      ...partial,
    })
    if (!parsed.success) return
    const event = parsed.data
    queueMicrotask(() => {
      for (const listener of [...eventListeners]) listener(event)
    })
  }

  return {
    connect() {
      if (status === "open") return
      setStatus("open")
      emit({ type: "ready", topic: userTopic(options.userID) })
    },
    close() {
      setStatus("idle")
    },
    status: () => status,
    onStatus(listener) {
      statusListeners.add(listener)
      listener(status)
      return () => statusListeners.delete(listener)
    },
    onEvent(listener) {
      eventListeners.add(listener)
      return () => eventListeners.delete(listener)
    },
    subscribe(topic) {
      if (!topic || topics.has(topic)) return
      topics.add(topic)
      emit({ type: "subscribed", topic })
    },
    unsubscribe(topic) {
      topics.delete(topic)
    },
    subscribedTopics: () => [...topics],
    lastEventID: () => "",
    enqueue(topic, input) {
      emit({
        type: "message",
        topic,
        clientMessageID: input.clientMessageID,
        messageID: input.clientMessageID,
        id: input.clientMessageID,
        role: "user",
        status: "queued",
        content: input.content,
        metadata: input.metadata,
      })
      return true
    },
    claim: () => true,
    update: () => true,
    sendStatus: () => true,
    steer(topic, messageID) {
      // Echo the steered row as running so simulator panels reflect the promote.
      emit({
        type: "message",
        topic,
        id: messageID,
        messageID,
        status: "running",
        role: "user",
      })
      return true
    },
  }
}

// ---------------------------------------------------------------------------
// REST fallbacks (agent-scoped v5 queue routes)
// ---------------------------------------------------------------------------

const emptyChatHistory: ChatHistory = { items: [] }
const emptyChatQueueSummaryList: ChatQueueSummaryList = { items: [] }

export function enqueueChatMessageREST(
  agentID: string,
  input: EnqueueChatMessageInput
) {
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/${encodeURIComponent(agentID || "main")}/chat/messages`,
    ChatSocketEventSchema,
    { method: "POST", body: input }
  )
}

export async function listChatMessagesREST(
  agentID: string
): Promise<ChatHistory> {
  const result = await fetchDittoAPI(
    () =>
      `/api/v5/agents/${encodeURIComponent(agentID || "main")}/chat/messages`,
    ChatHistorySchema
  )
  if (result.err) {
    handleChatReadError(`messages:${agentID || "main"}`, result.err)
    return emptyChatHistory
  }
  return result.ok
}

export function editQueuedChatMessageREST(
  agentID: string,
  messageID: string,
  input: { content: string; metadata?: Record<string, unknown> }
) {
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/${encodeURIComponent(
        agentID || "main"
      )}/chat/messages/${encodeURIComponent(messageID)}`,
    ChatSocketEventSchema,
    { method: "PATCH", body: input }
  )
}

export function claimChatMessageREST(agentID: string) {
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/${encodeURIComponent(
        agentID || "main"
      )}/chat/messages/claim`,
    ChatSocketEventSchema,
    { method: "POST", body: {} }
  )
}

export function updateChatMessageStatusREST(
  agentID: string,
  messageID: string,
  status: ChatMessageTerminalStatus
) {
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/${encodeURIComponent(
        agentID || "main"
      )}/chat/messages/${encodeURIComponent(messageID)}`,
    ChatSocketEventSchema,
    { method: "PATCH", body: { status } }
  )
}

export function cancelChatMessageREST(agentID: string, messageID: string) {
  return updateChatMessageStatusREST(agentID, messageID, "canceled")
}

/**
 * REST fallback for the socket `steer` verb: interrupt the running turn and run
 * an already-queued message now. Used when the socket isn't open.
 */
export function steerChatMessageREST(agentID: string, messageID: string) {
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/${encodeURIComponent(
        agentID || "main"
      )}/chat/messages/steer`,
    ChatSocketEventSchema,
    { method: "POST", body: { messageID } }
  )
}

export async function listChatQueueSummariesREST(): Promise<ChatQueueSummaryList> {
  const result = await fetchDittoAPI(
    "/api/v5/agents/chat/queue-summary",
    ChatQueueSummaryListSchema
  )
  if (result.err) {
    handleChatReadError("summary", result.err)
    return emptyChatQueueSummaryList
  }
  return result.ok
}
