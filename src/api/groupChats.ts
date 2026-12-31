import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export const GroupChatAvatarSchema = z
  .object({
    color: z.string().optional(),
    shape: z.string().optional(),
    outfit: z.string().optional(),
    body: z.number().optional(),
    tint: z.number().optional(),
    eyewear: z.number().optional(),
    headwear: z.number().optional(),
    extra: z.number().optional(),
  })
  .nullable()
  .optional()

export type GroupChatAvatar = z.infer<typeof GroupChatAvatarSchema>

export const GroupChatTurnPolicySchema = z.object({
  mode: z
    .enum(["addressed_or_lead", "lead_only", "all_on_human"])
    .default("addressed_or_lead"),
  maxAgentHops: z.number().int().default(2),
  maxRepliesPerTurn: z.number().int().default(4),
  allowAgentToAgent: z.boolean().default(true),
})

export type GroupChatTurnPolicy = z.infer<typeof GroupChatTurnPolicySchema>

export const GroupChatParticipantSchema = z.object({
  id: z.string(),
  participantType: z.enum(["human", "agent"]),
  participantId: z.string(),
  agentUserId: z.string().optional().default(""),
  agentKgId: z.string().optional().default(""),
  role: z.enum(["creator", "lead", "member"]),
  name: z.string(),
  username: z.string().optional().default(""),
  email: z.string().optional().default(""),
  addedByUid: z.string().optional().default(""),
  avatar: GroupChatAvatarSchema,
  createdAt: z.string(),
})

export type GroupChatParticipant = z.infer<typeof GroupChatParticipantSchema>

export const GroupChatMessageSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  threadUserId: z.string(),
  authorType: z.enum(["human", "agent", "system"]),
  authorUid: z.string().optional().default(""),
  authorAgentId: z.string().optional().default(""),
  authorAgentKgId: z.string().optional().default(""),
  authorName: z.string(),
  authorUsername: z.string().optional().default(""),
  avatar: GroupChatAvatarSchema,
  content: z.string(),
  replyToMessageId: z.string().optional().default(""),
  turnRootMessageId: z.string().optional().default(""),
  hop: z.number().int().optional().default(0),
  mentionedAgentIds: z.array(z.string()).optional().default([]),
  status: z.string().optional().default("sent"),
  clientMessageId: z.string().optional().default(""),
  createdAt: z.string(),
})

export type GroupChatMessage = z.infer<typeof GroupChatMessageSchema>

export const GroupChatSummarySchema = z.object({
  id: z.string(),
  threadUserId: z.string(),
  title: z.string(),
  status: z.string(),
  kgId: z.string().optional().default(""),
  creatorUid: z.string(),
  participants: z.array(GroupChatParticipantSchema).default([]),
  turnPolicy: GroupChatTurnPolicySchema,
  lastMessage: GroupChatMessageSchema.nullable().optional(),
  canManageParticipants: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
})

export type GroupChatSummary = z.infer<typeof GroupChatSummarySchema>

export const GroupChatsListResponseSchema = z.object({
  items: z.array(GroupChatSummarySchema).default([]),
  nextCursor: z.string().optional().default(""),
})

export type GroupChatsListResponse = z.infer<
  typeof GroupChatsListResponseSchema
>

/**
 * Fetches all keyset-paginated group chat pages for the signed-in user.
 * Cursors are plain server strings so no Solid reactive proxy is ever fed
 * back into query options.
 */
export async function listAllGroupChats(
  pageSize = 50,
  maxPages = 20
): Promise<GroupChatsListResponse> {
  const items: GroupChatSummary[] = []
  const seenIds = new Set<string>()
  const seenCursors = new Set<string>()
  let cursor = ""
  for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
    const query = cursor
      ? `/api/v5/group-chats?limit=${pageSize}&cursor=${encodeURIComponent(cursor)}`
      : `/api/v5/group-chats?limit=${pageSize}`
    const parsed = await fetchDittoAPIOrThrow(
      query,
      GroupChatsListResponseSchema
    )
    for (const item of parsed.items) {
      if (!seenIds.has(item.id)) {
        seenIds.add(item.id)
        items.push(item)
      }
    }
    const next = parsed.nextCursor.trim()
    if (!next || seenCursors.has(next)) {
      return { items, nextCursor: "" }
    }
    seenCursors.add(next)
    cursor = next
  }
  return { items, nextCursor: cursor }
}

export const GroupChatMessagesResponseSchema = z.object({
  items: z.array(GroupChatMessageSchema).default([]),
})

export const CreateGroupChatResponseSchema = z.object({
  groupChat: GroupChatSummarySchema,
  openingMessage: GroupChatMessageSchema.nullable().optional(),
  replies: z.array(GroupChatMessageSchema).optional().default([]),
  policyReason: z.string().optional().default(""),
  policyCapped: z.boolean().optional().default(false),
})

export type CreateGroupChatResponse = z.infer<
  typeof CreateGroupChatResponseSchema
>

export const PostGroupChatMessageResponseSchema = z.object({
  message: GroupChatMessageSchema,
  replies: z.array(GroupChatMessageSchema).optional().default([]),
  policyReason: z.string().optional().default(""),
  policyCapped: z.boolean().optional().default(false),
})

export type PostGroupChatMessageResponse = z.infer<
  typeof PostGroupChatMessageResponseSchema
>

export interface CreateGroupChatInput {
  title?: string
  spaceKgId?: string
  agents: Array<{ agent: string; spaceKgId?: string }>
  humans?: Array<{
    uid?: string
    email?: string
    username?: string
    ref?: string
  }>
  leadAgent?: string
  turnPolicy?: Partial<GroupChatTurnPolicy>
  openingMessage?: string
  waitForReplies?: boolean
  clientRequestId?: string
}

export interface PostGroupChatMessageInput {
  content: string
  mentionedAgentIds?: string[]
  clientMessageId?: string
  waitForReplies?: boolean
}

export interface AddGroupChatParticipantInput {
  participantType: "human" | "agent"
  human?: string
  uid?: string
  email?: string
  username?: string
  agent?: string
  spaceKgId?: string
  role?: "lead" | "member"
}

export async function listGroupChats(limit = 50): Promise<GroupChatSummary[]> {
  const res = await fetchDittoAPIOrThrow(
    `/api/v5/group-chats?limit=${limit}`,
    GroupChatsListResponseSchema
  )
  return res.items
}

export async function createGroupChat(
  input: CreateGroupChatInput
): Promise<CreateGroupChatResponse> {
  return fetchDittoAPIOrThrow(
    "/api/v5/group-chats",
    CreateGroupChatResponseSchema,
    {
      method: "POST",
      body: input,
    }
  )
}

export async function getGroupChat(
  threadId: string
): Promise<GroupChatSummary> {
  return fetchDittoAPIOrThrow(
    `/api/v5/group-chats/${encodeURIComponent(threadId)}`,
    GroupChatSummarySchema
  )
}

export async function listGroupChatMessages(
  threadId: string,
  limit = 100
): Promise<GroupChatMessage[]> {
  const res = await fetchDittoAPIOrThrow(
    `/api/v5/group-chats/${encodeURIComponent(threadId)}/messages?limit=${limit}`,
    GroupChatMessagesResponseSchema
  )
  return res.items
}

export async function postGroupChatMessage(
  threadId: string,
  input: PostGroupChatMessageInput
): Promise<PostGroupChatMessageResponse> {
  return fetchDittoAPIOrThrow(
    `/api/v5/group-chats/${encodeURIComponent(threadId)}/messages`,
    PostGroupChatMessageResponseSchema,
    {
      method: "POST",
      body: input,
    }
  )
}

export async function addGroupChatParticipant(
  threadId: string,
  input: AddGroupChatParticipantInput
): Promise<GroupChatSummary> {
  return fetchDittoAPIOrThrow(
    `/api/v5/group-chats/${encodeURIComponent(threadId)}/participants`,
    GroupChatSummarySchema,
    {
      method: "POST",
      body: input,
    }
  )
}

export async function removeGroupChatParticipant(
  threadId: string,
  participantType: "human" | "agent",
  participantId: string
): Promise<GroupChatSummary> {
  return fetchDittoAPIOrThrow(
    `/api/v5/group-chats/${encodeURIComponent(threadId)}/participants/${encodeURIComponent(participantType)}/${encodeURIComponent(participantId)}`,
    GroupChatSummarySchema,
    {
      method: "DELETE",
    }
  )
}
