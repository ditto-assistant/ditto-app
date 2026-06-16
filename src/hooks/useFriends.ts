import { createMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { toast } from "sonner-solid"
import {
  FriendshipsSchema,
  removeFriendship,
  sendFriendRequest,
  type SendFriendRequestInput,
  updateFriendship,
  UserSearchResultsSchema,
} from "@/api/friends"
import { getErrorMessage, hasErrorStatus } from "@/types/errors"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const friendsQueryKey = ["friends"] as const
export const friendRequestsQueryKey = ["friend-requests"] as const

/** Accepted friendships for the current user. Data is always an array. */
export function useFriends() {
  return useDittoQuery({
    queryKey: friendsQueryKey,
    url: (userId) => `/api/v4/users/${userId}/friends`,
    schema: FriendshipsSchema,
    fallback: [],
    staleTime: 60 * 1000,
  })
}

export const useFriendsList = useFriends

/** Pending friend requests (incoming + outgoing). Data is always an array. */
export function useFriendRequests() {
  return useDittoQuery({
    queryKey: friendRequestsQueryKey,
    url: (userId) => `/api/v4/users/${userId}/friends/requests?direction=all`,
    schema: FriendshipsSchema,
    fallback: [],
    staleTime: 30 * 1000,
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
    fallback: [],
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

  return createMutation(() => ({
    mutationFn: (input: SendFriendRequestInput) => sendFriendRequest(input),
    onSuccess: () => {
      invalidate()
      toast.success("Friend request sent")
    },
    onError: (error) => {
      console.error("Failed to send friend request:", error)
      if (hasErrorStatus(error, 409)) {
        toast.error("You already have a friendship or pending request")
        return
      }
      toast.error(getErrorMessage(error))
    },
  }))
}

/** Accept an incoming friend request (recipient only). */
export function useAcceptFriendRequest() {
  const invalidate = useInvalidateFriendQueries()

  return createMutation(() => ({
    mutationFn: (friendshipId: number) =>
      updateFriendship(friendshipId, "accepted"),
    onSuccess: () => {
      invalidate()
      toast.success("Friend request accepted")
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

  return createMutation(() => ({
    mutationFn: (input: { friendshipId: number; successMessage?: string }) =>
      removeFriendship(input.friendshipId),
    onSuccess: (_, input) => {
      invalidate()
      toast.success(input.successMessage ?? "Friend removed")
    },
    onError: (error) => {
      console.error("Failed to remove friendship:", error)
      toast.error(getErrorMessage(error))
    },
  }))
}
