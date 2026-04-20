import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import {
  deleteFriendship,
  FriendshipListResponseSchema,
  FriendshipResponse,
  FriendshipResponseSchema,
  sendFriendRequest,
  SendFriendRequest,
  updateFriendship,
} from "@/api/friends"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"

export function useFriendsList() {
  return useDittoQuery({
    queryKey: "friends",
    url: (userId) => `/api/v4/users/${userId}/friends`,
    schema: FriendshipListResponseSchema,
    fallback: [] as FriendshipResponse[],
    staleTime: 60 * 1000,
  })
}

export function useFriendRequests() {
  return useDittoQuery({
    queryKey: "friendRequests",
    url: (userId) => `/api/v4/users/${userId}/friends/requests`,
    schema: FriendshipListResponseSchema,
    fallback: [] as FriendshipResponse[],
    staleTime: 30 * 1000,
  })
}

export function useSendFriendRequest() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (request: SendFriendRequest) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await sendFriendRequest(user()!.uid, request)
      if (result.err || !result.ok) {
        throw new Error(result.err?.message ?? "Failed to send friend request")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["friends"] })
      queryClient.invalidateQueries({ queryKey: ["friendRequests"] })
      toast.success("Friend request sent")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to send friend request")
    },
  }))
}

export function useAcceptFriendRequest() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (friendshipId: number) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await updateFriendship(user()!.uid, friendshipId, {
        status: "accepted",
      })
      if (result.err || !result.ok) {
        throw new Error(
          result.err?.message ?? "Failed to accept friend request"
        )
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["friends"] })
      queryClient.invalidateQueries({ queryKey: ["friendRequests"] })
      toast.success("Friend request accepted")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to accept friend request")
    },
  }))
}

export function useRemoveFriend() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (friendshipId: number) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await deleteFriendship(user()!.uid, friendshipId)
      if (result.err || !result.ok) {
        throw new Error(result.err?.message ?? "Failed to remove friend")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["friends"] })
      queryClient.invalidateQueries({ queryKey: ["friendRequests"] })
      toast.success("Friend removed")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to remove friend")
    },
  }))
}
