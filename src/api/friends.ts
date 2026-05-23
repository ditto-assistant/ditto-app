import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

const FriendshipIDSchema = z.union([z.string(), z.number()]).transform(String)

export const FriendUserSummarySchema = z.object({
  uid: z.string(),
  username: z.string().optional().default(""),
  firstName: z.string().optional().default(""),
  lastName: z.string().optional().default(""),
})

export const FriendshipSchema = z.object({
  id: FriendshipIDSchema,
  status: z.string(),
  direction: z.string().optional().default(""),
  requester: FriendUserSummarySchema,
  recipient: FriendUserSummarySchema.optional().nullable(),
  friend: FriendUserSummarySchema.optional().nullable(),
  friendEmail: z.string().optional().nullable(),
  createdAt: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
})

export const FriendshipListSchema = z.array(FriendshipSchema)

export const MemorySharingSchema = z.object({
  id: z.string(),
  requesterUid: z.string(),
  targetUid: z.string(),
  friendshipId: FriendshipIDSchema,
  status: z.string(),
  scope: z.string(),
  threadId: z.string().optional().nullable(),
  createdAt: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
  requesterUsername: z.string().optional().default(""),
  requesterFirstName: z.string().optional().default(""),
  requesterLastName: z.string().optional().default(""),
  targetUsername: z.string().optional().default(""),
  targetFirstName: z.string().optional().default(""),
  targetLastName: z.string().optional().default(""),
})

export const MemorySharingListSchema = z.array(MemorySharingSchema)

export type FriendUserSummary = z.infer<typeof FriendUserSummarySchema>
export type Friendship = z.infer<typeof FriendshipSchema>
export type MemorySharing = z.infer<typeof MemorySharingSchema>

export type SendFriendRequestInput = {
  username?: string
  email?: string
}

export type UpdateFriendshipInput = {
  friendshipId: string
  status: "accepted" | "blocked"
}

export type CreateMemorySharingInput = {
  friendUid: string
  scope: "thread" | "global"
  threadId?: string
}

export function listFriends() {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/friends`,
    FriendshipListSchema
  )
}

export function listFriendRequests(
  direction: "all" | "incoming" | "outgoing" = "all"
) {
  const params = new URLSearchParams({ direction })
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/friends/requests?${params}`,
    FriendshipListSchema
  )
}

export function sendFriendRequest(input: SendFriendRequestInput) {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/friends`,
    FriendshipSchema,
    {
      method: "POST",
      body: {
        ...(input.username ? { username: input.username } : {}),
        ...(input.email ? { email: input.email } : {}),
      },
    }
  )
}

export function updateFriendship(input: UpdateFriendshipInput) {
  return fetchDittoAPIOrThrow(
    (userId) =>
      `/api/v4/users/${userId}/friends/${encodeURIComponent(input.friendshipId)}`,
    z.void(),
    { method: "PATCH", body: { status: input.status } }
  )
}

export function removeFriend(friendshipId: string) {
  return fetchDittoAPIOrThrow(
    (userId) =>
      `/api/v4/users/${userId}/friends/${encodeURIComponent(friendshipId)}`,
    z.void(),
    { method: "DELETE" }
  )
}

export function listMemorySharing() {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/memory-sharing`,
    MemorySharingListSchema
  )
}

export function requestMemorySharing(input: CreateMemorySharingInput) {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/memory-sharing`,
    MemorySharingSchema,
    {
      method: "POST",
      body: {
        friendUid: input.friendUid,
        scope: input.scope,
        threadId: input.threadId ?? "",
      },
    }
  )
}
