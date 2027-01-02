import {
  getSharedAgentForThread,
  isSharedOwnerPending,
  waitForSharedOwner,
} from "@/api/agentShares"
import { MessageContextSchema } from "@/types/messageContext"
import type { MessageMention } from "@/api/LLM"
import {
  MentionChainSchema,
  MessageMentionSchema,
  RespondingAgentSchema,
} from "@/api/workflowSuggestions"
/**
 * Realtime chat socket client for the v5 agent-chat WebSocket protocol.
 *
 * Protocol (must match backend):
 * - Ticket: POST /api/v5/agents/chat/ws-session -> { ticket, expiresAt }
 * - Connect: GET /api/v5/agents/chat/ws?ticket=&sinceEventID=&replayActive=
 *   with subprotocol "ditto-agent-chat"
 * - Client verbs: subscribe / enqueue / claim / update / status
 * - Server events: ready / keepalive / subscribed / queue.summary.snapshot /
 *   queue.messages.snapshot / message / stream.start / chat.content /
 *   chat.usage / workflow.suggestion /
 *   reasoning.content / reasoning.complete / stream.done / stream.error /
 *   prompt.status / compaction.status / connector.messages.updated /
 *   connector.threads.updated / sync.required / error
 * - Topics: "user:<uid>" and "thread:<ownerUid>\x00<threadID>"; the server
 *   also always keeps "userstream:<uid>" (every turn stream the user may see,
 *   plus after-turn frames such as workflow.suggestion, which carry no
 *   streamID/seq and are delivered as they arrive)
 * - Per-topic monotonic eventID; resume via sinceEventID; on sync.required
 *   the client drops resume state and callers rehydrate via REST.
 *
 * Pure API layer: no UI imports. Reconnection (exponential backoff w/ jitter,
 * ticket re-mint, online/visibility wakeups) lives inside the client so UI
 * layers only consume events and status.
 */

import { createSignal } from "solid-js"
import { z } from "zod"
import type { User } from "firebase/auth"
import { getToken } from "@/api/auth"
import { getActiveAuth } from "@/lib/firebase"
import {
  AccountTransitionPendingError,
  requireAccount,
  requireCurrentAccount,
} from "@/lib/principalGate"
import { getErrorStatus } from "@/types/errors"
import { getAPIBaseURL } from "@/firebaseConfig"
import {
  LAST_EVENTS_STORAGE_PREFIX,
  onAccountStorageForgotten,
} from "@/lib/accountStorage"
import { isBlockedAccountError } from "@/lib/blockedAccount"
import { APP_VERSION, getDeviceID } from "@/lib/deviceId"
import { fetchEventSource } from "@/lib/fetch-event-source"
import { fetchDittoAPI, fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { getNativeEventSourceFetch } from "@/lib/nativeStreamingFetch"
import { getPlatformString } from "@/lib/platform"
import { DittoHTTPError } from "@/types/errors"
import { withDesktopMusicMetadata } from "@/desktop/desktopMusicTools"
import { withDesktopObsidianMetadata } from "@/desktop/desktopObsidianTools"
import { withXLocalChatAccountsMetadata } from "@/desktop/xLocalChatAccounts"

export const CHAT_SOCKET_SUBPROTOCOL = "ditto-agent-chat"

// ---------------------------------------------------------------------------
// Topics
// ---------------------------------------------------------------------------

/** Separator between ownerUid and threadID inside a thread topic. */
export const THREAD_TOPIC_SEPARATOR = "\x00"

export function userTopic(uid: string): string {
  return `user:${uid}`
}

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
  "chat.content",
  "chat.emote",
  "chat.progress",
  "chat.usage",
  "workflow.suggestion",
  "chat.card.updated",
  "chat.compaction",
  "chat.user_message",
  "seed.memories",
  "reasoning.content",
  "reasoning.complete",
  "tool.call.progress",
  "tool.call.completed",
  "tool.result",
  "image.partial",
  "image.completed",
  "artifact.present",
  "prompt.moderation",
  "model.routing",
  "pair.created",
  "stream.done",
  "stream.chat.done",
  "stream.error",
  "prompt.status",
  "compaction.status",
  "background.task.status",
  "account_merge.updated",
  "connector.messages.updated",
  "connector.threads.updated",
  "connector.connection.updated",
  "connector.typing",
  "group.message",
  "group.stream.start",
  "group.stream.delta",
  "group.stream.done",
  "group.participants.updated",
  "command.ack",
  "command.nack",
  "resume.miss",
  "sync.required",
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
  commandID: z.string().optional(),
  turnID: z.string().optional(),
  clientMessageID: z.string().optional().default(""),
  messageID: z.string().optional().default(""),
  streamID: z.string().optional().default(""),
  graphID: z.string().optional().default(""),
  threadID: z.string().optional().default(""),
  status: z.string().optional().default(""),
  seq: z.number().optional().default(0),
  sequence: z.number().optional().default(0),
  revision: z.number().optional(),
  protocolVersion: z.number().optional(),
  capabilities: z.array(z.string()).optional(),
  agentID: z.string().optional().default(""),
  // First-class agent that owns the frame's thread (chat_agents.id). `agentID`
  // stays the thread id for routing/dedup; this is the agent-level key.
  chatAgentID: z.string().optional(),
  authorUID: z.string().optional().default(""),
  agentTitle: z.string().optional().default(""),
  role: z.string().optional().default(""),
  content: z.string().optional().default(""),
  messageContext: MessageContextSchema.optional().catch(undefined),
  mentions: z.array(MessageMentionSchema).optional().catch(undefined),
  respondingAgent: RespondingAgentSchema.optional().catch(undefined),
  mentionChain: MentionChainSchema.optional().catch(undefined),
  // Server-owned delivery origins the live feed draws differently. Anything
  // else is dropped, never trusted as a label. approval_outcome is the turn
  // the backend starts once a card's decision lands (DITTO-2468);
  // system_notification is Ditto speaking first from account state
  // (DITTO-2784).
  messageOrigin: z
    .enum([
      "mcp",
      "approval_outcome",
      "workflow_authoring",
      "system_notification",
      "background_task",
    ])
    .optional()
    .catch(undefined),
  metadata: MetadataSchema,
  data: z.unknown().optional(),
  error: z.string().optional().default(""),
  code: z.string().optional(),
  // Error reference (backend request id / error_events.ref) for failures.
  ref: z.string().optional(),
  retryable: z.boolean().optional(),
  // The turn failed on the person's own API key in a way Ditto billing
  // fallback would answer; the failure card may offer to turn it on.
  byokFallback: z.boolean().optional(),
  // The organization whose monthly spending limit refused the turn.
  spendLimitCompanyId: z.string().optional(),
  createdAt: DateStringSchema,
  updatedAt: DateStringSchema,
  failedAt: z.string().optional(),
})

/**
 * The agent a frame belongs to for agent-level bookkeeping (sidebar folders,
 * per-agent indicators): the first-class agent id when the backend sends it,
 * else the thread id (which is its own agent's main thread on older backends).
 */
export function chatEventAgentKey(event: {
  chatAgentID?: string
  agentID?: string
  threadID?: string
}): string {
  return event.chatAgentID || event.agentID || event.threadID || ""
}

export const ChatHistorySchema = z.object({
  items: z.array(ChatSocketEventSchema),
})

export const ChatQueueSummarySchema = z.object({
  graphID: z.string().optional().default(""),
  agentID: z.string(),
  chatAgentID: z.string().optional(),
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
  protocolVersion: z.number().optional(),
  capabilities: z.array(z.string()).optional(),
})

export const CHAT_COMMAND_CAPABILITY = "chat_commands_v2"
export const CHAT_FAILED_TURN_RETRY_CAPABILITY = "failed_turn_retry_v1"
export const CONNECTOR_MESSAGE_EVENTS_CAPABILITY = "connector_message_events_v1"
export const CHAT_PROGRESS_CAPABILITY = "chat_progress_v1"
export const CHAT_DRAFT_EMOTE_CAPABILITY = "draft_emote_v1"

export interface DraftEmoteInput {
  graphID: string
  threadID: string
  content: string
  draftSeq: number
}

export const CHAT_COMMAND_NAMES = [
  "turn.submit",
  "turn.retry",
  "turn.cancel",
] as const

export type ChatCommandName = (typeof CHAT_COMMAND_NAMES)[number]

export interface ChatCommandTarget {
  graphID?: string
  threadID: string
  agentOwner?: string
}

export interface ChatCommandInput {
  commandID?: string
  name: ChatCommandName
  target: ChatCommandTarget
  payload: Record<string, unknown>
  expectedRevision?: number
}

export interface ChatCommandRequest extends ChatCommandInput {
  commandID: string
}

export const ChatCommandResultSchema = z.object({
  turnID: z.string(),
  messageID: z.string(),
  disposition: z.string().optional().default(""),
  leaseID: z.string().optional().default(""),
  message: ChatSocketEventSchema,
  messages: z.array(ChatSocketEventSchema).optional().default([]),
  revision: z.number().optional().default(0),
  queuePosition: z.number().optional().default(0),
})

export type ChatCommandResult = z.infer<typeof ChatCommandResultSchema>

export class ChatCommandError extends Error {
  readonly code: string
  readonly retryable: boolean

  constructor(event: ChatSocketEvent) {
    super(event.error || "The chat command was rejected.")
    this.name = "ChatCommandError"
    this.code = event.code ?? ""
    this.retryable = event.retryable ?? false
  }
}

/** The server is still executing this commandID: ask again, never resend new. */
export function isCommandInProgress(error: unknown): boolean {
  return (
    error instanceof ChatCommandError && error.code === "command_in_progress"
  )
}

/**
 * The answer to `turn.cancel` for a turn that is no longer queued or running:
 * it finished, failed or was stopped already, so there is nothing to stop.
 */
export function isTurnAlreadyOver(error: unknown): boolean {
  return error instanceof ChatCommandError && error.code === "turn_not_editable"
}

/**
 * A rejection the server made deliberately and will make again: the turn was
 * NOT accepted. Everything else after dispatch (timeouts, a dropped socket, a
 * network error, an answer we could not read, a retryable nack) may leave it
 * unknown whether the server has the turn; see `isUnknownCommandOutcome`.
 */
export function isDefinitiveCommandRejection(error: unknown): boolean {
  return (
    error instanceof ChatCommandError &&
    !error.retryable &&
    error.code !== "command_in_progress"
  )
}

/**
 * After dispatch, a failure that says nothing about whether the server has
 * the turn: a timeout, a dropped socket, a network error, a gateway error in
 * front of the API, or a retryable nack. The backend answers
 * `temporarily_unavailable` (retryable) when its transaction commit fails,
 * and a failed commit may still have landed, so a retryable nack does not
 * prove the turn was refused. `command_in_progress` is excluded: the caller
 * treats it as accepted. A non-retryable nack, or a response the API itself
 * produced, is a real answer.
 */
export function isUnknownCommandOutcome(error: unknown): boolean {
  if (error instanceof ChatCommandError)
    return error.retryable && error.code !== "command_in_progress"
  const status = getErrorStatus(error)
  return status === undefined || status === 408 || status >= 502
}

export function chatCommandResult(
  event: ChatSocketEvent | null | undefined
): ChatCommandResult | null {
  if (!event || event.type !== "command.ack") return null
  const parsed = ChatCommandResultSchema.safeParse(event.data)
  return parsed.success ? parsed.data : null
}

export type ChatSocketEvent = z.infer<typeof ChatSocketEventSchema>
export type ChatHistory = z.infer<typeof ChatHistorySchema>
export type ChatQueueSummary = z.infer<typeof ChatQueueSummarySchema>
export type ChatQueueSummaryList = z.infer<typeof ChatQueueSummaryListSchema>
export type ChatSocketTicket = z.infer<typeof ChatSocketTicketSchema>

export type ChatMessageTerminalStatus = "completed" | "failed" | "canceled"

export interface EnqueueChatMessageInput {
  clientMessageID: string
  content: string
  metadata?: Record<string, unknown>
  mentions?: MessageMention[]
}

/** Idempotency key for enqueue verbs; server dedupes on clientMessageID. */
export function newClientMessageID(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `cmid-${Date.now()}-${Math.random().toString(36).slice(2)}`
  )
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
const [chatSocketCapabilities, setChatSocketCapabilitiesSignal] = createSignal<
  readonly string[]
>([])
const [connectorProjectionRevision, setConnectorProjectionRevision] =
  createSignal(0)

/**
 * True while the app-session chat socket is OPEN. Published by
 * ChatSocketProvider from the live connection status. Lets non-context hooks —
 * e.g. background job/list pollers — gate their refetch cadence on live socket
 * health WITHOUT depending on the provider tree. Defaults to `false` (poll),
 * the safe fallback, so nothing regresses before the provider mounts or in
 * tests that render a hook in isolation.
 */
export {
  chatSocketCapabilities,
  chatSocketConnected,
  connectorProjectionRevision,
}

/** Publish the app-session socket's open/closed health (ChatSocketProvider only). */
export function publishChatSocketConnected(connected: boolean) {
  setChatSocketConnectedSignal(connected)
}

/** Publish negotiated socket capabilities for hooks outside the provider. */
export function publishChatSocketCapabilities(capabilities: readonly string[]) {
  setChatSocketCapabilitiesSignal(
    [...new Set(capabilities.filter(Boolean))].sort()
  )
}

/** Notify non-query connector settings resources that durable rows changed. */
export function publishConnectorProjectionUpdated() {
  setConnectorProjectionRevision((revision) => revision + 1)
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
  // Asking again won't unblock the account; a wakeup or reload may try once.
  if (isBlockedAccountError(error)) return "disabled"
  if (import.meta.env.DEV) {
    console.warn(`[chatSocket] Chat read failed for ${scope}:`, error)
  }
  return "transient"
}

// ---------------------------------------------------------------------------
// Resume state (per-topic last event IDs, persisted per user)
// ---------------------------------------------------------------------------

export function readChatSocketLastEventIDs(
  userID: string
): Record<string, string> {
  if (!userID || typeof localStorage === "undefined") return {}
  try {
    const raw = localStorage.getItem(LAST_EVENTS_STORAGE_PREFIX + userID)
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
      LAST_EVENTS_STORAGE_PREFIX + userID,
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
    localStorage.removeItem(LAST_EVENTS_STORAGE_PREFIX + userID)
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
export async function mintChatSocketTicket(
  userID?: string
): Promise<ChatSocketTicket> {
  const session = await fetchDittoAPIOrThrow(
    "/api/v5/agents/chat/ws-session",
    ChatSocketTicketSchema,
    { method: "POST", body: {}, expectedUserID: userID }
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

export async function executeChatCommandREST(
  command: ChatCommandRequest,
  userID?: string
): Promise<ChatSocketEvent> {
  command = musicCommand(command, userID)
  const event = await fetchDittoAPIOrThrow(
    "/api/v5/agents/chat/commands",
    ChatSocketEventSchema,
    // A command that waited (for an ack, a retry or a reconnect) must not run as
    // whoever is signed in by then.
    { method: "POST", body: command, expectedUserID: userID }
  )
  if (event.type === "command.nack") throw new ChatCommandError(event)
  if (event.type !== "command.ack") {
    throw new Error("The server returned an invalid chat command response.")
  }
  return event
}

function newChatCommandID(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `command-${Date.now()}-${Math.random().toString(36).slice(2)}`
  )
}

function musicCommand(
  command: ChatCommandRequest,
  userID?: string
): ChatCommandRequest {
  if (command.name !== "turn.submit") return command
  const value = command.payload.metadata
  const metadata =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined
  const current = withXLocalChatAccountsMetadata(
    withDesktopObsidianMetadata(
      withDesktopMusicMetadata(metadata, getAPIBaseURL(), userID),
      getAPIBaseURL(),
      userID
    ),
    userID
  )
  return {
    ...command,
    payload: {
      ...command.payload,
      metadata: current,
    },
  }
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
}

export interface ChatSocketClient {
  /** Start connecting (no-op if already started). */
  connect(): void
  /** Stop for good: closes the socket, cancels reconnects, goes idle. */
  close(): void
  status(): ChatSocketStatus
  /** Subscribe to status changes; fires immediately with current status. */
  onStatus(listener: (status: ChatSocketStatus) => void): () => void
  /** Subscribe to protocol capability negotiation; fires immediately. */
  onCapabilities(
    listener: (capabilities: readonly string[]) => void
  ): () => void
  capabilities(): readonly string[]
  supports(capability: string): boolean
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
  /** Execute one correlated, idempotent v2 command over WS or REST fallback. */
  executeCommand(command: ChatCommandInput): Promise<ChatSocketEvent>
  enqueue(topic: string, input: EnqueueChatMessageInput): boolean
  sendStatus(
    topic: string,
    messageID: string,
    status: ChatMessageTerminalStatus
  ): boolean
  /**
   * Ask the backend decision model to classify the caller's unsent composer
   * draft over the open WebSocket. Ephemeral: never queued if the socket is
   * closed; returns false when the caller should fall back or skip.
   */
  sendDraftEmote(input: DraftEmoteInput): boolean
}

const PERSIST_DEBOUNCE_MS = 250
const CHAT_COMMAND_ACK_TIMEOUT_MS = 8_000
/** Retries of a command the server reports as still executing (~7.5s total). */
const CHAT_COMMAND_IN_PROGRESS_RETRIES = 5
const CHAT_COMMAND_IN_PROGRESS_RETRY_MS = 500
// A hung ws-session mint must not pin `dialing=true` forever (that permanently
// blocks all reconnection). Bound it and fall through to the reconnect path.
const MINT_TICKET_TIMEOUT_MS = 30_000

class ChatSocketUnavailableError extends Error {}

function simulatorRealSocketRequested(): boolean {
  if (typeof window === "undefined") return false
  try {
    if (new URLSearchParams(window.location.search).get("simWs") === "1")
      return true
    return window.localStorage?.getItem("ditto-simulator-real-ws") === "1"
  } catch {
    return false
  }
}

interface PendingChatCommand {
  resolve: (event: ChatSocketEvent) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

interface ChatStreamSequenceState {
  lastSeq: number
  pending: Map<number, ChatSocketEvent>
  resumeRequested: boolean
  terminal: boolean
  graphID: string
  threadID: string
  /** The queue turn this stream answers, to match its `message` frames. */
  turnID: string
}

/**
 * How long a queue row's `message completed` frame waits for its stream's
 * terminal frame before it is delivered anyway. After a reconnect the server
 * replays the user topic (which carries the completion) before the thread
 * topic and the resume reply (which carry the missed answer text and
 * `stream.done`); those follow within a few hundred milliseconds.
 */
export const CHAT_COMPLETION_REPLAY_GRACE_MS = 2_500

function isStreamTerminalType(type: string): boolean {
  return (
    type === "stream.done" ||
    type === "stream.chat.done" ||
    type === "stream.error"
  )
}

interface DeferredQueueCompletion {
  events: ChatSocketEvent[]
  timer: ReturnType<typeof setTimeout>
}

export function createChatSocketClient(
  options: ChatSocketClientOptions
): ChatSocketClient {
  // Simulator builds use a local stub client unless the real transport is
  // requested (`?simWs=1` or localStorage "ditto-simulator-real-ws"), in which
  // case the real client below dials the in-page scenario simulator's
  // ditto-agent-chat server (src/devtools/scenarios/agentChat.ts).
  if (import.meta.env.VITE_SIMULATOR && !simulatorRealSocketRequested()) {
    return createSimulatorChatSocketClient(options)
  }

  const {
    userID,
    replayActiveStreams = false,
    mintTicket = () => mintChatSocketTicket(userID),
    webSocketFactory = (url, protocols) =>
      new WebSocket(url, protocols) as unknown as ChatWebSocketLike,
    minReconnectDelayMs = 1_000,
    maxReconnectDelayMs = 30_000,
    maxPendingSends = 200,
    random = Math.random,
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
  let backgrounded = false

  const topics = new Set<string>()
  const requestedTopics = new Set<string>()
  const topicRetryTimers = new Map<string, ReturnType<typeof setTimeout>>()
  // A rejection is terminal for this subscription attempt. Keeping it in the
  // full desired set retries it whenever ANY other topic changes or we reconnect.
  // Only still-requested topics get bounded automatic retries. Retained,
  // off-screen topics must not be revived by reconnect/visibility wakeups.
  const deniedTopics = new Map<string, { attempts: number; retryAt: number }>()
  const activeStreams = new Set<string>()
  const lastEventIDs = readChatSocketLastEventIDs(userID)
  const pendingSends: string[] = []
  const pendingCommands = new Map<string, PendingChatCommand>()
  const turnEventFallbacks = new Map<string, AbortController>()
  const streamSequences = new Map<string, ChatStreamSequenceState>()
  const deferredCompletions = new Map<string, DeferredQueueCompletion>()
  const statusListeners = new Set<(status: ChatSocketStatus) => void>()
  const capabilityListeners = new Set<
    (capabilities: readonly string[]) => void
  >()
  const eventListeners = new Set<(event: ChatSocketEvent) => void>()
  let negotiatedCapabilities: string[] = []

  function setCapabilities(next: readonly string[]) {
    const normalized = [...new Set(next.filter(Boolean))].sort()
    if (
      normalized.length === negotiatedCapabilities.length &&
      normalized.every(
        (capability, index) => capability === negotiatedCapabilities[index]
      )
    ) {
      return
    }
    negotiatedCapabilities = normalized
    for (const listener of [...capabilityListeners]) {
      listener(negotiatedCapabilities)
    }
  }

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

  function streamSequenceState(
    event: ChatSocketEvent
  ): ChatStreamSequenceState {
    let state = streamSequences.get(event.streamID)
    if (!state) {
      state = {
        lastSeq: 0,
        pending: new Map(),
        resumeRequested: false,
        terminal: false,
        graphID: event.graphID,
        threadID:
          event.threadID || parseThreadTopic(event.topic)?.threadID || "",
        turnID: event.turnID || event.messageID || "",
      }
      streamSequences.set(event.streamID, state)
      // Bound completed-stream dedupe state for long-running app sessions.
      if (streamSequences.size > 256) {
        const oldest = streamSequences.keys().next().value
        if (oldest) streamSequences.delete(oldest)
      }
    } else {
      if (!state.graphID && event.graphID) state.graphID = event.graphID
      if (!state.threadID && event.threadID) state.threadID = event.threadID
      if (!state.turnID) state.turnID = event.turnID || event.messageID || ""
    }
    return state
  }

  // DITTO-2041: a queue row's `message completed` that arrives while its
  // stream is still open means the stream frames between the client's last
  // seq and `stream.done` are still to come (on a reconnect the server
  // replays the user topic first). Delivered now, listeners take it for a
  // lost `stream.done`: they finalize from the partial answer and refetch.
  // Hold it until the stream's terminal frame is delivered, a resume.miss
  // says the frames are gone, or the grace period ends — and ask for the
  // missing frames in case no resume is already on its way.
  function deferQueueCompletion(event: ChatSocketEvent): boolean {
    if (event.type !== "message" || event.status !== "completed") return false
    const turnID = event.turnID || event.messageID || event.id
    if (!turnID) return false
    let streamID = ""
    for (const [id, state] of streamSequences) {
      // Keep the newest: a retried turn can leave an older open stream.
      if (!state.terminal && state.turnID === turnID) streamID = id
    }
    if (!streamID) return false
    const deferred = deferredCompletions.get(streamID)
    if (deferred) {
      deferred.events.push(event)
      return true
    }
    deferredCompletions.set(streamID, {
      events: [event],
      timer: setTimeout(
        () => releaseQueueCompletions(streamID),
        CHAT_COMPLETION_REPLAY_GRACE_MS
      ),
    })
    const state = streamSequences.get(streamID)
    if (state) requestStreamResume(streamID, state)
    return true
  }

  function releaseQueueCompletions(streamID: string) {
    const deferred = deferredCompletions.get(streamID)
    if (!deferred) return
    deferredCompletions.delete(streamID)
    clearTimeout(deferred.timer)
    for (const event of deferred.events) deliverServerEvent(event)
  }

  function clearDeferredCompletions() {
    for (const deferred of deferredCompletions.values()) {
      clearTimeout(deferred.timer)
    }
    deferredCompletions.clear()
  }

  function requestStreamResume(
    streamID: string,
    state: ChatStreamSequenceState
  ) {
    if (state.resumeRequested || !socketOpen) return
    state.resumeRequested = true
    sendFrame({
      type: "resume",
      graphID: state.graphID,
      threadID: state.threadID,
      streamID,
      lastSeq: state.lastSeq,
    })
  }

  function orderedStreamEvents(event: ChatSocketEvent): ChatSocketEvent[] {
    if (!event.streamID || !event.seq) return [event]
    const state = streamSequenceState(event)
    if (event.seq <= state.lastSeq || state.pending.has(event.seq)) return []
    state.pending.set(event.seq, event)
    const ready: ChatSocketEvent[] = []
    let next = state.pending.get(state.lastSeq + 1)
    while (next) {
      state.pending.delete(state.lastSeq + 1)
      state.lastSeq += 1
      ready.push(next)
      if (isStreamTerminalType(next.type)) {
        state.terminal = true
      }
      next = state.pending.get(state.lastSeq + 1)
    }
    if (state.pending.size > 0) {
      requestStreamResume(event.streamID, state)
    } else {
      state.resumeRequested = false
    }
    return ready
  }

  function resumeActiveStreams(target: ChatWebSocketLike) {
    const resumes = [...streamSequences.entries()]
      .filter(([, state]) => !state.terminal)
      .map(([streamID, state]) => ({
        graphID: state.graphID,
        threadID: state.threadID,
        streamID,
        lastSeq: state.lastSeq,
      }))
    if (resumes.length > 0) {
      target.send(JSON.stringify({ type: "resume", resumes }))
    }
  }

  function rejectPendingCommands(error: Error) {
    for (const [commandID, pending] of pendingCommands) {
      clearTimeout(pending.timer)
      pendingCommands.delete(commandID)
      pending.reject(error)
    }
  }

  function settlePendingCommand(event: ChatSocketEvent): boolean {
    if (!event.commandID) return false
    const pending = pendingCommands.get(event.commandID)
    if (!pending) return false
    pendingCommands.delete(event.commandID)
    clearTimeout(pending.timer)
    if (event.type === "command.nack") {
      pending.reject(new ChatCommandError(event))
    } else {
      pending.resolve(event)
    }
    return true
  }

  async function startTurnEventFallback(turnID: string) {
    if (!turnID || turnEventFallbacks.has(turnID)) return
    const controller = new AbortController()
    turnEventFallbacks.set(turnID, controller)
    try {
      const token = await getToken(undefined, controller.signal)
      if (token.err) throw token.err
      if (!token.ok) throw new Error("Unable to authenticate chat stream")
      // This client belongs to one account; another may be signed in by now.
      if (token.ok.userID !== userID) return
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token.ok.token}`,
        "X-Device-ID": getDeviceID(),
        "X-App-Version": APP_VERSION,
        "X-Platform": getPlatformString(),
      }
      await fetchEventSource(
        `${getAPIBaseURL()}/api/v5/agents/chat/turns/${encodeURIComponent(turnID)}/events`,
        {
          headers,
          signal: controller.signal,
          fetch: getNativeEventSourceFetch(),
          openWhenHidden: true,
          onopen: async (response) => {
            if (!response.ok) {
              throw new Error(`Chat event stream failed (${response.status})`)
            }
          },
          onmessage: (message) => {
            let raw: unknown
            try {
              raw = JSON.parse(message.data)
            } catch {
              return
            }
            const parsed = ChatSocketEventSchema.safeParse(raw)
            if (!parsed.success) return
            handleServerEvent(parsed.data)
            if (
              parsed.data.type === "stream.done" ||
              parsed.data.type === "stream.error"
            ) {
              controller.abort()
            }
          },
        }
      )
    } catch (error) {
      if (!controller.signal.aborted && import.meta.env.DEV) {
        console.warn("[chatSocket] Turn SSE fallback failed:", error)
      }
    } finally {
      turnEventFallbacks.delete(turnID)
    }
  }

  function commandOverSocket(
    command: ChatCommandRequest
  ): Promise<ChatSocketEvent> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingCommands.delete(command.commandID)
        reject(
          new ChatSocketUnavailableError(
            "Chat command acknowledgement timed out"
          )
        )
      }, CHAT_COMMAND_ACK_TIMEOUT_MS)
      pendingCommands.set(command.commandID, { resolve, reject, timer })
      const sent = sendFrame({ type: "command", ...command })
      if (!sent) {
        clearTimeout(timer)
        pendingCommands.delete(command.commandID)
        reject(new ChatSocketUnavailableError("Chat socket is unavailable"))
      }
    })
  }

  /**
   * The same commandID retried after a socket drop or ack timeout can reach
   * the server while the first copy is still executing; it answers
   * `command_in_progress`. That is not a rejection (DITTO-2541): the command
   * is being carried out, and the server replays its one canonical result
   * once it commits. Ask again with the SAME commandID until it settles.
   */
  async function commandOverRESTUntilSettled(
    command: ChatCommandRequest,
    maybeSent: boolean
  ): Promise<ChatSocketEvent> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await commandOverREST(command)
      } catch (error) {
        // Refused here, but an earlier try may have reached the server.
        if (
          error instanceof AccountTransitionPendingError &&
          (maybeSent || attempt > 0)
        )
          throw new ChatSocketUnavailableError("Chat command outcome unknown")
        if (
          !isCommandInProgress(error) ||
          attempt >= CHAT_COMMAND_IN_PROGRESS_RETRIES ||
          !started
        )
          throw error
        await new Promise((resolve) =>
          setTimeout(resolve, CHAT_COMMAND_IN_PROGRESS_RETRY_MS * (attempt + 1))
        )
        if (!started) throw error
      }
    }
  }

  async function commandOverREST(
    command: ChatCommandRequest
  ): Promise<ChatSocketEvent> {
    const event = await executeChatCommandREST(command, userID)
    const result = chatCommandResult(event)
    const messages = result?.messages ?? []
    if (messages.length > 0) {
      for (const message of messages) handleServerEvent(message)
    } else if (result?.message) {
      handleServerEvent(result.message)
    }
    if (result?.turnID && command.name === "turn.submit") {
      void startTurnEventFallback(result.turnID)
    }
    return event
  }

  // The account left this device: closing must not store its record again.
  let forgotten = false
  const stopWatchingAccount = onAccountStorageForgotten((uid) => {
    if (uid !== userID) return
    forgotten = true
    if (persistTimer !== null) clearTimeout(persistTimer)
    persistTimer = null
  })

  function schedulePersist() {
    if (forgotten || persistTimer !== null) return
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
    if (!forgotten) writeChatSocketLastEventIDs(userID, lastEventIDs)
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

  function isBackgrounded(): boolean {
    return (
      backgrounded ||
      (typeof document !== "undefined" && document.visibilityState === "hidden")
    )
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

  function parkBackgroundSocketIfIdle(): boolean {
    if (!started || !isBackgrounded() || activeStreams.size > 0) return false
    clearReconnectTimer()
    teardownSocket()
    flushPersist()
    setStatus("degraded")
    return true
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

  function scheduleReconnect() {
    if (!started || reconnectTimer !== null || dialing) return
    if (!isOnline() || isBackgrounded() || !chatSocketRoutesAvailable()) {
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
    if (!isOnline() || isBackgrounded()) {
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
      // Guard stale mint settlements before touching shared session state
      // (TLA+ counterexamples: connect -> close -> mintResolve repopulated
      // capabilities while idle; connect -> close -> connect -> mint1Resolve/Reject
      // cleared dialing for the active session).
      if (!started || session !== mySession) return
      // Any successful mint proves the chat routes exist on this backend.
      setChatSocketRoutesAvailable(true)
      // Capabilities are negotiated per dial. Clear stale capabilities when
      // reconnecting through an older backend that omits this field; the
      // server's ready frame can still add capabilities after the socket opens.
      setCapabilities(ticket.capabilities ?? [])
    } catch (error) {
      if (!started || session !== mySession) return
      dialing = false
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
    if (isBackgrounded()) {
      dialing = false
      setStatus("degraded")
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
      resumeActiveStreams(ws)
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
      rejectPendingCommands(
        new ChatSocketUnavailableError("Chat socket disconnected")
      )
      setStatus("degraded")
      scheduleReconnect()
    }
  }

  function clearTopicRetry(topic: string) {
    const timer = topicRetryTimers.get(topic)
    if (timer !== undefined) clearTimeout(timer)
    topicRetryTimers.delete(topic)
  }

  function scheduleTopicRetry(topic: string) {
    const denied = deniedTopics.get(topic)
    if (
      !started ||
      !requestedTopics.has(topic) ||
      !denied ||
      denied.attempts > 3 ||
      topicRetryTimers.has(topic)
    )
      return
    topicRetryTimers.set(
      topic,
      setTimeout(
        () => {
          topicRetryTimers.delete(topic)
          if (!started || !requestedTopics.has(topic)) return
          topics.add(topic)
          if (socket && socketOpen && socket.readyState === WS_OPEN) {
            sendFullSubscribe(socket)
          }
        },
        Math.max(0, denied.retryAt - Date.now())
      )
    )
  }

  function handleServerEvent(event: ChatSocketEvent) {
    if (
      event.type === "error" &&
      event.code === "topic_forbidden" &&
      event.topic
    ) {
      const previous = deniedTopics.get(event.topic)
      // Unsolicited duplicates neither restart backoff nor touch storage.
      const hadTopic = topics.delete(event.topic)
      const hadCursor = Object.hasOwn(lastEventIDs, event.topic)
      if (previous && !hadTopic && !hadCursor) return
      const attempts = (previous?.attempts ?? 0) + 1
      deniedTopics.set(event.topic, {
        attempts,
        retryAt:
          Date.now() +
          Math.min(300_000, 30_000 * 2 ** Math.min(attempts - 1, 4)),
      })
      delete lastEventIDs[event.topic]
      if (hadCursor) flushPersist()
      clearTopicRetry(event.topic)
      scheduleTopicRetry(event.topic)
      // One error reaches the toast/inbox per rejected topic, even if the
      // backend supplied a fresh reference for each frame. Healthy topics and
      // the socket stay connected; no reconnect can fix an authorization denial.
      if (!previous) emitEvent(event)
      // Denials are not replayable data: even an eventID must not restore
      // the cursor that was just removed.
      return
    }
    if (event.type === "subscribed" && event.topic) {
      deniedTopics.delete(event.topic)
      clearTopicRetry(event.topic)
    }
    // Transport cursors are per TOPIC, while stream rendering is deduped by
    // (streamID, seq) across the thread + userstream fan-out. Record the raw
    // frame before stream dedupe so both topic cursors advance even when the
    // second application-level copy is intentionally dropped.
    recordTransportCursor(event)
    if (event.type === "resume.miss" && event.streamID) {
      const state = streamSequences.get(event.streamID)
      streamSequences.delete(event.streamID)
      const turnID = event.turnID || state?.turnID || ""
      emitEvent({
        ...event,
        graphID: event.graphID || state?.graphID || "",
        threadID: event.threadID || state?.threadID || "",
        ...(turnID ? { turnID } : {}),
      })
      // The missed frames are gone; the completion is now the only signal.
      releaseQueueCompletions(event.streamID)
      return
    }
    if (deferQueueCompletion(event)) return
    for (const ready of orderedStreamEvents(event)) {
      deliverServerEvent(ready)
      if (
        ready.streamID &&
        isStreamTerminalType(ready.type) &&
        deferredCompletions.has(ready.streamID)
      ) {
        // Release in a later task, as a live completion arrives. A listener
        // refetches the conversation on completion, and a refetch started in
        // the same task as the terminal frame holds the whole render (the
        // finished reply included) until that read returns.
        const streamID = ready.streamID
        const deferred = deferredCompletions.get(streamID)!
        clearTimeout(deferred.timer)
        deferred.timer = setTimeout(() => releaseQueueCompletions(streamID), 0)
      }
    }
  }

  function recordTransportCursor(event: ChatSocketEvent) {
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
      return
    }
    if (event.eventID && event.topic) {
      // Event IDs are monotonic per topic. A stream frame can have the same
      // canonical database ID on several topics; each cursor still owns it.
      lastEventIDs[event.topic] = event.eventID
      schedulePersist()
    }
  }

  function deliverServerEvent(event: ChatSocketEvent) {
    if (event.type === "ready") {
      // Server-confirmed session: reset backoff only once the server accepts
      // us, so an accept-then-drop loop still backs off.
      attempts = 0
      setCapabilities(event.capabilities ?? [])
    }
    if (event.type === "command.ack" || event.type === "command.nack") {
      settlePendingCommand(event)
    }
    if (event.type === "stream.start" && event.streamID) {
      activeStreams.add(event.streamID)
    }
    emitEvent(event)
    if (
      (event.type === "stream.done" ||
        event.type === "stream.chat.done" ||
        event.type === "stream.error") &&
      event.streamID
    ) {
      activeStreams.delete(event.streamID)
      parkBackgroundSocketIfIdle()
    }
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
    rejectPendingCommands(new ChatSocketUnavailableError("Chat went offline"))
    flushPersist()
    setStatus("degraded")
  }

  function handleVisibilityChange() {
    if (typeof document === "undefined") return
    if (document.visibilityState === "hidden") {
      backgrounded = true
      parkBackgroundSocketIfIdle()
      return
    }
    backgrounded = false
    reconnectNow()
  }

  function handlePageHide() {
    backgrounded = true
    parkBackgroundSocketIfIdle()
  }

  function handlePageShow() {
    backgrounded = false
    if (!isBackgrounded()) reconnectNow()
  }

  function addLifecycleListeners() {
    if (typeof window !== "undefined") {
      window.addEventListener("online", handleOnline)
      window.addEventListener("offline", handleOffline)
      window.addEventListener("pagehide", handlePageHide)
      window.addEventListener("pageshow", handlePageShow)
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange)
    }
  }

  function removeLifecycleListeners() {
    if (typeof window !== "undefined") {
      window.removeEventListener("online", handleOnline)
      window.removeEventListener("offline", handleOffline)
      window.removeEventListener("pagehide", handlePageHide)
      window.removeEventListener("pageshow", handlePageShow)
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
      for (const topic of topicRetryTimers.keys()) clearTopicRetry(topic)
      teardownSocket()
      rejectPendingCommands(
        new ChatSocketUnavailableError("Chat socket closed")
      )
      for (const controller of turnEventFallbacks.values()) controller.abort()
      turnEventFallbacks.clear()
      clearDeferredCompletions()
      pendingSends.length = 0
      activeStreams.clear()
      backgrounded = false
      flushPersist()
      stopWatchingAccount()
      setCapabilities([])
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
    onCapabilities(listener) {
      capabilityListeners.add(listener)
      listener(negotiatedCapabilities)
      return () => capabilityListeners.delete(listener)
    },
    capabilities: () => negotiatedCapabilities,
    supports: (capability) => negotiatedCapabilities.includes(capability),
    onEvent(listener) {
      eventListeners.add(listener)
      return () => eventListeners.delete(listener)
    },
    subscribe(topic) {
      if (!topic) return
      requestedTopics.add(topic)
      if (topics.has(topic)) return
      const denied = deniedTopics.get(topic)
      if (denied && Date.now() < denied.retryAt) {
        scheduleTopicRetry(topic)
        return
      }
      clearTopicRetry(topic)
      topics.add(topic)
      // Send the FULL set (server reconciles to it). Not open: resent in onopen.
      if (socket && socketOpen && socket.readyState === WS_OPEN) {
        sendFullSubscribe(socket)
      }
    },
    unsubscribe(topic) {
      requestedTopics.delete(topic)
      clearTopicRetry(topic)
      // A retry queued while offline has not been accepted; do not carry it
      // into a later reconnect after the caller has left this thread.
      if (deniedTopics.has(topic)) topics.delete(topic)
      // Intentionally ADDITIVE: keep thread subscriptions for the session and
      // never drop them here. The server's subscribe reconciler drops whatever
      // is absent from a received set, so shrinking the set (then re-sending it
      // on the next subscribe) races the churny ChatSocketContext effect: after
      // each turn's `["sessions"]` invalidation, activeThreadId()/activeKgID()
      // can transiently flip, re-running the effect and — if we dropped — killing
      // the live thread subscription mid-stream (the "streams stop after 1-2
      // messages" bug). Retained topics are pruned on topic_forbidden so a
      // removed thread cannot poison subsequent subscribe sets. Off-thread
      // streams still receive their terminal frames.
    },
    subscribedTopics: () => [...topics],
    lastEventID: (topic) => lastEventIDs[topic] ?? "",
    async executeCommand(input) {
      if (!negotiatedCapabilities.includes(CHAT_COMMAND_CAPABILITY)) {
        throw new Error("This backend does not support chat commands.")
      }
      const command: ChatCommandRequest = {
        ...input,
        commandID: input.commandID || newChatCommandID(),
      }
      const localCommand = musicCommand(command, options.userID)
      let maybeSent = false
      if (socket && socketOpen && socket.readyState === WS_OPEN) {
        try {
          maybeSent = true
          return await commandOverSocket(localCommand)
        } catch (error) {
          if (
            !(
              error instanceof ChatSocketUnavailableError ||
              isCommandInProgress(error)
            ) ||
            !started
          ) {
            throw error
          }
        }
      }
      // Same commandID throughout: a retry of command_in_progress asks about
      // this very command, never submits a new one.
      return commandOverRESTUntilSettled(localCommand, maybeSent)
    },
    enqueue(topic, input) {
      return sendFrame({
        type: "enqueue",
        topic,
        clientMessageID: input.clientMessageID,
        content: input.content,
        ...(input.mentions?.length ? { mentions: input.mentions } : {}),
        metadata: withXLocalChatAccountsMetadata(
          withDesktopObsidianMetadata(
            withDesktopMusicMetadata(
              input.metadata,
              getAPIBaseURL(),
              options.userID
            ),
            getAPIBaseURL(),
            options.userID
          ),
          options.userID
        ),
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
    sendDraftEmote(input) {
      if (
        !started ||
        !socket ||
        !socketOpen ||
        socket.readyState !== WS_OPEN ||
        !negotiatedCapabilities.includes(CHAT_DRAFT_EMOTE_CAPABILITY)
      ) {
        return false
      }
      try {
        socket.send(
          JSON.stringify({
            type: "draft.emote",
            graphID: input.graphID,
            threadID: input.threadID,
            content: input.content,
            draftSeq: input.draftSeq,
          })
        )
        return true
      } catch {
        return false
      }
    },
  }
}

/**
 * Simulator stub: no network. Reports open immediately, acks subscribes with
 * `subscribed` events, and emits a synthetic `message` echo for enqueues so
 * simulator flows can exercise the happy path.
 */
/**
 * Simulator only: the most recent stub client's `emit`, so
 * `window.__dittoSimulator.emitChatFrame(...)` can inject a server frame
 * (e.g. a `compaction.status`) into the live event listeners.
 */
let simulatorEmitFrame: ((partial: Record<string, unknown>) => void) | null =
  null

export function emitSimulatorChatFrame(partial: Record<string, unknown>) {
  if (!import.meta.env.VITE_SIMULATOR || !simulatorEmitFrame) return false
  simulatorEmitFrame(partial)
  return true
}

const SIMULATOR_CAPABILITIES = [CHAT_DRAFT_EMOTE_CAPABILITY] as const

function classifySimulatorDraftEmote(content: string): {
  mood: string
  motion: string
} {
  const lower = content.toLowerCase()
  if (
    /angry|furious|mad|pissed|annoyed|hate|frustrated|unacceptable/.test(lower)
  ) {
    return { mood: "stern", motion: "" }
  }
  if (
    /sad|cry|crying|heartbroken|depressed|lonely|sorry|miss you|devastated/.test(
      lower
    )
  ) {
    return { mood: "sad", motion: "" }
  }
  if (
    /let's go|lets go|crush it|motivat|unstoppable|we got this|ship it|pump|grind/.test(
      lower
    )
  ) {
    return { mood: "determined", motion: "" }
  }
  if (
    /celebrat|\bwon\b|milestone|birthday|congrats|promoted/.test(lower) &&
    !/tired|sleepy|exhausted|late night|yawn/.test(lower)
  ) {
    return { mood: "celebrate", motion: "hop" }
  }
  if (/urgent|outage|emergency|broken prod|deadline/.test(lower)) {
    return { mood: "alarm", motion: "shake" }
  }
  if (/oh no|shocked|what\?!|unbelievable|no way/.test(lower)) {
    return { mood: "shocked", motion: "hop" }
  }
  if (/tired|sleepy|exhausted|late night|yawn/.test(lower)) {
    return { mood: "sleepy", motion: "lie" }
  }
  if (/love|thank|grateful|lifesaver|appreciate/.test(lower)) {
    return { mood: "love", motion: "hop" }
  }
  if (/nervous|worried|anxious|scared|stress/.test(lower)) {
    return { mood: "nervous", motion: "" }
  }
  if (/happy|awesome|excited|amazing|yay/.test(lower)) {
    return { mood: "excited", motion: "hop" }
  }
  return { mood: "curious", motion: "" }
}

function createSimulatorChatSocketClient(
  options: ChatSocketClientOptions
): ChatSocketClient {
  let status: ChatSocketStatus = "idle"
  const topics = new Set<string>()
  const statusListeners = new Set<(status: ChatSocketStatus) => void>()
  const capabilityListeners = new Set<
    (capabilities: readonly string[]) => void
  >()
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
  simulatorEmitFrame = emit

  return {
    connect() {
      if (status === "open") return
      setStatus("open")
      emit({
        type: "ready",
        topic: userTopic(options.userID),
        capabilities: [...SIMULATOR_CAPABILITIES],
      })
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
    onCapabilities(listener) {
      capabilityListeners.add(listener)
      listener(SIMULATOR_CAPABILITIES)
      return () => capabilityListeners.delete(listener)
    },
    capabilities: () => SIMULATOR_CAPABILITIES,
    supports: (capability) =>
      (SIMULATOR_CAPABILITIES as readonly string[]).includes(capability),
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
    executeCommand: () =>
      Promise.reject(
        new Error("Chat commands are unavailable in the simulator")
      ),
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
        ...(input.mentions?.length ? { mentions: input.mentions } : {}),
      })
      return true
    },
    sendStatus: () => true,
    sendDraftEmote(input) {
      if (status !== "open") return false
      const trimmed = input.content.trim()
      if (trimmed.length < 6) return true
      const { mood, motion } = classifySimulatorDraftEmote(trimmed)
      emit({
        type: "chat.emote",
        threadID: input.threadID,
        agentID: input.threadID,
        graphID: input.graphID,
        seq: input.draftSeq,
        data: {
          mood,
          phase: "draft",
          motion,
          confidence: 0.91,
        },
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

function agentChatMessagesUrl(
  agentID: string,
  kgID: string,
  messageID?: string,
  ownerUid?: string
): string {
  const base = `/api/v5/agents/${encodeURIComponent(agentID || "main")}/chat/messages`
  const path = messageID ? `${base}/${encodeURIComponent(messageID)}` : base
  const params = new URLSearchParams({ kg: kgID })
  if (!kgID) {
    const sharedOwner = ownerUid || getSharedAgentForThread(agentID)?.ownerUid
    if (sharedOwner) {
      params.delete("kg")
      params.set("agentOwner", sharedOwner)
    }
  }
  return `${path}?${params}`
}

function needsSharedOwnerWait(
  agentID: string,
  kgID: string,
  ownerUid?: string
): boolean {
  return !kgID && !ownerUid && isSharedOwnerPending(agentID)
}

/**
 * The shared agent's owner, waiting for the shared list when it is still
 * loading. That list belongs to the account on screen, so a wait that outlives
 * `user` is refused rather than answered from another account's list.
 */
async function resolveSharedOwner(
  agentID: string,
  kgID: string,
  ownerUid: string | undefined,
  user: User
): Promise<string | undefined> {
  if (!needsSharedOwnerWait(agentID, kgID, ownerUid)) return ownerUid
  await waitForSharedOwner(agentID)
  requireCurrentAccount(user)
  return getSharedAgentForThread(agentID)?.ownerUid
}

// Each of these runs as `user` and no other. Left out, that is the account
// signed in when the call is made; `null` is nobody, and the call is refused.
const startingUser = (): User | null => getActiveAuth().currentUser

export async function enqueueChatMessageREST(
  agentID: string,
  input: EnqueueChatMessageInput,
  kgID: string,
  ownerUid?: string,
  user = startingUser()
) {
  requireAccount(user)
  const send = async (resolvedOwner?: string) => {
    // Desktop X accounts belong to the signed-in sender (not ownerUid, which
    // on a shared agent is the agent's owner). Scope them to that uid so a
    // publication left over from an account switch is never sent; with no
    // signed-in uid, send none.
    const url = agentChatMessagesUrl(agentID, kgID, undefined, resolvedOwner)
    const token = await getToken(user)
    if (token.err instanceof AccountTransitionPendingError) throw token.err
    const senderUid = token.ok?.userID
    const metadata = withDesktopObsidianMetadata(
      withDesktopMusicMetadata(input.metadata, getAPIBaseURL()),
      getAPIBaseURL()
    )
    return fetchDittoAPIOrThrow(() => url, ChatSocketEventSchema, {
      method: "POST",
      user,
      body: {
        ...input,
        metadata: withXLocalChatAccountsMetadata(metadata, senderUid),
      },
    })
  }
  return send(await resolveSharedOwner(agentID, kgID, ownerUid, user))
}

export async function listChatMessagesREST(
  agentID: string,
  kgID: string,
  ownerUid?: string,
  user = startingUser()
): Promise<ChatHistory> {
  requireAccount(user)
  const resolvedOwner = await resolveSharedOwner(agentID, kgID, ownerUid, user)
  const url = agentChatMessagesUrl(agentID, kgID, undefined, resolvedOwner)
  const result = await fetchDittoAPI(() => url, ChatHistorySchema, { user })
  if (result.err) {
    // Refused because the account changed: that is not an empty queue.
    if (result.err.name === "AbortError") throw result.err
    handleChatReadError(`messages:${agentID || "main"}`, result.err)
    return emptyChatHistory
  }
  return result.ok
}

export async function updateChatMessageStatusREST(
  agentID: string,
  messageID: string,
  status: ChatMessageTerminalStatus,
  kgID: string,
  ownerUid?: string,
  user = startingUser()
) {
  requireAccount(user)
  const resolvedOwner = await resolveSharedOwner(agentID, kgID, ownerUid, user)
  const url = agentChatMessagesUrl(agentID, kgID, messageID, resolvedOwner)
  return fetchDittoAPIOrThrow(() => url, ChatSocketEventSchema, {
    method: "PATCH",
    body: { status },
    user,
  })
}

export function cancelChatMessageREST(
  agentID: string,
  messageID: string,
  kgID: string,
  ownerUid?: string,
  user = startingUser()
) {
  return updateChatMessageStatusREST(
    agentID,
    messageID,
    "canceled",
    kgID,
    ownerUid,
    user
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
