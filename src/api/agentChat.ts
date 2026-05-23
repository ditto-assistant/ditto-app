import { z } from "zod"
import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  applySimulatorApprovedAgentAction,
  simulatorAgentApprovalCapabilityError,
  simulatorCanManageAgentTarget,
} from "@/simulator/mockFetchDittoAPI"

const MetadataSchema = z.record(z.string(), z.unknown()).optional().nullable()
const DateStringSchema = z.string().optional().default("")

export const AgentChatEventSchema = z.object({
  type: z.string(),
  id: z.string().optional().default(""),
  clientMessageID: z.string().optional().default(""),
  messageID: z.string().optional().default(""),
  permissionID: z.string().optional().default(""),
  status: z.string().optional().default(""),
  sequence: z.number().optional().default(0),
  agentID: z.string().optional().default(""),
  agentTitle: z.string().optional().default(""),
  threadID: z.string().optional().default(""),
  role: z.string().optional().default(""),
  content: z.string().optional().default(""),
  actionType: z.string().optional().default(""),
  title: z.string().optional().default(""),
  body: z.string().optional().default(""),
  payload: MetadataSchema,
  message: z.any().optional(),
  context: z.any().optional(),
  error: z.string().optional().default(""),
  createdAt: DateStringSchema,
  updatedAt: DateStringSchema,
  expiresAt: DateStringSchema,
})

export const AgentChatQueueSummarySchema = z.object({
  agentID: z.string(),
  agentTitle: z.string().optional().default(""),
  threadID: z.string(),
  queuedCount: z.number().optional().default(0),
  runningCount: z.number().optional().default(0),
  waitingCount: z.number().optional().default(0),
  pendingPermissionCount: z.number().optional().default(0),
  lastActivityAt: DateStringSchema,
})

export const AgentChatQueueSummaryListSchema = z.object({
  items: z.array(AgentChatQueueSummarySchema),
})

const AgentChatContextJSONSchema = z
  .record(z.string(), z.unknown())
  .optional()
  .nullable()
const AgentChatLayerPayloadSchema = z.unknown().optional().nullable()

export const AgentChatContextLayerSchema = z.object({
  type: z.string(),
  title: z.string(),
  content: z.string().optional().default(""),
  payload: AgentChatLayerPayloadSchema,
})

export const AgentChatContextSchema = z.object({
  seedPacket: AgentChatContextJSONSchema,
  compactedState: AgentChatContextJSONSchema,
  contextLayers: z.array(AgentChatContextLayerSchema).optional().default([]),
  rawBuffer: z.array(AgentChatEventSchema),
  rawBufferCount: z.number().optional().default(0),
  lastCompactedSequence: z.number().optional().default(0),
  compactionStatus: z.string().optional().default("idle"),
})

export const AgentChatHistorySchema = z.object({
  items: z.array(AgentChatEventSchema),
  context: AgentChatContextSchema.optional(),
})

export type AgentChatEvent = z.infer<typeof AgentChatEventSchema>
export type AgentChatHistory = z.infer<typeof AgentChatHistorySchema>
export type AgentChatQueueSummary = z.infer<typeof AgentChatQueueSummarySchema>
export type AgentChatQueueSummaryList = z.infer<
  typeof AgentChatQueueSummaryListSchema
>
export type AgentChatContextLayer = z.infer<typeof AgentChatContextLayerSchema>
export type AgentChatContext = z.infer<typeof AgentChatContextSchema>

export interface EnqueueAgentMessageInput {
  clientMessageID: string
  content: string
  metadata?: Record<string, unknown>
}

export interface RequestAgentPermissionInput {
  agentId?: string
  threadId?: string
  messageID?: string
  actionType: string
  title: string
  body?: string
  payload?: Record<string, unknown>
  requestedAt?: string
  expiresAt?: string
}

export interface DecideAgentPermissionInput {
  permissionID: string
  decision: "approved" | "denied"
  payload?: Record<string, unknown>
  agentId?: string
  threadId?: string
}

export interface ClaimAgentMessagesInput {
  agentId: string
  threadId: string
  limit?: number
  includeContext?: boolean
}

export interface ListPendingAgentPermissionsInput {
  agentId?: string
  threadId?: string
}

export interface ListAgentChatQueueSummariesInput {
  agentId?: string
}

export interface UpdateAgentMessageStatusInput {
  agentId: string
  threadId: string
  messageID: string
  status: "running" | "waiting_permission" | "completed" | "failed" | "canceled"
}

export interface AgentChatSocket {
  send: (value: string) => void
  close: () => void
}

export interface AgentChatThreadTarget {
  agentId: string
  threadId: string
}

export function agentChatSessionWebSocketURL(token?: string) {
  const baseURL = new URL(getAPIBaseURL())
  baseURL.protocol = baseURL.protocol === "https:" ? "wss:" : "ws:"
  baseURL.pathname = "/api/v5/agents/chat/ws"
  const params = new URLSearchParams()
  if (token) params.set("token", token)
  baseURL.search = params.toString()
  return baseURL.toString()
}

export function agentChatWebSocketURL(
  _agentId: string,
  _threadId: string,
  token?: string
) {
  return agentChatSessionWebSocketURL(token)
}

export function connectAgentChatSession(
  token: string,
  onEvent: (event: AgentChatEvent) => void,
  onError?: (error: Event) => void
): AgentChatSocket {
  if (import.meta.env.VITE_SIMULATOR) {
    return connectSimulatorAgentChatSession(onEvent)
  }
  const socket = new WebSocket(agentChatSessionWebSocketURL(token))
  socket.onmessage = (message) => {
    const parsed = AgentChatEventSchema.safeParse(JSON.parse(message.data))
    if (parsed.success) onEvent(parsed.data)
  }
  socket.onerror = (error) => onError?.(error)
  return socket
}

export function connectAgentChat(
  agentId: string,
  threadId: string,
  token: string,
  onEvent: (event: AgentChatEvent) => void,
  onError?: (error: Event) => void
): AgentChatSocket {
  let hasSentThreadEvent = false
  const session = connectAgentChatSession(
    token,
    (event) => {
      if (event.type === "subscribed" || event.type === "unsubscribed") return
      if (event.type === "context" && !hasSentThreadEvent) return
      onEvent(event)
    },
    onError
  )
  subscribeAgentChatThread(session, { agentId, threadId })
  return {
    send(value: string) {
      const event = JSON.parse(value) as Record<string, unknown>
      hasSentThreadEvent = true
      session.send(
        JSON.stringify({
          ...event,
          agentID: event.agentID || agentId,
          threadID: event.threadID || threadId,
        })
      )
    },
    close() {
      unsubscribeAgentChatThread(session, { agentId, threadId })
      session.close()
    },
  }
}

export function listAgentChatMessages(agentId: string, threadId: string) {
  if (import.meta.env.VITE_SIMULATOR) {
    return Promise.resolve(
      AgentChatHistorySchema.parse({
        items: simulatorEventsFor(agentId, threadId),
      })
    )
  }

  const params = new URLSearchParams({ thread_id: threadId })
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/${encodeURIComponent(agentId)}/chat/messages?${params}`,
    AgentChatHistorySchema
  )
}

export function listAgentChatQueueSummaries(
  input: ListAgentChatQueueSummariesInput = {}
) {
  if (import.meta.env.VITE_SIMULATOR) {
    return Promise.resolve(
      AgentChatQueueSummaryListSchema.parse({
        items: simulatorQueueSummaries(input),
      })
    )
  }
  const params = new URLSearchParams()
  if (input.agentId) params.set("agent_id", input.agentId)
  const query = params.toString()
  return fetchDittoAPIOrThrow(
    () => `/api/v5/agents/chat/queue-summary${query ? `?${query}` : ""}`,
    AgentChatQueueSummaryListSchema
  )
}

export function getAgentChatContext(agentId: string, threadId: string) {
  if (import.meta.env.VITE_SIMULATOR) {
    return Promise.resolve(simulatorContextFor(agentId, threadId))
  }

  const params = new URLSearchParams({ thread_id: threadId })
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/${encodeURIComponent(agentId)}/chat/context?${params}`,
    AgentChatContextSchema
  )
}

export function claimAgentChatMessages(input: ClaimAgentMessagesInput) {
  if (import.meta.env.VITE_SIMULATOR) {
    return Promise.resolve(
      AgentChatHistorySchema.parse({
        items: simulatorClaimMessages(
          input.agentId,
          input.threadId,
          input.limit ?? 1
        ),
        context: simulatorContextFor(input.agentId, input.threadId),
      })
    )
  }
  const params = new URLSearchParams({ thread_id: input.threadId })
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/${encodeURIComponent(input.agentId)}/chat/messages/claim?${params}`,
    AgentChatHistorySchema,
    {
      method: "POST",
      body: { limit: input.limit ?? 1 },
    }
  )
}

export function listPendingAgentPermissions(
  input: ListPendingAgentPermissionsInput = {}
) {
  if (import.meta.env.VITE_SIMULATOR) {
    return Promise.resolve(
      AgentChatHistorySchema.parse({
        items: simulatorPendingPermissions(input),
      })
    )
  }
  const params = new URLSearchParams()
  if (input.agentId) params.set("agent_id", input.agentId)
  if (input.threadId) params.set("thread_id", input.threadId)
  const query = params.toString()
  return fetchDittoAPIOrThrow(
    () => `/api/v5/agents/chat/permissions${query ? `?${query}` : ""}`,
    AgentChatHistorySchema
  )
}

export function decideAgentPermissionRequest(
  input: DecideAgentPermissionInput
) {
  if (import.meta.env.VITE_SIMULATOR) {
    return Promise.resolve().then(() => simulatorDecidePermission(input))
  }
  const params = new URLSearchParams()
  if (input.agentId) params.set("agent_id", input.agentId)
  if (input.threadId) params.set("thread_id", input.threadId)
  const query = params.toString()
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/chat/permissions/${encodeURIComponent(input.permissionID)}${query ? `?${query}` : ""}`,
    AgentChatEventSchema,
    {
      method: "PATCH",
      body: {
        decision: input.decision,
        payload: input.payload,
      },
    }
  )
}

export function updateAgentChatMessageStatus(
  input: UpdateAgentMessageStatusInput
) {
  if (import.meta.env.VITE_SIMULATOR) {
    return Promise.resolve().then(() =>
      simulatorUpdateMessageStatus(
        input.agentId,
        input.threadId,
        input.messageID,
        input.status
      )
    )
  }
  const params = new URLSearchParams({ thread_id: input.threadId })
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/${encodeURIComponent(input.agentId)}/chat/messages/${encodeURIComponent(input.messageID)}?${params}`,
    AgentChatEventSchema,
    {
      method: "PATCH",
      body: { status: input.status },
    }
  )
}

export function sendAgentMessage(
  socket: AgentChatSocket,
  input: EnqueueAgentMessageInput & Partial<AgentChatThreadTarget>
) {
  socket.send(
    JSON.stringify({
      type: "enqueue",
      agentID: input.agentId,
      threadID: input.threadId,
      clientMessageID: input.clientMessageID,
      content: input.content,
      metadata: input.metadata,
    })
  )
}

export function sendAgentMessageStatusUpdate(
  socket: AgentChatSocket,
  input: Pick<UpdateAgentMessageStatusInput, "messageID" | "status"> &
    Partial<AgentChatThreadTarget>
) {
  socket.send(
    JSON.stringify({
      type: "update_message_status",
      agentID: input.agentId,
      threadID: input.threadId,
      messageID: input.messageID,
      status: input.status,
    })
  )
}

export function sendAgentMessageClaim(
  socket: AgentChatSocket,
  input: Pick<ClaimAgentMessagesInput, "limit" | "includeContext"> &
    Partial<AgentChatThreadTarget>
) {
  socket.send(
    JSON.stringify({
      type: "claim_messages",
      agentID: input.agentId,
      threadID: input.threadId,
      limit: input.limit ?? 1,
      includeContext: input.includeContext,
    })
  )
}

export function subscribeAgentChatThread(
  socket: AgentChatSocket,
  input: AgentChatThreadTarget
) {
  socket.send(
    JSON.stringify({
      type: "subscribe_thread",
      agentID: input.agentId,
      threadID: input.threadId,
    })
  )
}

export function unsubscribeAgentChatThread(
  socket: AgentChatSocket,
  input: AgentChatThreadTarget
) {
  socket.send(
    JSON.stringify({
      type: "unsubscribe_thread",
      agentID: input.agentId,
      threadID: input.threadId,
    })
  )
}

export async function enqueueAgentChatMessage(
  agentId: string,
  threadId: string,
  input: EnqueueAgentMessageInput
) {
  if (import.meta.env.VITE_SIMULATOR) {
    return new Promise<AgentChatEvent>((resolve, reject) => {
      const socket = connectSimulatorAgentChat(agentId, threadId, (event) => {
        if (
          event.type === "message" &&
          event.clientMessageID === input.clientMessageID
        ) {
          socket.close()
          resolve(event)
        }
        if (event.type === "error") {
          socket.close()
          reject(new Error(event.error || "failed to queue message"))
        }
      })
      sendAgentMessage(socket, input)
    })
  }

  const params = new URLSearchParams({ thread_id: threadId })
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/${encodeURIComponent(agentId)}/chat/messages?${params}`,
    AgentChatEventSchema,
    {
      method: "POST",
      body: input,
    }
  )
}

export function requestAgentPermission(
  socket: AgentChatSocket,
  input: RequestAgentPermissionInput
) {
  socket.send(
    JSON.stringify({
      type: "request_permission",
      agentID: input.agentId,
      threadID: input.threadId,
      messageID: input.messageID,
      actionType: input.actionType,
      title: input.title,
      body: input.body,
      payload: input.payload,
      requestedAt: input.requestedAt,
      expiresAt: input.expiresAt,
    })
  )
}

export function requestAgentPermissionRequest(
  input: RequestAgentPermissionInput & { agentId: string; threadId: string }
) {
  if (import.meta.env.VITE_SIMULATOR) {
    return new Promise<AgentChatEvent>((resolve, reject) => {
      let permission: AgentChatEvent | undefined
      let linkedMessage: AgentChatEvent | undefined
      const socket = connectSimulatorAgentChat(
        input.agentId,
        input.threadId,
        (event) => {
          if (event.type === "error") {
            socket.close()
            reject(new Error(event.error || "failed to request permission"))
            return
          }
          if (
            event.type === "permission_request" &&
            event.actionType === input.actionType &&
            event.title === input.title
          ) {
            permission = event
          }
          if (
            input.messageID &&
            event.type === "message" &&
            event.messageID === input.messageID &&
            event.status === "waiting_permission"
          ) {
            linkedMessage = event
          }
          if (permission && (!input.messageID || linkedMessage)) {
            socket.close()
            resolve(
              AgentChatEventSchema.parse({
                ...permission,
                message: linkedMessage,
              })
            )
          }
        }
      )
      requestAgentPermission(socket, {
        messageID: input.messageID,
        actionType: input.actionType,
        title: input.title,
        body: input.body,
        payload: input.payload,
        expiresAt: input.expiresAt,
      })
    })
  }

  const params = new URLSearchParams({ thread_id: input.threadId })
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/${encodeURIComponent(input.agentId)}/chat/permissions?${params}`,
    AgentChatEventSchema,
    {
      method: "POST",
      body: {
        messageID: input.messageID,
        actionType: input.actionType,
        title: input.title,
        body: input.body,
        payload: input.payload,
        expiresAt: input.expiresAt,
      },
    }
  )
}

export function decideAgentPermission(
  socket: AgentChatSocket,
  input: DecideAgentPermissionInput
) {
  socket.send(
    JSON.stringify({
      type: "permission_decision",
      agentID: input.agentId,
      threadID: input.threadId,
      permissionID: input.permissionID,
      decision: input.decision,
      payload: input.payload,
    })
  )
}

const seededSimulatorEvents = AgentChatEventSchema.array().parse([
  {
    type: "message",
    id: "sim-seed-1",
    clientMessageID: "seed-project-plan",
    messageID: "sim-seed-1",
    status: "queued",
    sequence: 1,
    role: "user",
    content: "Prepare a launch checklist for the active project.",
    payload: {
      source: "simulator",
      summary: "Prepare a launch checklist for the active project.",
    },
    createdAt: "2026-05-21T12:00:00Z",
    updatedAt: "2026-05-21T12:00:00Z",
  },
])
const simulatorQueues = new Map<string, AgentChatEvent[]>([
  ["main:main", seededSimulatorEvents],
])
interface SimulatorThreadState {
  seedPacket?: Record<string, unknown>
  compactedState?: Record<string, unknown>
  rawBufferCount: number
  lastCompactedSequence: number
  lastCompactedAt?: string
  compactionStatus: string
}

const SIMULATOR_COMPACTION_THRESHOLD = 12
const SIMULATOR_COMPACTION_RAW_KEEP = 5
const simulatorThreadStates = new Map<string, SimulatorThreadState>()
let simulatorSequence = seededSimulatorEvents.length

const simulatorKey = (agentId: string, threadId: string) =>
  `${agentId}:${threadId}`

const simulatorParseKey = (key: string) => {
  const splitIndex = key.indexOf(":")
  if (splitIndex < 0) return { agentId: key, threadId: key }
  return {
    agentId: key.slice(0, splitIndex),
    threadId: key.slice(splitIndex + 1),
  }
}

const simulatorPermissionExpired = (permission: AgentChatEvent) =>
  permission.type === "permission_request" &&
  permission.status === "pending" &&
  Boolean(permission.expiresAt) &&
  Date.parse(permission.expiresAt) <= Date.now()

const simulatorExpirePendingPermissions = () => {
  const now = new Date().toISOString()
  for (const [key, items] of simulatorQueues.entries()) {
    const expiredMessageIDs = new Set(
      items
        .filter(simulatorPermissionExpired)
        .map((item) => item.messageID)
        .filter(Boolean)
    )
    if (
      expiredMessageIDs.size === 0 &&
      !items.some(simulatorPermissionExpired)
    ) {
      continue
    }
    let canceledLinkedMessageCount = 0
    simulatorQueues.set(
      key,
      items.map((item) => {
        if (simulatorPermissionExpired(item)) {
          return AgentChatEventSchema.parse({
            ...item,
            status: "expired",
            updatedAt: now,
          })
        }
        if (
          item.type === "message" &&
          item.status === "waiting_permission" &&
          expiredMessageIDs.has(item.messageID)
        ) {
          canceledLinkedMessageCount += 1
          return AgentChatEventSchema.parse({
            ...item,
            status: "canceled",
            updatedAt: now,
          })
        }
        return item
      })
    )
    if (canceledLinkedMessageCount > 0) {
      const state = simulatorEnsureThreadState(key)
      state.rawBufferCount += canceledLinkedMessageCount
      simulatorMaybeCompactThread(key)
    }
  }
}

const simulatorEventsFor = (agentId: string, threadId: string) => {
  simulatorExpirePendingPermissions()
  const key = simulatorKey(agentId, threadId)
  if (!simulatorQueues.has(key)) simulatorQueues.set(key, [])
  return [...(simulatorQueues.get(key) ?? [])].sort(
    (left, right) => left.sequence - right.sequence
  )
}

const simulatorEnsureThreadState = (key: string): SimulatorThreadState => {
  const existing = simulatorThreadStates.get(key)
  if (existing) return existing
  const state: SimulatorThreadState = {
    rawBufferCount: 0,
    lastCompactedSequence: 0,
    compactionStatus: "idle",
  }
  simulatorThreadStates.set(key, state)
  return state
}

const simulatorMaybeCompactThread = (key: string) => {
  const state = simulatorEnsureThreadState(key)
  if (state.rawBufferCount < SIMULATOR_COMPACTION_THRESHOLD) return
  state.compactionStatus = "running"
  const rows = (simulatorQueues.get(key) ?? [])
    .filter(
      (item) =>
        item.type === "message" &&
        simulatorMessageStatusIsTerminal(item.status) &&
        item.sequence > state.lastCompactedSequence
    )
    .sort((left, right) => left.sequence - right.sequence)
  if (rows.length <= SIMULATOR_COMPACTION_RAW_KEEP) {
    state.rawBufferCount = rows.length
    state.compactionStatus = "idle"
    return
  }
  const compactUntil = rows.length - SIMULATOR_COMPACTION_RAW_KEEP
  const compactedMessages = rows.slice(0, compactUntil)
  const lastCompacted = compactedMessages[compactedMessages.length - 1]
  const previousLastCompactedSequence = state.lastCompactedSequence
  const previousLastCompactedAt = state.lastCompactedAt
  const lastCompactedSequence = lastCompacted?.sequence ?? 0
  const messageSequenceByID = new Map(
    (simulatorQueues.get(key) ?? [])
      .filter((item) => item.type === "message" && item.messageID)
      .map((item) => [item.messageID, item.sequence])
  )
  const compactedPermissions = (simulatorQueues.get(key) ?? [])
    .filter((item) =>
      simulatorPermissionBelongsInCompactedState(
        item,
        messageSequenceByID,
        previousLastCompactedSequence,
        previousLastCompactedAt,
        lastCompactedSequence
      )
    )
    .sort((left, right) => {
      const byCreated = left.createdAt.localeCompare(right.createdAt)
      return byCreated === 0
        ? left.permissionID.localeCompare(right.permissionID)
        : byCreated
    })
  const previousTotal = simulatorCompactedStateCount(state.compactedState)
  state.compactedState = {
    version: 1,
    summary: simulatorCompactionSummary(
      state.compactedState,
      compactedMessages,
      compactedPermissions
    ),
    compactedMessages,
    compactedPermissions,
    compactedCount: compactedMessages.length,
    compactedPermissionCount: compactedPermissions.length,
    totalCompactedCount: previousTotal + compactedMessages.length,
    retainedRawCount: rows.length - compactUntil,
    lastCompactedSequence,
    updatedAt: new Date().toISOString(),
  }
  state.lastCompactedSequence = lastCompactedSequence
  state.lastCompactedAt =
    typeof state.compactedState.updatedAt === "string"
      ? state.compactedState.updatedAt
      : new Date().toISOString()
  state.rawBufferCount = rows.length - compactUntil
  state.compactionStatus = "idle"
}

const simulatorPermissionBelongsInCompactedState = (
  item: AgentChatEvent,
  messageSequenceByID: Map<string, number>,
  previousLastCompactedSequence: number,
  previousLastCompactedAt: string | undefined,
  lastCompactedSequence: number
) => {
  if (item.type !== "permission_request" || item.status === "pending") {
    return false
  }
  if (item.messageID) {
    const sequence = messageSequenceByID.get(item.messageID) ?? 0
    return (
      sequence > previousLastCompactedSequence &&
      sequence <= lastCompactedSequence
    )
  }
  if (!previousLastCompactedAt) return true
  const requestedAt = Date.parse(item.createdAt)
  const compactedAt = Date.parse(previousLastCompactedAt)
  if (Number.isNaN(requestedAt) || Number.isNaN(compactedAt)) return true
  return requestedAt > compactedAt
}

const simulatorCompactedStateCount = (
  compactedState: Record<string, unknown> | undefined
) => {
  if (!compactedState) return 0
  if (typeof compactedState.totalCompactedCount === "number") {
    return compactedState.totalCompactedCount
  }
  if (typeof compactedState.compactedCount === "number") {
    return compactedState.compactedCount
  }
  return 0
}

const simulatorCompactionSummary = (
  compactedState: Record<string, unknown> | undefined,
  rows: AgentChatEvent[],
  permissions: AgentChatEvent[]
) => {
  const prior =
    compactedState && typeof compactedState.summary === "string"
      ? compactedState.summary.trim()
      : ""
  const next = rows
    .map((row) => {
      const content = row.content
        ? ` ${simulatorCompactSummaryText(row.content, 120)}`
        : ""
      return `${row.clientMessageID}${content} [${row.status}]`
    })
    .join("; ")
  const approvals = permissions
    .map((permission) => {
      const title = permission.title
        ? ` ${simulatorCompactSummaryText(permission.title, 80)}`
        : ""
      return `${permission.actionType} ${permission.status}${title}`
    })
    .join("; ")
  return simulatorCompactSummaryText(
    [
      prior ? `Prior context: ${prior}` : "",
      next ? `Compacted tasks: ${next}` : "",
      approvals ? `Compacted approvals: ${approvals}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
    2000
  )
}

const simulatorCompactSummaryText = (value: string, limit: number) => {
  const compact = value.trim().split(/\s+/).filter(Boolean).join(" ")
  if (compact.length <= limit) return compact
  if (limit <= 3) return compact.slice(0, limit)
  return `${compact.slice(0, limit - 3)}...`
}

const simulatorContextFor = (agentId: string, threadId: string) => {
  simulatorExpirePendingPermissions()
  const key = simulatorKey(agentId, threadId)
  if (!simulatorQueues.has(key)) simulatorQueues.set(key, [])
  const state = simulatorEnsureThreadState(key)
  const items = simulatorQueues.get(key) ?? []
  const messageSequenceByID = new Map(
    items
      .filter((item) => item.type === "message" && item.messageID)
      .map((item) => [item.messageID, item.sequence])
  )
  const rawBuffer = items
    .filter((item) =>
      simulatorEventBelongsInContextRawBuffer(item, state, messageSequenceByID)
    )
    .sort((left, right) => left.sequence - right.sequence)
  const contextLayers = [
    {
      type: "system",
      title: "System persona",
      content: `Agent "${agentId}" processes queued work for thread "${threadId}".`,
    },
    ...(state.seedPacket
      ? [
          {
            type: "seed_packet",
            title: "Immutable seed packet",
            payload: state.seedPacket,
          },
        ]
      : []),
    ...(state.compactedState
      ? [
          {
            type: "compacted_state",
            title: "Overwritten compacted state",
            payload: state.compactedState,
          },
        ]
      : []),
    {
      type: "raw_buffer",
      title: "Recent raw buffer",
      payload: { items: rawBuffer },
    },
  ]
  return AgentChatContextSchema.parse({
    seedPacket: state.seedPacket,
    compactedState: state.compactedState,
    contextLayers,
    rawBuffer,
    rawBufferCount: state.rawBufferCount,
    lastCompactedSequence: state.lastCompactedSequence,
    compactionStatus: state.compactionStatus,
  })
}

const simulatorEventBelongsInContextRawBuffer = (
  item: AgentChatEvent,
  state: SimulatorThreadState,
  messageSequenceByID: Map<string, number>
) => {
  if (item.type === "message") {
    return item.sequence > state.lastCompactedSequence
  }
  if (item.type !== "permission_request") {
    return item.sequence > state.lastCompactedSequence
  }
  if (item.status === "pending") return true
  if (item.messageID) {
    return (
      (messageSequenceByID.get(item.messageID) ?? 0) >
      state.lastCompactedSequence
    )
  }
  if (!state.lastCompactedAt) return true
  const requestedAt = Date.parse(item.createdAt)
  const compactedAt = Date.parse(state.lastCompactedAt)
  if (Number.isNaN(requestedAt) || Number.isNaN(compactedAt)) return true
  return requestedAt > compactedAt
}

const simulatorPendingPermissions = (
  input: ListPendingAgentPermissionsInput = {}
) => {
  simulatorExpirePendingPermissions()
  return [...simulatorQueues.entries()]
    .flatMap(([key, items]) => {
      const { agentId, threadId } = simulatorParseKey(key)
      return items.map((item) =>
        item.type === "permission_request"
          ? AgentChatEventSchema.parse({
              ...item,
              agentID: item.agentID || agentId,
              agentTitle: item.agentTitle || agentId,
              threadID: item.threadID || threadId,
            })
          : item
      )
    })
    .filter(
      (item) =>
        item.type === "permission_request" &&
        item.status === "pending" &&
        (!input.agentId || item.agentID === input.agentId) &&
        (!input.threadId || item.threadID === input.threadId)
    )
    .sort((left, right) => right.sequence - left.sequence)
}

const simulatorQueueSummaries = (
  input: ListAgentChatQueueSummariesInput = {}
) => {
  simulatorExpirePendingPermissions()
  return [...simulatorQueues.entries()]
    .map(([key, items]) => {
      const { agentId, threadId } = simulatorParseKey(key)
      const activeMessages = items.filter(
        (item) =>
          item.type === "message" &&
          (item.status === "queued" ||
            item.status === "running" ||
            item.status === "waiting_permission")
      )
      const pendingPermissions = items.filter(
        (item) =>
          item.type === "permission_request" && item.status === "pending"
      )
      if (activeMessages.length === 0 && pendingPermissions.length === 0) {
        return null
      }
      const lastActivityAt =
        [...activeMessages, ...pendingPermissions]
          .map((item) => item.updatedAt || item.createdAt)
          .filter(Boolean)
          .sort()
          .at(-1) ?? ""
      return AgentChatQueueSummarySchema.parse({
        agentID: agentId,
        agentTitle:
          activeMessages[0]?.agentTitle ||
          pendingPermissions[0]?.agentTitle ||
          agentId,
        threadID: threadId,
        queuedCount: activeMessages.filter((item) => item.status === "queued")
          .length,
        runningCount: activeMessages.filter((item) => item.status === "running")
          .length,
        waitingCount: activeMessages.filter(
          (item) => item.status === "waiting_permission"
        ).length,
        pendingPermissionCount: pendingPermissions.length,
        lastActivityAt,
      })
    })
    .filter((item): item is AgentChatQueueSummary => Boolean(item))
    .filter((item) => !input.agentId || item.agentID === input.agentId)
    .sort((left, right) =>
      right.lastActivityAt.localeCompare(left.lastActivityAt)
    )
}

const simulatorClaimMessages = (
  agentId: string,
  threadId: string,
  limit: number
) => {
  const key = simulatorKey(agentId, threadId)
  if (!simulatorQueues.has(key)) simulatorQueues.set(key, [])
  const now = new Date().toISOString()
  const normalizedLimit = Math.min(Math.max(Math.trunc(limit), 1), 25)
  const claimedIDs = new Set(
    (simulatorQueues.get(key) ?? [])
      .filter((item) => item.type === "message" && item.status === "queued")
      .sort((left, right) => left.sequence - right.sequence)
      .slice(0, normalizedLimit)
      .map((item) => item.messageID)
  )
  const claimed: AgentChatEvent[] = []
  simulatorQueues.set(
    key,
    (simulatorQueues.get(key) ?? []).map((item) => {
      if (!claimedIDs.has(item.messageID)) return item
      const updated = AgentChatEventSchema.parse({
        ...item,
        status: "running",
        updatedAt: now,
      })
      claimed.push(updated)
      return updated
    })
  )
  return claimed.sort((left, right) => left.sequence - right.sequence)
}

const simulatorUpdateMessageStatusResult = (
  agentId: string,
  threadId: string,
  messageID: string,
  status: UpdateAgentMessageStatusInput["status"]
) => {
  const key = simulatorKey(agentId, threadId)
  const current = (simulatorQueues.get(key) ?? []).find(
    (item) => item.messageID === messageID
  )
  if (!current) {
    throw new Error("message does not belong to this agent thread")
  }
  simulatorValidateStatusTransition(current.status, status)
  const now = new Date().toISOString()
  let updated = current
  simulatorQueues.set(
    key,
    (simulatorQueues.get(key) ?? []).map((item) => {
      if (item.type !== "message" || item.messageID !== messageID) return item
      updated = AgentChatEventSchema.parse({ ...item, status, updatedAt: now })
      return updated
    })
  )
  const canceledPermissions: AgentChatEvent[] = []
  if (simulatorMessageStatusIsTerminal(status)) {
    const state = simulatorEnsureThreadState(key)
    state.rawBufferCount += 1
    simulatorMaybeCompactThread(key)
    simulatorQueues.set(
      key,
      (simulatorQueues.get(key) ?? []).map((item) =>
        item.type === "permission_request" &&
        item.messageID === messageID &&
        item.status === "pending"
          ? (() => {
              const canceled = AgentChatEventSchema.parse({
                ...item,
                status: "canceled",
                updatedAt: now,
              })
              canceledPermissions.push(canceled)
              return canceled
            })()
          : item
      )
    )
  }
  return { message: updated, canceledPermissions }
}

const simulatorUpdateMessageStatus = (
  agentId: string,
  threadId: string,
  messageID: string,
  status: UpdateAgentMessageStatusInput["status"]
) =>
  simulatorUpdateMessageStatusResult(agentId, threadId, messageID, status)
    .message

const simulatorMessageStatusIsTerminal = (status: string) =>
  status === "completed" || status === "failed" || status === "canceled"

const simulatorValidateStatusTransition = (current: string, next: string) => {
  if (current === next) return
  if (current === "queued") {
    if (
      next === "running" ||
      next === "waiting_permission" ||
      next === "canceled" ||
      next === "failed"
    ) {
      return
    }
  }
  if (current === "running") {
    if (
      next === "waiting_permission" ||
      next === "completed" ||
      next === "failed" ||
      next === "canceled"
    ) {
      return
    }
  }
  if (current === "waiting_permission") {
    if (
      next === "queued" ||
      next === "running" ||
      next === "completed" ||
      next === "failed" ||
      next === "canceled"
    ) {
      return
    }
  }
  if (
    current === "completed" ||
    current === "failed" ||
    current === "canceled"
  ) {
    throw new Error(`message status "${current}" is terminal`)
  }
  throw new Error(`cannot transition message from "${current}" to "${next}"`)
}

const simulatorCanWaitForPermission = (status: string) =>
  status === "queued" || status === "running" || status === "waiting_permission"

const simulatorValidateLinkedMessage = (
  items: AgentChatEvent[],
  messageID: string | undefined
) => {
  if (!messageID) return
  const message = items.find((item) => item.messageID === messageID)
  if (!message) {
    throw new Error("message does not belong to this agent thread")
  }
  if (!simulatorCanWaitForPermission(message.status)) {
    throw new Error(`message status "${message.status}" is terminal`)
  }
  const hasPendingPermission = items.some(
    (item) =>
      item.type === "permission_request" &&
      item.messageID === messageID &&
      item.status === "pending"
  )
  if (hasPendingPermission) {
    throw new Error("message already has a pending permission request")
  }
}

const simulatorPermissionResourceKey = (
  actionType: string | undefined,
  payload: Record<string, unknown> | null | undefined
) => {
  if (!actionType || !payload) return ""
  if (actionType === "project.update" || actionType === "resource.grant") {
    return simulatorFirstStringPayloadValue(payload, "resourceID", "projectID")
  }
  if (actionType === "org.update") {
    return simulatorFirstStringPayloadValue(payload, "resourceID", "orgID")
  }
  if (actionType === "agent.update") {
    return simulatorFirstStringPayloadValue(payload, "resourceID", "agentID")
  }
  if (actionType === "resource.revoke") {
    return simulatorFirstStringPayloadValue(payload, "aclID", "resourceID")
  }
  return ""
}

const simulatorValidatePendingResourceAction = (
  items: AgentChatEvent[],
  actionType: string | undefined,
  payload: Record<string, unknown> | null | undefined
) => {
  if (!actionType || !SIMULATOR_RESOURCE_ACTION_TYPES.has(actionType)) return
  const resourceKey = simulatorPermissionResourceKey(actionType, payload)
  const hasPendingAction = items.some((item) => {
    if (
      item.type !== "permission_request" ||
      item.status !== "pending" ||
      item.actionType !== actionType
    ) {
      return false
    }
    if (!resourceKey) return true
    return (
      simulatorPermissionResourceKey(item.actionType, item.payload) ===
      resourceKey
    )
  })
  if (hasPendingAction) {
    throw new Error(`agent already has a pending ${actionType} approval`)
  }
}

const SIMULATOR_RESOURCE_ACTION_TYPES = new Set([
  "project.create",
  "project.update",
  "org.create",
  "org.update",
  "agent.create",
  "agent.update",
  "resource.grant",
  "resource.revoke",
])

const simulatorFirstStringPayloadValue = (
  payload: Record<string, unknown> | null | undefined,
  ...keys: string[]
) => {
  if (!payload) return ""
  for (const key of keys) {
    const value = payload[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return ""
}

const simulatorValidateResourceActionPayload = (
  actionType: string | undefined,
  payload: Record<string, unknown> | null | undefined
) => {
  if (!actionType || !SIMULATOR_RESOURCE_ACTION_TYPES.has(actionType)) return
  if (actionType === "project.create") {
    if (
      !simulatorFirstStringPayloadValue(payload, "title") ||
      !simulatorFirstStringPayloadValue(payload, "slug")
    ) {
      throw new Error("project.create requires title and slug")
    }
    return
  }
  if (actionType === "project.update") {
    if (!simulatorFirstStringPayloadValue(payload, "resourceID", "projectID")) {
      throw new Error("project.update requires resourceID or projectID")
    }
    return
  }
  if (actionType === "org.create") {
    if (
      !simulatorFirstStringPayloadValue(payload, "slug") ||
      !simulatorFirstStringPayloadValue(payload, "name")
    ) {
      throw new Error("org.create requires slug and name")
    }
    return
  }
  if (actionType === "org.update") {
    if (!simulatorFirstStringPayloadValue(payload, "resourceID", "orgID")) {
      throw new Error("org.update requires resourceID or orgID")
    }
    return
  }
  if (actionType === "agent.create") {
    if (!simulatorFirstStringPayloadValue(payload, "title")) {
      throw new Error("agent.create requires title")
    }
    return
  }
  if (actionType === "agent.update") {
    if (!simulatorFirstStringPayloadValue(payload, "resourceID", "agentID")) {
      throw new Error("agent.update requires resourceID or agentID")
    }
    return
  }
  if (actionType === "resource.grant") {
    if (!simulatorFirstStringPayloadValue(payload, "resourceID", "projectID")) {
      throw new Error("resource.grant requires resourceID or projectID")
    }
    return
  }
  if (actionType === "resource.revoke") {
    if (!simulatorFirstStringPayloadValue(payload, "aclID", "resourceID")) {
      throw new Error("resource.revoke requires aclID or resourceID")
    }
  }
}

const simulatorValidateResourceActionTargets = (
  actionType: string | undefined,
  payload: Record<string, unknown> | null | undefined
) => {
  if (actionType !== "resource.grant") return
  const targetAgentID = simulatorFirstStringPayloadValue(payload, "agentID")
  const targetAgentUUID = simulatorFirstStringPayloadValue(payload, "agentUUID")
  if (!targetAgentID && !targetAgentUUID) return
  if (
    !simulatorCanManageAgentTarget({
      agentID: targetAgentID,
      agentUUID: targetAgentUUID,
    })
  ) {
    throw new Error("resource.grant target agent is not manageable")
  }
}

const simulatorValidatePermissionRequest = (
  agentId: string,
  actionType: string | undefined
) => {
  if (!actionType || !SIMULATOR_RESOURCE_ACTION_TYPES.has(actionType)) return
  const capabilityError = simulatorAgentApprovalCapabilityError(
    agentId,
    actionType
  )
  if (capabilityError) throw new Error(capabilityError)
}

const simulatorActionResult = (
  permission: AgentChatEvent | undefined,
  decisionPayload: Record<string, unknown> | undefined
) => {
  if (!permission) return decisionPayload
  if (permission.status !== "pending") return decisionPayload
  if (!permission.actionType || !permission.payload) return decisionPayload
  if (permission.payload.simulateFailure === true) {
    throw new Error("Simulated agent action failure")
  }
  const resourceType = permission.actionType.startsWith("org.")
    ? "org"
    : permission.actionType.startsWith("project.")
      ? "project"
      : permission.actionType.startsWith("agent.")
        ? "agent"
        : permission.actionType.startsWith("resource.")
          ? "resource"
          : ""
  if (!resourceType) return decisionPayload
  const requested = permission.payload as Record<string, unknown>
  const requestedResourceID = (() => {
    if (
      permission.actionType === "resource.revoke" &&
      typeof requested.aclID === "string" &&
      requested.aclID
    ) {
      return requested.aclID
    }
    if (permission.actionType === "resource.grant") {
      return `sim-resource-${simulatorSequence + 1}`
    }
    if (typeof requested.resourceID === "string" && requested.resourceID) {
      return requested.resourceID
    }
    if (
      permission.actionType === "project.update" &&
      typeof requested.projectID === "string" &&
      requested.projectID
    ) {
      return requested.projectID
    }
    if (
      permission.actionType === "org.update" &&
      typeof requested.orgID === "string" &&
      requested.orgID
    ) {
      return requested.orgID
    }
    if (
      permission.actionType === "agent.update" &&
      typeof requested.agentID === "string" &&
      requested.agentID
    ) {
      return requested.agentID
    }
    if (typeof requested.id === "string" && requested.id) {
      return requested.id
    }
    if (typeof requested.agentID === "string" && requested.agentID) {
      return requested.agentID
    }
    return `sim-${resourceType}-${simulatorSequence + 1}`
  })()
  const resourceID =
    typeof requestedResourceID === "string" && requestedResourceID
      ? requestedResourceID
      : `sim-${resourceType}-${simulatorSequence + 1}`
  const resource = import.meta.env.VITE_SIMULATOR
    ? applySimulatorApprovedAgentAction({
        actionType: permission.actionType,
        resourceID,
        payload: requested,
      })
    : undefined
  const resolvedResourceID =
    resource &&
    typeof resource === "object" &&
    "id" in resource &&
    typeof resource.id === "string" &&
    resource.id
      ? resource.id
      : resourceID
  return {
    actionType: permission.actionType,
    resourceType,
    resourceID: resolvedResourceID,
    resource: {
      ...requested,
      ...(resource && typeof resource === "object" ? resource : {}),
      id: resolvedResourceID,
      createdBy: "simulator-main-agent",
    },
  }
}

function simulatorDecidePermission(input: DecideAgentPermissionInput) {
  const result = simulatorDecidePermissionResult(
    input,
    input.agentId && input.threadId
      ? simulatorKey(input.agentId, input.threadId)
      : undefined
  )
  return result.message
    ? AgentChatEventSchema.parse({
        ...result.permission,
        message: result.message,
      })
    : result.permission
}

const simulatorOptionalRFC3339Pattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/

function simulatorValidateOptionalRFC3339(
  value: string | undefined,
  field: string
) {
  const trimmed = value?.trim()
  if (!trimmed) return undefined
  if (
    !simulatorOptionalRFC3339Pattern.test(trimmed) ||
    Number.isNaN(Date.parse(trimmed))
  ) {
    throw new Error(`${field} must be RFC3339`)
  }
  return trimmed
}

function simulatorDecidePermissionResult(
  input: DecideAgentPermissionInput,
  expectedKey?: string
): {
  permission: AgentChatEvent
  message?: AgentChatEvent
} {
  const now = new Date().toISOString()
  let matchedPermission: AgentChatEvent | undefined
  let matchedKey = ""
  for (const [key, items] of simulatorQueues.entries()) {
    const permission = items.find(
      (item) => item.permissionID === input.permissionID
    )
    if (permission) {
      matchedPermission = permission
      matchedKey = key
      break
    }
  }
  if (!matchedPermission || !matchedKey) {
    throw new Error("permission request not found")
  }
  if (expectedKey && matchedKey !== expectedKey) {
    throw new Error("permission request does not belong to this agent thread")
  }
  if (simulatorPermissionExpired(matchedPermission)) {
    simulatorExpirePendingPermissions()
    throw new Error("permission request has expired")
  }
  if (matchedPermission.status !== "pending") {
    throw new Error("permission request is not pending")
  }
  if (matchedPermission.messageID) {
    const linkedMessage = (simulatorQueues.get(matchedKey) ?? []).find(
      (item) =>
        item.type === "message" &&
        item.messageID === matchedPermission?.messageID
    )
    if (!linkedMessage) {
      throw new Error("message does not belong to this agent thread")
    }
    simulatorValidateStatusTransition(
      linkedMessage.status,
      input.decision === "denied" ? "canceled" : "queued"
    )
  }
  const payload =
    input.decision === "approved"
      ? simulatorActionResult(matchedPermission, input.payload)
      : input.payload
  const response = AgentChatEventSchema.parse({
    type: "permission_decision",
    id: input.permissionID,
    permissionID: input.permissionID,
    messageID: matchedPermission?.messageID,
    status: input.decision,
    sequence: ++simulatorSequence,
    agentID: matchedPermission.agentID,
    agentTitle: matchedPermission.agentTitle,
    threadID: matchedPermission.threadID,
    payload,
    createdAt: now,
    updatedAt: now,
  })
  let resumedMessage: AgentChatEvent | undefined
  if (matchedKey) {
    simulatorQueues.set(
      matchedKey,
      (simulatorQueues.get(matchedKey) ?? []).map((item) => {
        if (item.permissionID === input.permissionID) {
          return { ...item, status: input.decision, payload, updatedAt: now }
        }
        if (
          matchedPermission?.messageID &&
          item.messageID === matchedPermission.messageID &&
          item.status === "waiting_permission"
        ) {
          const nextStatus = input.decision === "denied" ? "canceled" : "queued"
          resumedMessage = AgentChatEventSchema.parse({
            ...item,
            status: nextStatus,
            updatedAt: now,
          })
          return resumedMessage
        }
        return item
      })
    )
  }
  if (
    resumedMessage &&
    simulatorMessageStatusIsTerminal(resumedMessage.status)
  ) {
    const state = simulatorEnsureThreadState(matchedKey)
    state.rawBufferCount += 1
    simulatorMaybeCompactThread(matchedKey)
  }
  return { permission: response, message: resumedMessage }
}

function connectSimulatorAgentChat(
  agentId: string,
  threadId: string,
  onEvent: (event: AgentChatEvent) => void
): AgentChatSocket {
  const session = connectSimulatorAgentChatSession(onEvent)
  subscribeAgentChatThread(session, { agentId, threadId })
  let closed = false
  return {
    send(value: string) {
      const event = JSON.parse(value) as Record<string, unknown>
      session.send(
        JSON.stringify({
          ...event,
          agentID: event.agentID || agentId,
          threadID: event.threadID || threadId,
        })
      )
    },
    close() {
      if (closed) return
      closed = true
      unsubscribeAgentChatThread(session, { agentId, threadId })
      session.close()
    },
  }
}

function connectSimulatorAgentChatSession(
  onEvent: (event: AgentChatEvent) => void
): AgentChatSocket {
  const subscriptions = new Set<string>()
  let closed = false
  queueMicrotask(() => {
    if (!closed) onEvent(AgentChatEventSchema.parse({ type: "ready" }))
  })

  return {
    send(value: string) {
      if (closed) return
      const event = JSON.parse(value) as {
        type?: string
        agentID?: string
        threadID?: string
        clientMessageID?: string
        content?: string
        metadata?: Record<string, unknown>
        messageID?: string
        permissionID?: string
        actionType?: string
        title?: string
        body?: string
        payload?: Record<string, unknown>
        requestedAt?: string
        expiresAt?: string
        decision?: string
        status?: UpdateAgentMessageStatusInput["status"]
        limit?: number
        includeContext?: boolean
      }
      const agentId = event.agentID || "main"
      const threadId = event.threadID || agentId
      const key = simulatorKey(agentId, threadId)
      if (!simulatorQueues.has(key)) simulatorQueues.set(key, [])
      const now = new Date().toISOString()
      if (event.type === "subscribe_thread") {
        subscriptions.add(key)
        onEvent(
          AgentChatEventSchema.parse({
            type: "subscribed",
            status: "active",
            agentID: agentId,
            agentTitle: agentId,
            threadID: threadId,
          })
        )
        onEvent(
          AgentChatEventSchema.parse({
            type: "context",
            agentID: agentId,
            agentTitle: agentId,
            threadID: threadId,
            context: simulatorContextFor(agentId, threadId),
          })
        )
        simulatorEventsFor(agentId, threadId).forEach((item) => onEvent(item))
        return
      }
      if (event.type === "unsubscribe_thread") {
        subscriptions.delete(key)
        onEvent(
          AgentChatEventSchema.parse({
            type: "unsubscribed",
            status: "inactive",
            agentID: agentId,
            agentTitle: agentId,
            threadID: threadId,
          })
        )
        return
      }
      const emit = (item: AgentChatEvent) => {
        if (subscriptions.has(key)) onEvent(item)
      }
      if (event.type === "enqueue") {
        const existing = (simulatorQueues.get(key) ?? []).find(
          (item) =>
            item.type === "message" &&
            item.clientMessageID === event.clientMessageID
        )
        if (existing) {
          emit(existing)
          return
        }
        const response = AgentChatEventSchema.parse({
          type: "message",
          id: `sim-message-${++simulatorSequence}`,
          messageID: `sim-message-${simulatorSequence}`,
          clientMessageID: event.clientMessageID,
          status: "queued",
          sequence: simulatorSequence,
          agentID: agentId,
          agentTitle: agentId,
          threadID: threadId,
          role: "user",
          content: event.content,
          payload: event.metadata,
          createdAt: now,
          updatedAt: now,
        })
        simulatorQueues.get(key)?.push(response)
        const state = simulatorEnsureThreadState(key)
        if (!state.seedPacket) {
          state.seedPacket = {
            clientMessageID: response.clientMessageID,
            role: "user",
            content: response.content,
            metadata: response.payload,
            createdAt: response.createdAt,
          }
        }
        emit(response)
        return
      }
      if (event.type === "request_permission") {
        let expiresAt: string | undefined
        try {
          expiresAt = simulatorValidateOptionalRFC3339(
            event.expiresAt,
            "expiresAt"
          )
          simulatorValidatePermissionRequest(agentId, event.actionType)
          simulatorValidateResourceActionPayload(
            event.actionType,
            event.payload
          )
          simulatorValidateResourceActionTargets(
            event.actionType,
            event.payload
          )
          simulatorValidatePendingResourceAction(
            simulatorQueues.get(key) ?? [],
            event.actionType,
            event.payload
          )
          simulatorValidateLinkedMessage(
            simulatorQueues.get(key) ?? [],
            event.messageID
          )
        } catch (error) {
          emit(
            AgentChatEventSchema.parse({
              type: "error",
              agentID: agentId,
              threadID: threadId,
              error:
                error instanceof Error
                  ? error.message
                  : "invalid linked message",
            })
          )
          return
        }
        const response = AgentChatEventSchema.parse({
          type: "permission_request",
          id: `sim-permission-${++simulatorSequence}`,
          permissionID: `sim-permission-${simulatorSequence}`,
          messageID: event.messageID,
          status: "pending",
          sequence: simulatorSequence,
          agentID: agentId,
          agentTitle: agentId,
          threadID: threadId,
          actionType: event.actionType,
          title: event.title,
          body: event.body,
          payload: event.payload,
          createdAt: event.requestedAt || now,
          updatedAt: event.requestedAt || now,
          expiresAt,
        })
        let waitingMessage: AgentChatEvent | undefined
        simulatorQueues.set(key, [
          ...(simulatorQueues.get(key) ?? []).map((item) => {
            if (
              event.messageID &&
              item.messageID === event.messageID &&
              ["queued", "running"].includes(item.status)
            ) {
              waitingMessage = AgentChatEventSchema.parse({
                ...item,
                status: "waiting_permission",
                updatedAt: now,
              })
              return waitingMessage
            }
            return item
          }),
          response,
        ])
        emit(response)
        if (waitingMessage) emit(waitingMessage)
        return
      }
      if (event.type === "claim_messages") {
        const claimed = simulatorClaimMessages(
          agentId,
          threadId,
          event.limit ?? 1
        )
        if (event.includeContext) {
          emit(
            AgentChatEventSchema.parse({
              type: "context",
              agentID: agentId,
              threadID: threadId,
              context: simulatorContextFor(agentId, threadId),
            })
          )
        }
        claimed.forEach((item) => emit(item))
        return
      }
      if (event.type === "permission_decision") {
        try {
          const response = simulatorDecidePermissionResult(
            {
              permissionID: event.permissionID ?? "",
              decision: event.decision === "denied" ? "denied" : "approved",
              payload: event.payload,
            },
            key
          )
          emit(response.permission)
          if (response.message) emit(response.message)
        } catch (error) {
          emit(
            AgentChatEventSchema.parse({
              type: "error",
              agentID: agentId,
              threadID: threadId,
              error:
                error instanceof Error
                  ? error.message
                  : "permission decision failed",
            })
          )
        }
      }
      if (event.type === "update_message_status") {
        try {
          const response = simulatorUpdateMessageStatusResult(
            agentId,
            threadId,
            event.messageID ?? "",
            event.status ?? "running"
          )
          emit(response.message)
          response.canceledPermissions.forEach((permission) => emit(permission))
        } catch (error) {
          emit(
            AgentChatEventSchema.parse({
              type: "error",
              agentID: agentId,
              threadID: threadId,
              error:
                error instanceof Error
                  ? error.message
                  : "message status update failed",
            })
          )
        }
      }
    },
    close() {
      closed = true
    },
  }
}
