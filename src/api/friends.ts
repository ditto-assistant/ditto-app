import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

// ============================================================================
// Types
// ============================================================================

export const FriendUserSchema = z.object({
  uid: z.string(),
  username: z.string().optional().nullable().default(""),
  firstName: z.string().optional().nullable().default(""),
  lastName: z.string().optional().nullable().default(""),
})

export type FriendUser = z.infer<typeof FriendUserSchema>

export const FriendProfileSchema = z
  .object({
    avatar_url: z.string().optional().nullable(),
  })
  .transform((profile) => ({ avatarURL: profile.avatar_url ?? "" }))

export type FriendProfile = z.infer<typeof FriendProfileSchema>

/**
 * Raw user search result from GET /api/v4/users/search — unlike the friends
 * endpoints, this endpoint returns snake_case name fields.
 */
const UserSearchResultRawSchema = z.object({
  uid: z.string(),
  username: z.string().optional().nullable().default(""),
  first_name: z.string().optional().nullable().default(""),
  last_name: z.string().optional().nullable().default(""),
})

export const UserSearchResultsSchema = z
  .array(UserSearchResultRawSchema)
  .transform((users): FriendUser[] =>
    users.map((user) => ({
      uid: user.uid,
      username: user.username ?? "",
      firstName: user.first_name ?? "",
      lastName: user.last_name ?? "",
    }))
  )

export type UserSearchResults = z.infer<typeof UserSearchResultsSchema>

export const FriendshipSchema = z.object({
  id: z.number(),
  status: z.string(),
  direction: z.string().optional().nullable(),
  requester: FriendUserSchema,
  recipient: FriendUserSchema.optional().nullable(),
  /** Counterpart of the friendship relative to the caller */
  friend: FriendUserSchema.optional().nullable(),
  friendEmail: z.string().optional().nullable(),
  createdAt: z.string().optional().nullable().default(""),
  updatedAt: z.string().optional().nullable().default(""),
})

export type Friendship = z.infer<typeof FriendshipSchema>

export const FriendshipsSchema = z.array(FriendshipSchema)

export type SendFriendRequestInput = { username: string } | { email: string }

export type FriendRequestDirection = "all" | "incoming" | "outgoing"

// ============================================================================
// User Search API
// ============================================================================

/**
 * Search users by username prefix, "First Last" name prefix, or exact email
 * @example
 * const users = await searchUsers("maya")
 */
export async function searchUsers(query: string) {
  return await fetchDittoAPIOrThrow(
    `/api/v4/users/search?q=${encodeURIComponent(query)}`,
    UserSearchResultsSchema
  )
}

// ============================================================================
// Friends API
// ============================================================================

/**
 * Get accepted friendships for the current user
 * @example
 * const friends = await getFriends()
 */
export async function getFriends() {
  const url = (userId: string) => `/api/v4/users/${userId}/friends`
  return await fetchDittoAPIOrThrow(url, FriendshipsSchema)
}

/**
 * Get pending friend requests, optionally filtered by direction
 * @example
 * const requests = await getFriendRequests("incoming")
 */
export async function getFriendRequests(
  direction: FriendRequestDirection = "all"
) {
  const url = (userId: string) =>
    `/api/v4/users/${userId}/friends/requests?direction=${encodeURIComponent(direction)}`
  return await fetchDittoAPIOrThrow(url, FriendshipsSchema)
}

/**
 * Send a friend request by username or email (exactly one)
 * @example
 * const friendship = await sendFriendRequest({ username: "mayarivera" })
 * const invited = await sendFriendRequest({ email: "friend@example.com" })
 */
export async function sendFriendRequest(input: SendFriendRequestInput) {
  const url = (userId: string) => `/api/v4/users/${userId}/friends`
  return await fetchDittoAPIOrThrow(url, FriendshipSchema, {
    method: "POST",
    body: input,
  })
}

/**
 * Update a friendship status (only the recipient can accept)
 * @example
 * await updateFriendship(42, "accepted")
 */
export async function updateFriendship(
  friendshipId: number,
  status: "accepted" | "blocked"
) {
  const url = (userId: string) =>
    `/api/v4/users/${userId}/friends/${friendshipId}`
  return await fetchDittoAPIOrThrow(url, z.void(), {
    method: "PATCH",
    body: { status },
  })
}

/**
 * Remove a friendship (decline an incoming request, cancel an outgoing
 * request, or unfriend an accepted friend)
 * @example
 * await removeFriendship(42)
 */
export async function removeFriendship(friendshipId: number) {
  const url = (userId: string) =>
    `/api/v4/users/${userId}/friends/${friendshipId}`
  return await fetchDittoAPIOrThrow(url, z.void(), { method: "DELETE" })
}

// ============================================================================
// Display helpers
// ============================================================================

/** "First Last" if available, otherwise the @username, otherwise empty */
export function friendDisplayName(user: FriendUser | null | undefined): string {
  if (!user) return ""
  const name = [user.firstName ?? "", user.lastName ?? ""]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ")
  return name || (user.username ?? "") || ""
}

/** Counterpart user of a friendship relative to the caller */
export function friendshipCounterpart(
  friendship: Friendship
): FriendUser | null {
  if (friendship.friend) return friendship.friend
  if (friendship.direction === "incoming") return friendship.requester
  return friendship.recipient ?? null
}
