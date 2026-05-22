import { z } from "zod"
import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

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
  actionType: z.string().optional().default(""),
  title: z.string().optional().default(""),
  body: z.string().optional().default(""),
  payload: MetadataSchema,
  error: z.string().optional().default(""),
  createdAt: DateStringSchema,
})

export const AgentChatHistorySchema = z.object({
  items: z.array(AgentChatEventSchema),
})

export type AgentChatEvent = z.infer<typeof AgentChatEventSchema>
export type AgentChatHistory = z.infer<typeof AgentChatHistorySchema>

export interface EnqueueAgentMessageInput {
  clientMessageID: string
  content: string
  metadata?: Record<string, unknown>
}

export interface RequestAgentPermissionInput {
  messageID?: string
  actionType: string
  title: string
  body?: string
  payload?: Record<string, unknown>
}

export interface DecideAgentPermissionInput {
  permissionID: string
  decision: "approved" | "denied"
  payload?: Record<string, unknown>
}

export function agentChatWebSocketURL(agentId: string, threadId: string) {
  const baseURL = new URL(getAPIBaseURL())
  baseURL.protocol = baseURL.protocol === "https:" ? "wss:" : "ws:"
  baseURL.pathname = `/api/v5/agents/${encodeURIComponent(agentId)}/chat/ws`
  baseURL.search = new URLSearchParams({ thread_id: threadId }).toString()
  return baseURL.toString()
}

export function listAgentChatMessages(agentId: string, threadId: string) {
  const params = new URLSearchParams({ thread_id: threadId })
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/${encodeURIComponent(agentId)}/chat/messages?${params}`,
    AgentChatHistorySchema
  )
}

export function sendAgentMessage(
  socket: WebSocket,
  input: EnqueueAgentMessageInput
) {
  socket.send(
    JSON.stringify({
      type: "enqueue",
      clientMessageID: input.clientMessageID,
      content: input.content,
      metadata: input.metadata,
    })
  )
}

export function requestAgentPermission(
  socket: WebSocket,
  input: RequestAgentPermissionInput
) {
  socket.send(
    JSON.stringify({
      type: "request_permission",
      messageID: input.messageID,
      actionType: input.actionType,
      title: input.title,
      body: input.body,
      payload: input.payload,
    })
  )
}

export function decideAgentPermission(
  socket: WebSocket,
  input: DecideAgentPermissionInput
) {
  socket.send(
    JSON.stringify({
      type: "permission_decision",
      permissionID: input.permissionID,
      decision: input.decision,
      payload: input.payload,
    })
  )
}
