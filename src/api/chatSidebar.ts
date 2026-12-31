import { z } from "zod"
import { LEGACY_INSTRUCTION_KEEPER_ID } from "@/api/instructionExtensions"
import {
  AgentConnectionSchema,
  type ChatAgent,
  ChatAgentLastMessageSchema,
} from "@/api/chatAgents"
import {
  type Session,
  SessionMetadataSchema,
  SessionSchema,
  ThreadKindSchema,
} from "@/api/sessions"
import { idsShownByPlaceholders } from "@/lib/optimisticAgentId"

const DateLikeSchema = z.coerce.date().transform((date) => date.toISOString())

// The bounded sidebar SQL projects thought_train_id through ->>, so even
// numeric stored IDs arrive as strings. Normalize only this wire format;
// session consumers (including the seed editor) still receive a number.
const SidebarMetadataSchema = SessionMetadataSchema.extend({
  thought_train_id: z
    .union([
      z.number(),
      z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().safe()),
    ])
    .optional(),
})
  .optional()
  .nullable()
  .default(null)

const ChatSidebarItemRawSchema = z.object({
  id: z.string(),
  kgID: z.string().default(""),
  type: z.enum(["chat", "external"]).or(z.string()).default("chat"),
  title: z.string().default(""),
  status: z.string().default("active"),
  pinned: z.boolean().default(false),
  metadata: SidebarMetadataSchema,
  createdAt: DateLikeSchema,
  updatedAt: DateLikeSchema,
  lastActivityAt: DateLikeSchema.optional(),
  agentId: z.string().optional().default(""),
  // One unknown kind used to reject every page of the sidebar ("Couldn't load
  // chats") — router_session threads did exactly that. Unknown reads as absent.
  threadKind: ThreadKindSchema.optional().catch(undefined),
  provider: z.string().optional().default(""),
  unread: z.boolean().optional(),
  unreadMessages: z.number().int().optional(),
  readToken: z.string().optional(),
  memorySaving: z.boolean().optional(),
  notificationChannel: z.boolean().optional(),
  mutedUntil: z.string().nullable().optional(),
})

export const ChatSidebarItemSchema = ChatSidebarItemRawSchema.transform(
  (item) =>
    SessionSchema.parse({
      id: item.id,
      type: item.type,
      title: item.title,
      status: item.status,
      pinned: item.pinned,
      metadata: mergeProviderMetadata(item.metadata, item.provider),
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      lastActivityAt: item.lastActivityAt,
      unread: item.unread,
      unreadMessages: item.unreadMessages,
      readToken: item.readToken,
      agentId: item.agentId || undefined,
      threadKind: item.threadKind,
      memorySaving: item.memorySaving,
      notificationChannel: item.notificationChannel,
      mutedUntil: item.mutedUntil,
    })
)

function mergeProviderMetadata(
  metadata: z.infer<typeof SidebarMetadataSchema>,
  provider: string
) {
  if (!provider || provider === "ditto") return metadata
  return {
    ...(metadata ?? {}),
    provider: metadata?.provider ?? provider,
  }
}

export type ChatSidebarSession = z.infer<typeof ChatSidebarItemSchema>

const ChatSidebarAgentRawSchema = z.object({
  id: z.string(),
  kind: z.string().default("chat"),
  name: z.string().default(""),
  mainThreadId: z.string().default(""),
  kgId: z.string().default(""),
  status: z.string().default("active"),
  provider: z.string().optional().default(""),
  pinned: z.boolean().default(false),
  threadCount: z.number().int().default(0),
  lastActivityAt: z.coerce.date().nullable().default(null),
  createdAt: z.coerce.date().optional(),
  updatedAt: z.coerce.date().optional(),
  metadata: z.record(z.string(), z.unknown()).default({}),
  connections: z.array(AgentConnectionSchema).default([]),
  unreadChats: z.number().int().optional(),
  unreadMessages: z.number().int().optional(),
  pendingApprovals: z.number().int().optional(),
  lastMessage: ChatAgentLastMessageSchema.optional(),
})

export const ChatSidebarAgentSchema = ChatSidebarAgentRawSchema.transform(
  (agent): ChatAgent => ({
    id: agent.id,
    kind: agent.kind,
    name: agent.name,
    mainThreadId: agent.mainThreadId,
    kgId: agent.kgId,
    status: agent.status,
    pinned: agent.pinned,
    threadCount: agent.threadCount,
    lastActivityAt: agent.lastActivityAt,
    createdAt: agent.createdAt,
    updatedAt: agent.updatedAt,
    metadata: {
      ...agent.metadata,
      ...(agent.provider &&
      !agent.metadata.provider &&
      agent.provider !== "ditto"
        ? { provider: agent.provider }
        : {}),
    },
    connections: agent.connections,
    unreadChats: agent.unreadChats,
    unreadMessages: agent.unreadMessages,
    pendingApprovals: agent.pendingApprovals,
    lastMessage: agent.lastMessage,
  })
)

export const ChatSidebarPinnedPageSchema = z.object({
  items: z.array(ChatSidebarItemSchema).default([]),
  nextCursor: z.string().optional().default(""),
  total: z.number().int().default(0),
  returned: z.number().int().default(0),
  hasMore: z.boolean().default(false),
})

export const ChatSidebarListSchema = z.object({
  items: z.array(ChatSidebarItemSchema).default([]),
  nextCursor: z.string().optional().default(""),
  agents: z.array(ChatSidebarAgentSchema).default([]),
  firstPartyApps: z.array(ChatSidebarAgentSchema).optional(),
  agentsTotal: z.number().int().optional(),
  agentNextCursor: z.string().optional().default(""),
  pinned: ChatSidebarPinnedPageSchema.default({
    items: [],
    nextCursor: "",
    total: 0,
    returned: 0,
    hasMore: false,
  }),
  warnings: z
    .array(z.object({ code: z.string(), message: z.string().default("") }))
    .optional()
    .default([]),
})

export const ChatSidebarSelectedItemSchema = z.object({
  item: ChatSidebarItemSchema,
  agents: z.array(ChatSidebarAgentSchema).default([]),
})

export const ChatSidebarProviderCountSchema = z.object({
  provider: z.string(),
  total: z.number().int().default(0),
  pinned: z.number().int().default(0),
  unread: z.number().int().optional(),
  unreadMessages: z.number().int().optional(),
})

/**
 * One Router — a single inference endpoint — with server-authoritative totals.
 * Separate from `providers` because a Router is not a chat app: it gets its
 * own row in the directory rather than being folded into one "inference" row.
 */
export const ChatSidebarRouterCountSchema = z.object({
  routerId: z.string(),
  slug: z.string().optional().default(""),
  name: z.string().optional().default(""),
  total: z.number().int().default(0),
  pinned: z.number().int().default(0),
  lastActivityAt: z.string().optional().default(""),
})

export const ChatSidebarCountsSchema = z.object({
  total: z.number().int().default(0),
  pinnedTotal: z.number().int().default(0),
  unreadTotal: z.number().int().default(0),
  unreadMessages: z.number().int().default(0),
  agentsTotal: z.number().int().optional(),
  providers: z.array(ChatSidebarProviderCountSchema).default([]),
  // Absent on a backend that predates per-Router counts; an empty list then
  // means "no authoritative totals", not "no Routers".
  routers: z.array(ChatSidebarRouterCountSchema).optional().default([]),
})

export const ChatSidebarUnreadSchema = z.object({
  items: z.array(ChatSidebarItemSchema).default([]),
  agents: z.array(ChatSidebarAgentSchema).default([]),
  agentsTotal: z.number().int().optional(),
  nextCursor: z.string().optional().default(""),
  total: z.number().int().default(0),
  unreadMessages: z.number().int().default(0),
})

export const ChatSidebarMarkReadSchema = z.object({
  id: z.string().optional().default(""),
  provider: z.string().default(""),
  marked: z.boolean().default(false),
  readAt: z.string().optional().default(""),
  item: ChatSidebarItemSchema.optional(),
  unreadMessages: z.number().int().optional(),
})

export type ChatSidebarReadAllScope = "all" | "apps" | "provider" | "agent"

export type ChatSidebarReadAllRequest = {
  scope: ChatSidebarReadAllScope
  provider?: string
  agentId?: string
}

export const ChatSidebarReadAllSchema = z.object({
  scope: z.enum(["all", "apps", "provider", "agent"]),
  provider: z.string().optional().default(""),
  agentId: z.string().optional().default(""),
  markedChats: z.number().int().default(0),
  markedMessages: z.number().int().default(0),
  readAt: z.string().optional().default(""),
})

export const ChatSidebarDiscordAccountSchema = z.object({
  accountId: z.string(),
  displayName: z.string().optional().default(""),
  handle: z.string().optional().default(""),
  connected: z.boolean().optional().default(false),
})

export const ChatSidebarDiscordDirectorySchema = z.object({
  items: z.array(ChatSidebarItemSchema).default([]),
  accounts: z.array(ChatSidebarDiscordAccountSchema).default([]),
  desktopOnline: z.boolean().optional(),
  truncated: z.boolean().optional().default(false),
})

export type ChatSidebarList = z.infer<typeof ChatSidebarListSchema>
export type ChatSidebarSelectedItem = z.infer<
  typeof ChatSidebarSelectedItemSchema
>
export type ChatSidebarCounts = z.infer<typeof ChatSidebarCountsSchema>
export type ChatSidebarUnread = z.infer<typeof ChatSidebarUnreadSchema>
export type ChatSidebarMarkRead = z.infer<typeof ChatSidebarMarkReadSchema>
export type ChatSidebarReadAll = z.infer<typeof ChatSidebarReadAllSchema>
export type ChatSidebarDiscordAccount = z.infer<
  typeof ChatSidebarDiscordAccountSchema
>
export type ChatSidebarDiscordDirectory = z.infer<
  typeof ChatSidebarDiscordDirectorySchema
>

export function chatSidebarBaseUrl(userId: string) {
  return `/api/v3/users/${encodeURIComponent(userId)}/chat-sidebar`
}

export function chatSidebarDiscordDirectoryUrl(userId: string, kgID: string) {
  const params = new URLSearchParams()
  if (kgID) params.set("kg", kgID)
  const qs = params.toString()
  return `${chatSidebarBaseUrl(userId)}/discord-directory${qs ? `?${qs}` : ""}`
}

export function chatSidebarListUrl(
  userId: string,
  options: {
    kgID: string
    status?: "active" | "archived"
    q?: string
    provider?: string
    /**
     * One Router (inference endpoint) identity. Scopes the lane to that
     * endpoint's threads; the server applies it inside the SQL lane under the
     * caller's own user/graph scope.
     */
    router?: string
    /** Exact owning agent; applied by the server before pagination/search. */
    agentId?: string
    /** Directory-only response, independent of the recent chat lane. */
    view?: "agents"
    /**
     * Exclude synced messaging-app connector rows before LIMIT in `view=agents`
     * while preserving Ditto agents, Router (`inference_endpoint`) rows, and
     * the page-1 `firstPartyApps` lane.
     */
    excludeConnectors?: boolean
    agentLimit?: number
    limit?: number
    cursor?: string
    pinnedLimit?: number
    pinnedCursor?: string
    /** Pages the agent directory or standalone agent search. */
    agentCursor?: string
  }
) {
  const params = new URLSearchParams({ status: options.status ?? "active" })
  if (options.kgID) params.set("kg", options.kgID)
  if (options.q) params.set("q", options.q)
  if (options.provider) params.set("provider", options.provider)
  if (options.router) params.set("router", options.router)
  if (options.agentId) params.set("agentId", options.agentId)
  if (options.view) params.set("view", options.view)
  if (options.excludeConnectors) params.set("excludeConnectors", "1")
  if (options.agentLimit) params.set("agentLimit", String(options.agentLimit))
  if (options.limit) params.set("limit", String(options.limit))
  if (options.cursor) params.set("cursor", options.cursor)
  if (options.pinnedLimit)
    params.set("pinnedLimit", String(options.pinnedLimit))
  if (options.pinnedCursor) params.set("pinnedCursor", options.pinnedCursor)
  if (options.agentCursor) params.set("agentCursor", options.agentCursor)
  return `${chatSidebarBaseUrl(userId)}?${params}`
}

export function chatSidebarItemUrl(
  userId: string,
  itemId: string,
  kgID: string
) {
  const params = new URLSearchParams()
  if (kgID) params.set("kg", kgID)
  const qs = params.toString()
  return `${chatSidebarBaseUrl(userId)}/items/${encodeURIComponent(itemId)}${
    qs ? `?${qs}` : ""
  }`
}

export function chatSidebarReadUrl(
  userId: string,
  itemId: string,
  kgID: string,
  provider?: string
) {
  const params = new URLSearchParams()
  if (kgID) params.set("kg", kgID)
  if (provider) params.set("provider", provider)
  const qs = params.toString()
  return `${chatSidebarBaseUrl(userId)}/items/${encodeURIComponent(itemId)}/read${
    qs ? `?${qs}` : ""
  }`
}

export function chatSidebarReadAllUrl(userId: string, kgID: string) {
  const params = new URLSearchParams()
  if (kgID) params.set("kg", kgID)
  const qs = params.toString()
  return `${chatSidebarBaseUrl(userId)}/read-all${qs ? `?${qs}` : ""}`
}

export function chatSidebarCountsUrl(userId: string, kgID: string) {
  const params = new URLSearchParams({ status: "active" })
  if (kgID) params.set("kg", kgID)
  return `${chatSidebarBaseUrl(userId)}/counts?${params}`
}

export function chatSidebarUnreadUrl(
  userId: string,
  options: { kgID: string; cursor?: string; provider?: string; limit?: number }
) {
  const params = new URLSearchParams({ status: "active" })
  if (options.kgID) params.set("kg", options.kgID)
  if (options.provider) params.set("provider", options.provider)
  if (options.cursor) params.set("cursor", options.cursor)
  if (options.limit) params.set("limit", String(options.limit))
  return `${chatSidebarBaseUrl(userId)}/unread?${params}`
}

/**
 * Chats in order, each id once. While a new agent's placeholder is listed, its
 * real chat is left out: they are the same one (DITTO-5034).
 */
export function dedupeSessions(sessions: readonly Session[]): Session[] {
  const out: Session[] = []
  const seen = idsShownByPlaceholders(sessions) ?? new Set<string>()
  for (const session of sessions) {
    if (seen.has(session.id)) continue
    seen.add(session.id)
    out.push(session)
  }
  return out
}

/**
 * Agents in order, each id once. Every sidebar, directory and search agent
 * list goes through here, so this is also where the legacy Instruction keeper
 * is left out (DITTO-3245): learning is Main Ditto's now, and an older
 * backend may still return the row. Its history is kept; only that exact id
 * is skipped. A real agent whose placeholder is still listed is left out too,
 * until the placeholder is replaced by it (DITTO-5034).
 */
export function dedupeAgents(agents: readonly ChatAgent[]): ChatAgent[] {
  const out: ChatAgent[] = []
  const seen = idsShownByPlaceholders(agents) ?? new Set<string>()
  for (const agent of agents) {
    if (seen.has(agent.id) || agent.id === LEGACY_INSTRUCTION_KEEPER_ID)
      continue
    seen.add(agent.id)
    out.push(agent)
  }
  return out
}
