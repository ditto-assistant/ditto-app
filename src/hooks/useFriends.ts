import { createMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import {
  type CreateMemorySharingInput,
  listFriendRequests,
  listFriends,
  listMemorySharing,
  removeFriend,
  requestMemorySharing,
  sendFriendRequest,
  type SendFriendRequestInput,
  updateFriendship,
  type UpdateFriendshipInput,
} from "@/api/friends"
import { useAuth } from "@/hooks/useAuth"

export const friendKeys = {
  friends: (userId?: string) => ["friends", userId ?? ""] as const,
  requests: (userId?: string) => ["friends", "requests", userId ?? ""] as const,
  memorySharing: (userId?: string) =>
    ["friends", "memory-sharing", userId ?? ""] as const,
}

export function useFriends() {
  const { user } = useAuth()
  return useQuery(() => {
    const userId = user()?.uid
    return {
      queryKey: friendKeys.friends(userId),
      queryFn: () => listFriends(),
      enabled: !!userId,
      staleTime: 30 * 1000,
    }
  })
}

export function useFriendRequests() {
  const { user } = useAuth()
  return useQuery(() => {
    const userId = user()?.uid
    return {
      queryKey: friendKeys.requests(userId),
      queryFn: () => listFriendRequests("all"),
      enabled: !!userId,
      staleTime: 15 * 1000,
    }
  })
}

export function useMemorySharing() {
  const { user } = useAuth()
  return useQuery(() => {
    const userId = user()?.uid
    return {
      queryKey: friendKeys.memorySharing(userId),
      queryFn: () => listMemorySharing(),
      enabled: !!userId,
      staleTime: 30 * 1000,
    }
  })
}

export function useSendFriendRequest() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: SendFriendRequestInput) => sendFriendRequest(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["friends"] })
      toast.success("Friend request sent")
    },
    onError: (error) => {
      console.error("Failed to send friend request:", error)
      toast.error("Could not send friend request")
    },
  }))
}

export function useUpdateFriendship() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: UpdateFriendshipInput) => updateFriendship(input),
    onSuccess: (_result, input) => {
      queryClient.invalidateQueries({ queryKey: ["friends"] })
      toast.success(
        input.status === "accepted" ? "Friend added" : "Request blocked"
      )
    },
    onError: (error) => {
      console.error("Failed to update friendship:", error)
      toast.error("Could not update request")
    },
  }))
}

export function useRemoveFriend() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (friendshipId: string) => removeFriend(friendshipId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["friends"] })
      toast.success("Removed")
    },
    onError: (error) => {
      console.error("Failed to remove friendship:", error)
      toast.error("Could not remove")
    },
  }))
}

export function useRequestMemorySharing() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: CreateMemorySharingInput) =>
      requestMemorySharing(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["friends", "memory-sharing"] })
      toast.success("Memory sharing requested")
    },
    onError: (error) => {
      console.error("Failed to request memory sharing:", error)
      toast.error("Could not request memory sharing")
    },
  }))
}
