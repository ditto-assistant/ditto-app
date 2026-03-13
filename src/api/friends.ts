import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// --- Schemas ---

export const FriendshipStatusSchema = z.enum(["pending", "accepted", "blocked"])

export const FriendshipResponseSchema = z.object({
  id: z.number(),
  user_id: z.string(),
  friend_user_id: z.string().nullable(),
  friend_email: z.string().nullable(),
  status: FriendshipStatusSchema,
  created_at: z.string(),
  updated_at: z.string(),
  user_username: z.string(),
  user_first_name: z.string(),
  user_last_name: z.string(),
  friend_username: z.string(),
  friend_first_name: z.string(),
  friend_last_name: z.string(),
})

export const FriendshipListResponseSchema = z.array(FriendshipResponseSchema)

export const SendFriendRequestSchema = z.object({
  username: z.string().optional(),
  email: z.string().optional(),
})

export const UpdateFriendshipSchema = z.object({
  status: z.enum(["accepted", "blocked"]),
})

// --- Types ---

export type FriendshipStatus = z.infer<typeof FriendshipStatusSchema>
export type FriendshipResponse = z.infer<typeof FriendshipResponseSchema>
export type FriendshipListResponse = z.infer<
  typeof FriendshipListResponseSchema
>
export type SendFriendRequest = z.infer<typeof SendFriendRequestSchema>
export type UpdateFriendship = z.infer<typeof UpdateFriendshipSchema>

// --- API Functions ---

export function listFriends(
  userId: string
): Promise<Result<FriendshipListResponse>> {
  return fetchDittoAPI(
    `/api/v4/users/${userId}/friends`,
    FriendshipListResponseSchema
  )
}

export function listFriendRequests(
  userId: string
): Promise<Result<FriendshipListResponse>> {
  return fetchDittoAPI(
    `/api/v4/users/${userId}/friends/requests`,
    FriendshipListResponseSchema
  )
}

export function sendFriendRequest(
  userId: string,
  request: SendFriendRequest
): Promise<Result<FriendshipResponse>> {
  return fetchDittoAPI(
    `/api/v4/users/${userId}/friends`,
    FriendshipResponseSchema,
    {
      method: "POST",
      body: request,
    }
  )
}

export function updateFriendship(
  userId: string,
  friendshipId: number,
  request: UpdateFriendship
): Promise<Result<FriendshipResponse>> {
  return fetchDittoAPI(
    `/api/v4/users/${userId}/friends/${friendshipId}`,
    FriendshipResponseSchema,
    {
      method: "PATCH",
      body: request,
    }
  )
}

export function deleteFriendship(
  userId: string,
  friendshipId: number
): Promise<Result<{ success: boolean; message: string }>> {
  return fetchDittoAPI(
    `/api/v4/users/${userId}/friends/${friendshipId}`,
    z.object({ success: z.boolean(), message: z.string() }),
    { method: "DELETE" }
  )
}
