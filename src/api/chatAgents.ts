import { z } from "zod"
import { type Session, SessionListSchema } from "@/api/sessions"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { AgentMemorySettings } from "@/lib/memorySourcePreferences"
import { Result } from "@/types/common"

/**
 * First-class agents (`/api/v5/chat-agents`). An agent owns threads: its main
 * thread (the row the sidebar used to call "the agent") plus normal threads
 * opened by the user or by coding-agent / MCP sessions. External connections
 * (MCP keys, OAuth grants, inference endpoints, connectors) attach to an agent
 * and write into its threads.
 */

export const CHAT_AGENT_KINDS = [
  "main",
  "chat",
  "inference_endpoint",
  "mcp",
  "connector",
  "agent_account",
] as const
export const ChatAgentKindSchema = z.enum(CHAT_AGENT_KINDS)
export type ChatAgentKind = z.infer<typeof ChatAgentKindSchema>

export const AGENT_CONNECTION_KINDS = [
  "mcp_api_key",
  "mcp_oauth",
  "mcp",
  "cli",
  "inference_endpoint",
  "connector",
] as const
export const AgentConnectionKindSchema = z.enum(AGENT_CONNECTION_KINDS)
export type AgentConnectionKind = z.infer<typeof AgentConnectionKindSchema>

export const AgentConnectionSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  kind: AgentConnectionKindSchema.or(z.string()),
  refId: z.string().default(""),
  name: z.string().default(""),
  metadata: z.record(z.string(), z.unknown()).default({}).optional(),
  isWriteOwner: z.boolean().default(false).optional(),
  sessionCooldownSeconds: z.number().int().default(600),
  createdAt: z.coerce.date(),
  lastUsedAt: z.coerce.date().nullable().default(null),
  expiresAt: z.coerce.date().nullable().default(null),
  revokedAt: z.coerce.date().nullable().default(null),
  /** Plaintext key, present once when the connection minted a new MCP key. */
  key: z.string().optional(),
})
export type AgentConnection = z.infer<typeof AgentConnectionSchema>

/**
 * The newest message in an agent's most recently active chat, as one line of
 * plain text. Only the agent directory sends it, and only to the person whose
 * chats they are.
 */
export const ChatAgentLastMessageSchema = z.object({
  at: z.coerce.date(),
  threadId: z.string().default(""),
  text: z.string(),
  senderName: z.string().optional().default(""),
  fromSelf: z.boolean().default(false),
})
export type ChatAgentLastMessage = z.infer<typeof ChatAgentLastMessageSchema>

export const ChatAgentSchema = z.object({
  id: z.string(),
  kind: ChatAgentKindSchema.or(z.string()).default("chat"),
  name: z.string().default(""),
  mainThreadId: z.string().default(""),
  kgId: z.string().default(""),
  status: z.string().default("active"),
  pinned: z.boolean().default(false),
  threadCount: z.number().int().default(0),
  lastActivityAt: z.coerce.date().nullable().default(null),
  createdAt: z.coerce.date().optional(),
  updatedAt: z.coerce.date().optional(),
  metadata: z.record(z.string(), z.unknown()).default({}),
  connections: z.array(AgentConnectionSchema).default([]),
  /** Directory only. Undefined means the server did not compute it. */
  unreadChats: z.number().int().optional(),
  unreadMessages: z.number().int().optional(),
  /**
   * Directory only: tool calls this agent parked for you that are still
   * waiting for a decision ("needs you"). Server state, so it clears on every
   * device once anyone decides them. Undefined when not computed (another
   * person's shared graph, or an older backend).
   */
  pendingApprovals: z.number().int().optional(),
  lastMessage: ChatAgentLastMessageSchema.optional(),
})
export type ChatAgent = z.infer<typeof ChatAgentSchema>

export const ChatAgentsResponseSchema = z.object({
  agents: z.array(ChatAgentSchema).default([]),
})

export const AgentSessionSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  threadId: z.string().default(""),
  connectionId: z.string().nullable().default(null),
  sessionKey: z.string().default(""),
  mode: z.enum(["explicit", "implicit", "harness"]).or(z.string()),
  titleStatus: z.string().default("pending"),
  activityCount: z.number().int().default(0),
  startedAt: z.coerce.date(),
  lastActivityAt: z.coerce.date(),
  endedAt: z.coerce.date().nullable().default(null),
})
export type AgentSession = z.infer<typeof AgentSessionSchema>

export const AgentSessionsResponseSchema = z.object({
  sessions: z.array(AgentSessionSchema).default([]),
})

export const AgentConnectionsResponseSchema = z.object({
  connections: z.array(AgentConnectionSchema).default([]),
})

/** Counts of what a move / merge carried over (`POST .../move`, `.../merge`). */
export const MoveSummarySchema = z.object({
  threads: z.number().int().default(0),
  pairs: z.number().int().default(0),
  artifacts: z.number().int().default(0),
  jobs: z.number().int().default(0),
  subjectsMoved: z.number().int().default(0),
  subjectsCloned: z.number().int().default(0),
  endpoints: z.number().int().default(0),
  keys: z.number().int().default(0),
  agents: z.number().int().default(0),
})
export type MoveSummary = z.infer<typeof MoveSummarySchema>

export const ChatAgentMoveResultSchema = z.object({
  agent: ChatAgentSchema,
  moved: MoveSummarySchema,
})
export type ChatAgentMoveResult = z.infer<typeof ChatAgentMoveResultSchema>

/** A pending agent transfer between accounts (outgoing or incoming). */
export const AgentTransferSchema = z.object({
  transferId: z.number().int(),
  agentId: z.string(),
  agentName: z.string().default(""),
  fromUsername: z.string().optional(),
  fromEmail: z.string().optional(),
  targetUsername: z.string().optional(),
  createdAt: z.coerce.date(),
  expiresAt: z.coerce.date(),
})
export type AgentTransfer = z.infer<typeof AgentTransferSchema>

export const IncomingAgentTransfersResponseSchema = z.object({
  transfers: z.array(AgentTransferSchema).default([]),
})

/** `GET /chat-agents/{id}/threads` shares the sessions list shape. */
export const ChatAgentThreadsResponseSchema = SessionListSchema
export const ChatAgentThreadSchema = SessionListSchema.shape.items.element

export {
  CONNECTION_DURATIONS,
  connectionDurationSeconds,
  SESSION_COOLDOWNS,
} from "@/lib/connectionDuration"
export type {
  ConnectionDuration,
  SessionCooldown,
} from "@/lib/connectionDuration"
import type { ConnectionDuration } from "@/lib/connectionDuration"

import type { PixelAvatarCustomization } from "@/components/shell/PixelAvatar"

export interface CreateChatAgentInput {
  name: string
  kg?: string
  /** Optional explicit Ditto Pixel color/shape override. */
  avatar?: PixelAvatarCustomization
  /** Ask the new agent to speak first (backend flag `agent_welcome`). */
  welcome?: boolean
}

export interface UpdateChatAgentInput {
  name?: string
  status?: string
  pinned?: boolean
  /** Optional explicit Ditto Pixel color/shape override. */
  avatar?: PixelAvatarCustomization
  /** Per-agent automatic memory recall and connected-app context toggles. */
  memory?: AgentMemorySettings
}

export interface CreateAgentThreadInput {
  title?: string
}

export type CreateAgentConnectionInput = {
  kind: AgentConnectionKind
  name: string
  sessionCooldownSeconds?: number
  /** Attach an existing MCP key. */
  keyId?: string | number
  /** Or mint a new MCP key with this expiry. */
  mint?: { name: string; expiresIn: ConnectionDuration }
}

export interface UpdateAgentConnectionInput {
  name?: string
  sessionCooldownSeconds?: number
  agentId?: string
}

export interface MoveChatAgentInput {
  /** Destination graph kgID; "" or "main" for the caller's personal main. */
  targetKg: string
}

export interface MergeChatAgentsInput {
  /** Agents folded INTO the path (target) agent; they are removed afterwards. */
  sourceAgentIds: string[]
  /** Graph the sources live in, when not the target's graph. */
  sourceKg?: string
}

export interface CreateAgentTransferInput {
  /** "@username" or an email address. */
  target: string
}

export interface AcceptAgentTransferInput {
  /** Destination graph kgID; omitted = the recipient's personal main. */
  targetKg?: string
}

const base = "/api/v5/chat-agents"
const seg = (v: string) => encodeURIComponent(v)
/** Appends the `?kg=` graph scope the chat-agent routes take (omitted for main). */
function withKg(path: string, kg?: string): string {
  return kg ? `${path}?kg=${encodeURIComponent(kg)}` : path
}

export function createChatAgent(
  input: CreateChatAgentInput
): Promise<Result<ChatAgent>> {
  return fetchDittoAPI(withKg(base, input.kg), ChatAgentSchema, {
    method: "POST",
    body: input,
  })
}

/**
 * Update a chat agent's name, status, pin, or Pixel avatar.
 * When `agentId` is `"main"` (or `"main:<kg>"`), the backend resolves and
 * idempotently materializes personal or owned-Space Main before applying the
 * edit, so fresh accounts can rename or customize Main Ditto immediately.
 */
export function updateChatAgent(
  agentId: string,
  input: UpdateChatAgentInput,
  kg?: string
): Promise<Result<ChatAgent>> {
  return fetchDittoAPI(withKg(`${base}/${seg(agentId)}`, kg), ChatAgentSchema, {
    method: "PATCH",
    body: input,
  })
}

export function createChatAgentThread(
  agentId: string,
  input: CreateAgentThreadInput = {},
  kg?: string
): Promise<Result<Session>> {
  return fetchDittoAPI(
    withKg(`${base}/${seg(agentId)}/threads`, kg),
    ChatAgentThreadSchema,
    { method: "POST", body: input }
  )
}

/**
 * Materialize an owned Space's Main so a first send can write it directly.
 * The send path never creates a Space Main (`main` there stores pairs under
 * no Main row, and `main:<kg>` is refused until the row exists), while a Main
 * PATCH without fields is the backend's explicit, idempotent Main write: it
 * inserts `main:<kg>` once and changes nothing on an existing row. Personal
 * Main needs no call; sending to `main` creates it.
 */
export function ensureSpaceMain(
  uid: string,
  kg: string
): Promise<Result<Session>> {
  return fetchDittoAPI(
    `/api/v3/users/${seg(uid)}/sessions/main?kg=${seg(kg)}`,
    ChatAgentThreadSchema,
    { method: "PATCH", body: {} }
  )
}

export function createAgentConnection(
  agentId: string,
  input: CreateAgentConnectionInput
): Promise<Result<AgentConnection>> {
  return fetchDittoAPI(
    `${base}/${seg(agentId)}/connections`,
    AgentConnectionSchema,
    { method: "POST", body: input }
  )
}

export function updateAgentConnection(
  agentId: string,
  connectionId: string,
  input: UpdateAgentConnectionInput
): Promise<Result<AgentConnection>> {
  return fetchDittoAPI(
    `${base}/${seg(agentId)}/connections/${seg(connectionId)}`,
    AgentConnectionSchema,
    { method: "PATCH", body: input }
  )
}

export function revokeAgentConnection(
  agentId: string,
  connectionId: string
): Promise<Result<unknown>> {
  return fetchDittoAPI(
    `${base}/${seg(agentId)}/connections/${seg(connectionId)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

export function moveChatAgent(
  agentId: string,
  input: MoveChatAgentInput,
  kg?: string
): Promise<Result<ChatAgentMoveResult>> {
  return fetchDittoAPI(
    withKg(`${base}/${seg(agentId)}/move`, kg),
    ChatAgentMoveResultSchema,
    { method: "POST", body: input }
  )
}

export function mergeChatAgents(
  targetAgentId: string,
  input: MergeChatAgentsInput,
  kg?: string
): Promise<Result<ChatAgentMoveResult>> {
  return fetchDittoAPI(
    withKg(`${base}/${seg(targetAgentId)}/merge`, kg),
    ChatAgentMoveResultSchema,
    { method: "POST", body: input }
  )
}

export function createAgentTransfer(
  agentId: string,
  input: CreateAgentTransferInput,
  kg?: string
): Promise<Result<AgentTransfer>> {
  return fetchDittoAPI(
    withKg(`${base}/${seg(agentId)}/transfer`, kg),
    AgentTransferSchema,
    { method: "POST", body: input }
  )
}

/** The pending outgoing transfer for an agent; the backend answers 404 when none. */
export function getAgentTransfer(
  agentId: string,
  kg?: string
): Promise<Result<AgentTransfer>> {
  return fetchDittoAPI(
    withKg(`${base}/${seg(agentId)}/transfer`, kg),
    AgentTransferSchema
  )
}

export function cancelAgentTransfer(
  agentId: string,
  kg?: string
): Promise<Result<unknown>> {
  return fetchDittoAPI(
    withKg(`${base}/${seg(agentId)}/transfer/cancel`, kg),
    z.unknown(),
    { method: "POST" }
  )
}

const transfersBase = "/api/v5/agent-transfers"

export function listIncomingAgentTransfers(): Promise<
  Result<z.infer<typeof IncomingAgentTransfersResponseSchema>>
> {
  return fetchDittoAPI(
    `${transfersBase}/incoming`,
    IncomingAgentTransfersResponseSchema
  )
}

export function acceptAgentTransfer(
  transferId: number,
  input: AcceptAgentTransferInput = {}
): Promise<Result<ChatAgentMoveResult>> {
  return fetchDittoAPI(
    `${transfersBase}/${seg(String(transferId))}/accept`,
    ChatAgentMoveResultSchema,
    { method: "POST", body: input }
  )
}

export function declineAgentTransfer(
  transferId: number
): Promise<Result<unknown>> {
  return fetchDittoAPI(
    `${transfersBase}/${seg(String(transferId))}/decline`,
    z.unknown(),
    { method: "POST" }
  )
}

/** Whether an agent fronts an inference endpoint (has a live endpoint connection). */
export function agentInferenceEndpointId(
  agent: Pick<ChatAgent, "connections">
): string | null {
  const conn = agent.connections.find(
    (c) => c.kind === "inference_endpoint" && !c.revokedAt
  )
  return conn?.refId || null
}

/** Sidebar / picker label for an agent. The Main Agent is always "Main Agent". */
export function chatAgentDisplayName(
  agent: Pick<ChatAgent, "id" | "name">,
  mainLabel: string,
  untitledLabel: string
): string {
  if (agent.id === "main") return mainLabel
  return agent.name.trim() || untitledLabel
}
