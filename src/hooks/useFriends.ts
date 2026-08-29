import { createMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { toast } from "sonner-solid"
import {
  FriendProfileSchema,
  FriendshipsSchema,
  removeFriendship,
  sendFriendRequest,
  type SendFriendRequestInput,
  updateFriendship,
  UserSearchResultsSchema,
} from "@/api/friends"
import { getErrorMessage, hasErrorStatus } from "@/types/errors"
import { msg, useT } from "@/i18n"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const friendsQueryKey = ["friends"] as const
export const friendRequestsQueryKey = ["friend-requests"] as const
export const friendProfileQueryKey = (username: string) =>
  ["friend-profile", username] as const

/** Accepted friendships for the current user. Data is undefined until success. */
export function useFriends() {
  return useDittoQuery({
    queryKey: friendsQueryKey,
    url: (userId) => `/api/v4/users/${userId}/friends`,
    schema: FriendshipsSchema,
    staleTime: 60 * 1000,
  })
}

/** Pending friend requests (incoming + outgoing). Data is undefined until success. */
export function useFriendRequests() {
  return useDittoQuery({
    queryKey: friendRequestsQueryKey,
    url: (userId) => `/api/v4/users/${userId}/friends/requests?direction=all`,
    schema: FriendshipsSchema,
    staleTime: 30 * 1000,
  })
}

/** Public profile metadata used to render a friend's avatar. */
export function useFriendProfile(username: Accessor<string>) {
  const normalizedUsername = () => username().trim().toLowerCase()

  return useDittoQuery({
    queryKey: () => friendProfileQueryKey(normalizedUsername()),
    url: () => `/api/v4/profile/${encodeURIComponent(normalizedUsername())}`,
    schema: FriendProfileSchema,
    enabled: () => normalizedUsername().length > 0,
    fallback: { avatarURL: "" },
    staleTime: 5 * 60 * 1000,
  })
}

/**
 * Search users by username prefix, name prefix, or exact email.
 * Enabled once the trimmed term reaches 2 characters.
 */
export function useUserSearch(term: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => ["user-search", term().trim()],
    url: () => `/api/v4/users/search?q=${encodeURIComponent(term().trim())}`,
    schema: UserSearchResultsSchema,
    enabled: () => term().trim().length >= 2,
    // No `fallback` on purpose. A fallback makes the query resolve
    // *successfully* with [] on a fetch/validation failure, so `isError` never
    // fires and an offline search is indistinguishable from "nobody matched"
    // (AGENTS.md, "`fallback` also masks errors"). Consumers already read
    // `data ?? []`, so dropping it costs them nothing and lets search surfaces
    // render a real error state.
    staleTime: 30 * 1000,
  })
}

const useInvalidateFriendQueries = () => {
  const queryClient = useQueryClient()
  return () => {
    queryClient.invalidateQueries({ queryKey: friendsQueryKey })
    queryClient.invalidateQueries({ queryKey: friendRequestsQueryKey })
  }
}

/** Send a friend request by username or email (exactly one). */
export function useSendFriendRequest() {
  const invalidate = useInvalidateFriendQueries()
  const t = useT()

  return createMutation(() => ({
    mutationFn: (input: SendFriendRequestInput) => sendFriendRequest(input),
    onSuccess: () => {
      invalidate()
      toast.success(t(msg("Friend request sent")))
    },
    onError: (error) => {
      console.error("Failed to send friend request:", error)
      if (hasErrorStatus(error, 409)) {
        toast.error(t(msg("You already have a friendship or pending request")))
        return
      }
      toast.error(getErrorMessage(error))
    },
  }))
}

/** Accept an incoming friend request (recipient only). */
export function useAcceptFriendRequest() {
  const invalidate = useInvalidateFriendQueries()
  const t = useT()

  return createMutation(() => ({
    mutationFn: (friendshipId: number) =>
      updateFriendship(friendshipId, "accepted"),
    onSuccess: () => {
      invalidate()
      toast.success(t(msg("Friend request accepted")))
    },
    onError: (error) => {
      console.error("Failed to accept friend request:", error)
      toast.error(getErrorMessage(error))
    },
  }))
}

/**
 * Remove a friendship: decline an incoming request, cancel an outgoing
 * request, or unfriend an accepted friend.
 */
export function useRemoveFriend() {
  const invalidate = useInvalidateFriendQueries()
  const t = useT()

  return createMutation(() => ({
    mutationFn: (input: { friendshipId: number; successMessage?: string }) =>
      removeFriendship(input.friendshipId),
    onSuccess: (_, input) => {
      invalidate()
      toast.success(input.successMessage ?? t(msg("Friend removed")))
    },
    onError: (error) => {
      console.error("Failed to remove friendship:", error)
      toast.error(getErrorMessage(error))
    },
  }))
}
