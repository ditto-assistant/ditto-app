import { z } from "zod"
import { createSignal } from "solid-js"
import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchDittoAPI, fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { DittoHTTPError } from "@/types/errors"

const MetadataSchema = z.record(z.string(), z.unknown()).optional().nullable()
const DateStringSchema = z.string().optional().default("")

export const AgentChatEventSchema = z.object({
  type: z.string(),
  eventID: z.string().optional().default(""),
  id: z.string().optional().default(""),
  clientMessageID: z.string().optional().default(""),
  messageID: z.string().optional().default(""),
  status: z.string().optional().default(""),
  sequence: z.number().optional().default(0),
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

export const AgentChatHistorySchema = z.object({
  items: z.array(AgentChatEventSchema),
})

export const AgentChatQueueSummarySchema = z.object({
  agentID: z.string(),
  agentTitle: z.string().optional().default(""),
  queuedCount: z.number().optional().default(0),
  runningCount: z.number().optional().default(0),
  lastActivityAt: DateStringSchema,
})

export const AgentChatQueueSummaryListSchema = z.object({
  items: z.array(AgentChatQueueSummarySchema),
})

const AgentChatWSSessionSchema = z.object({
  ticket: z.string(),
})

export type AgentChatEvent = z.infer<typeof AgentChatEventSchema>
export type AgentChatHistory = z.infer<typeof AgentChatHistorySchema>
export type AgentChatQueueSummary = z.infer<typeof AgentChatQueueSummarySchema>
export type AgentChatQueueSummaryList = z.infer<
  typeof AgentChatQueueSummaryListSchema
>

export interface EnqueueAgentMessageInput {
  clientMessageID: string
  content: string
  metadata?: Record<string, unknown>
}

export interface AgentChatSocket {
  send: (value: string) => boolean
  close: () => void
}

export interface AgentChatConnectOptions {
  sinceEventID?: string
  replayActiveStreams?: boolean
}

const emptyAgentChatHistory: AgentChatHistory = { items: [] }
const emptyAgentChatQueueSummaryList: AgentChatQueueSummaryList = { items: [] }
const [agentChatReadEndpointsEnabled, setAgentChatReadEndpointsEnabled] =
  createSignal(true)

export const agentChatQueueReadsEnabled = agentChatReadEndpointsEnabled

const agentChatLastEventIDStoragePrefix = "ditto:agent-chat:last-event:"

export function readAgentChatLastEventID(userID: string) {
  if (!userID || typeof localStorage === "undefined") return ""
  try {
    return (
      localStorage.getItem(agentChatLastEventIDStoragePrefix + userID) ?? ""
    )
  } catch {
    return ""
  }
}

export function writeAgentChatLastEventID(userID: string, eventID: string) {
  if (!userID || !eventID || typeof localStorage === "undefined") return
  try {
    localStorage.setItem(agentChatLastEventIDStoragePrefix + userID, eventID)
  } catch {
    // Best-effort resume state. Private browsing/storage failures should not
    // affect chat delivery.
  }
}

function handleAgentChatReadError(
  scope: string,
  error: unknown
): "disabled" | "transient" {
  if (error instanceof DittoHTTPError && isDatastarFallback(error)) {
    setAgentChatReadEndpointsEnabled(false)
    if (import.meta.env.DEV) {
      console.warn(`[agentChat] Disabling queue reads for ${scope}:`, error)
    }
    return "disabled"
  }
  if (import.meta.env.DEV) {
    console.warn(`[agentChat] Queue read failed for ${scope}:`, error)
  }
  return "transient"
}

function isDatastarFallback(error: DittoHTTPError): boolean {
  const message = error.message.toLowerCase()
  const bodyText = error.bodyText?.toLowerCase() ?? ""
  return (
    error.status === 200 &&
    message.includes("text/html") &&
    bodyText.includes("datastar")
  )
}

export function agentChatWebSocketURL(
  agentId: string,
  ticket: string,
  options: AgentChatConnectOptions = {}
) {
  const baseURL = new URL(getAPIBaseURL())
  baseURL.protocol = baseURL.protocol === "https:" ? "wss:" : "ws:"
  baseURL.pathname = "/api/v5/agents/chat/ws"
  const params = new URLSearchParams()
  params.set("agentID", agentId || "main")
  params.set("ticket", ticket)
  if (options.sinceEventID) params.set("sinceEventID", options.sinceEventID)
  if (options.replayActiveStreams) params.set("replayActive", "true")
  baseURL.search = params.toString()
  return baseURL.toString()
}

export async function connectAgentChat(
  agentId: string,
  token: string,
  onEvent: (event: AgentChatEvent) => void,
  onError?: (error: Event) => void,
  options: AgentChatConnectOptions = {}
): Promise<AgentChatSocket> {
  if (import.meta.env.VITE_SIMULATOR) {
    return {
      send: (value: string) => {
        try {
          const parsed = JSON.parse(value) as {
            type?: string
            agentID?: string
          }
          if (parsed.type === "subscribe") {
            queueMicrotask(() =>
              onEvent(
                AgentChatEventSchema.parse({
                  type: "subscribed",
                  agentID: parsed.agentID || agentId || "main",
                })
              )
            )
          }
        } catch {
          return false
        }
        return true
      },
      close: () => {},
    }
  }

  const session = await fetchDittoAPIOrThrow(
    "/api/v5/agents/chat/ws-session",
    AgentChatWSSessionSchema,
    {
      method: "POST",
      body: {},
      headers: { Authorization: `Bearer ${token}` },
    }
  )
  setAgentChatReadEndpointsEnabled(true)
  const socket = new WebSocket(
    agentChatWebSocketURL(agentId, session.ticket, options)
  )
  let isOpen = false
  const pendingSends: string[] = []

  socket.onopen = () => {
    isOpen = true
    for (const value of pendingSends.splice(0)) {
      socket.send(value)
    }
  }
  socket.onmessage = (message) => {
    let raw: unknown
    try {
      raw = JSON.parse(message.data)
    } catch {
      // Ignore malformed frames; the next well-formed event resyncs state.
      return
    }
    const parsed = AgentChatEventSchema.safeParse(raw)
    if (parsed.success) onEvent(parsed.data)
  }
  socket.onerror = (error) => onError?.(error)
  socket.onclose = (event) => {
    isOpen = false
    pendingSends.length = 0
    onError?.(event)
  }
  return {
    send: (value: string) => {
      if (isOpen && socket.readyState === WebSocket.OPEN) {
        socket.send(value)
        return true
      }
      if (socket.readyState === WebSocket.CONNECTING) {
        pendingSends.push(value)
        return true
      }
      return false
    },
    close: () => {
      pendingSends.length = 0
      socket.close()
    },
  }
}

export function subscribeAgentChat(socket: AgentChatSocket, agentId: string) {
  return socket.send(
    JSON.stringify({ type: "subscribe", agentID: agentId || "main" })
  )
}

export function enqueueAgentChatMessageOverSocket(
  socket: AgentChatSocket,
  agentId: string,
  input: EnqueueAgentMessageInput
) {
  return socket.send(
    JSON.stringify({
      type: "enqueue",
      agentID: agentId || "main",
      clientMessageID: input.clientMessageID,
      content: input.content,
      metadata: input.metadata,
    })
  )
}

export function updateQueuedAgentChatMessageOverSocket(
  socket: AgentChatSocket,
  agentId: string,
  messageID: string,
  input: { content: string; metadata?: Record<string, unknown> }
) {
  return socket.send(
    JSON.stringify({
      type: "update",
      agentID: agentId || "main",
      messageID,
      content: input.content,
      metadata: input.metadata,
    })
  )
}

export function updateAgentChatMessageStatusOverSocket(
  socket: AgentChatSocket,
  agentId: string,
  messageID: string,
  status: "completed" | "failed" | "canceled"
) {
  return socket.send(
    JSON.stringify({
      type: "status",
      agentID: agentId || "main",
      messageID,
      status,
    })
  )
}

export function enqueueAgentChatMessage(
  agentId: string,
  input: EnqueueAgentMessageInput
) {
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/${encodeURIComponent(agentId || "main")}/chat/messages`,
    AgentChatEventSchema,
    {
      method: "POST",
      body: input,
    }
  )
}

export async function listAgentChatMessages(
  agentId: string
): Promise<AgentChatHistory> {
  const result = await fetchDittoAPI(
    () =>
      `/api/v5/agents/${encodeURIComponent(agentId || "main")}/chat/messages`,
    AgentChatHistorySchema
  )
  if (result.err) {
    handleAgentChatReadError(`messages:${agentId || "main"}`, result.err)
    return emptyAgentChatHistory
  }
  return result.ok
}

export function editQueuedAgentChatMessage(
  agentId: string,
  messageID: string,
  input: { content: string; metadata?: Record<string, unknown> }
) {
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/${encodeURIComponent(
        agentId || "main"
      )}/chat/messages/${encodeURIComponent(messageID)}`,
    AgentChatEventSchema,
    { method: "PATCH", body: input }
  )
}

export function cancelAgentChatMessage(agentId: string, messageID: string) {
  return updateAgentChatMessageStatus(agentId, messageID, "canceled")
}

export function claimAgentChatMessage(agentId: string) {
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/${encodeURIComponent(agentId || "main")}/chat/messages/claim`,
    AgentChatEventSchema,
    { method: "POST", body: {} }
  )
}

export function updateAgentChatMessageStatus(
  agentId: string,
  messageID: string,
  status: "completed" | "failed" | "canceled"
) {
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/${encodeURIComponent(
        agentId || "main"
      )}/chat/messages/${encodeURIComponent(messageID)}`,
    AgentChatEventSchema,
    { method: "PATCH", body: { status } }
  )
}

export async function listAgentChatQueueSummaries(): Promise<AgentChatQueueSummaryList> {
  const result = await fetchDittoAPI(
    "/api/v5/agents/chat/queue-summary",
    AgentChatQueueSummaryListSchema
  )
  if (result.err) {
    handleAgentChatReadError("summary", result.err)
    return emptyAgentChatQueueSummaryList
  }
  return result.ok
}
