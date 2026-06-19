import { createMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { toast } from "sonner-solid"
import { UserSearchResultsSchema } from "@/api/friends"
import {
  dismissKnowledgeGraphShare,
  KnowledgeGraphFriendSharesSchema,
  KnowledgeGraphSharesToMeSchema,
  KnowledgeGraphSharingSettingsSchema,
  KnowledgeGraphSubscribersSchema,
  KnowledgeGraphSubscriptionsSchema,
  revokeKnowledgeGraphFriendShare,
  shareKnowledgeGraphWithFriend,
  subscribeKnowledgeGraph,
  unsubscribeKnowledgeGraph,
  updateKnowledgeGraphSharingSettings,
  type UpdateKnowledgeGraphSharingSettingsInput,
} from "@/api/knowledgeGraphs"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { getErrorMessage, hasErrorStatus } from "@/types/errors"

export const knowledgeGraphSharingSettingsQueryKey = [
  "knowledge-graph-sharing-settings",
] as const
export const knowledgeGraphSubscriptionsQueryKey = [
  "knowledge-graph-subscriptions",
] as const
export const knowledgeGraphSubscribersQueryKey = [
  "knowledge-graph-subscribers",
] as const
export const knowledgeGraphFriendSharesQueryKey = [
  "knowledge-graph-friend-shares",
] as const
export const knowledgeGraphSharesToMeQueryKey = [
  "knowledge-graph-shares-to-me",
] as const

export function useKnowledgeGraphSharesToMe() {
  return useDittoQuery({
    queryKey: knowledgeGraphSharesToMeQueryKey,
    url: (userId) => `/api/v4/users/${userId}/kg/shared-with-me`,
    schema: KnowledgeGraphSharesToMeSchema,
    fallback: [],
    staleTime: 60 * 1000,
  })
}

export function useKnowledgeGraphFriendShares() {
  return useDittoQuery({
    queryKey: knowledgeGraphFriendSharesQueryKey,
    url: (userId) => `/api/v4/users/${userId}/kg/friend-shares`,
    schema: KnowledgeGraphFriendSharesSchema,
    fallback: [],
    staleTime: 60 * 1000,
  })
}

// useSubscribableGraphSearch powers the "Subscribe to a graph" autocomplete: it
// only returns usernames the caller can actually subscribe to (public or
// friend-shared, not already subscribed), so the field never suggests a username
// that would 404 on Subscribe. Same result shape as useUserSearch.
export function useSubscribableGraphSearch(term: Accessor<string>) {
  const normalized = () => term().trim().replace(/^@/, "")
  return useDittoQuery({
    queryKey: () => ["kg-subscribable", normalized()],
    url: (userId) =>
      `/api/v4/users/${userId}/kg/subscribable?q=${encodeURIComponent(normalized())}`,
    schema: UserSearchResultsSchema,
    enabled: () => normalized().length >= 2,
    fallback: [],
    staleTime: 30 * 1000,
  })
}

export function useKnowledgeGraphSharingSettings() {
  return useDittoQuery({
    queryKey: knowledgeGraphSharingSettingsQueryKey,
    url: (userId) => `/api/v4/users/${userId}/kg/sharing-settings`,
    schema: KnowledgeGraphSharingSettingsSchema,
    staleTime: 60 * 1000,
  })
}

export function useKnowledgeGraphSubscriptions() {
  return useDittoQuery({
    queryKey: knowledgeGraphSubscriptionsQueryKey,
    url: (userId) => `/api/v4/users/${userId}/kg/subscriptions`,
    schema: KnowledgeGraphSubscriptionsSchema,
    fallback: [],
    staleTime: 60 * 1000,
  })
}

export function useKnowledgeGraphSubscribers() {
  return useDittoQuery({
    queryKey: knowledgeGraphSubscribersQueryKey,
    url: (userId) => `/api/v4/users/${userId}/kg/subscribers`,
    schema: KnowledgeGraphSubscribersSchema,
    fallback: [],
    staleTime: 60 * 1000,
  })
}

function useInvalidateKnowledgeGraphQueries() {
  const queryClient = useQueryClient()
  return () => {
    queryClient.invalidateQueries({
      queryKey: knowledgeGraphSharingSettingsQueryKey,
    })
    queryClient.invalidateQueries({
      queryKey: knowledgeGraphSubscriptionsQueryKey,
    })
    queryClient.invalidateQueries({
      queryKey: knowledgeGraphSubscribersQueryKey,
    })
    queryClient.invalidateQueries({
      queryKey: knowledgeGraphFriendSharesQueryKey,
    })
    queryClient.invalidateQueries({
      queryKey: knowledgeGraphSharesToMeQueryKey,
    })
  }
}

export function useDismissKnowledgeGraphShare() {
  const invalidate = useInvalidateKnowledgeGraphQueries()

  return createMutation(() => ({
    mutationFn: (username: string) => dismissKnowledgeGraphShare(username),
    onSuccess: () => {
      invalidate()
      toast.success("Dismissed")
    },
    onError: (error) => {
      console.error("Failed to dismiss knowledge graph share:", error)
      toast.error(getErrorMessage(error))
    },
  }))
}

export function useShareKnowledgeGraphWithFriend() {
  const invalidate = useInvalidateKnowledgeGraphQueries()

  return createMutation(() => ({
    mutationFn: (username: string) => shareKnowledgeGraphWithFriend(username),
    onSuccess: (share) => {
      invalidate()
      toast.success(`Shared your graph with @${share.friendUsername}`)
    },
    onError: (error) => {
      console.error("Failed to share knowledge graph with friend:", error)
      if (hasErrorStatus(error, 409)) {
        toast.error("You can only share with an accepted friend")
        return
      }
      toast.error(getErrorMessage(error))
    },
  }))
}

export function useRevokeKnowledgeGraphFriendShare() {
  const invalidate = useInvalidateKnowledgeGraphQueries()

  return createMutation(() => ({
    mutationFn: (username: string) => revokeKnowledgeGraphFriendShare(username),
    onSuccess: () => {
      invalidate()
      toast.success("Sharing revoked")
    },
    onError: (error) => {
      console.error("Failed to revoke knowledge graph friend share:", error)
      toast.error(getErrorMessage(error))
    },
  }))
}

export function useUpdateKnowledgeGraphSharingSettings() {
  const invalidate = useInvalidateKnowledgeGraphQueries()

  return createMutation(() => ({
    mutationFn: (input: UpdateKnowledgeGraphSharingSettingsInput) =>
      updateKnowledgeGraphSharingSettings(input),
    onSuccess: () => {
      invalidate()
      toast.success("Knowledge graph sharing updated")
    },
    onError: (error) => {
      console.error("Failed to update knowledge graph sharing:", error)
      toast.error(getErrorMessage(error))
    },
  }))
}

export function useSubscribeKnowledgeGraph() {
  const invalidate = useInvalidateKnowledgeGraphQueries()

  return createMutation(() => ({
    mutationFn: (username: string) => subscribeKnowledgeGraph(username),
    onSuccess: (subscription) => {
      invalidate()
      toast.success(`Subscribed to @${subscription.graphUsername}`)
    },
    onError: (error) => {
      console.error("Failed to subscribe to knowledge graph:", error)
      if (hasErrorStatus(error, 404)) {
        toast.error("That graph is not public or the username was not found")
        return
      }
      toast.error(getErrorMessage(error))
    },
  }))
}

export function useUnsubscribeKnowledgeGraph() {
  const invalidate = useInvalidateKnowledgeGraphQueries()

  return createMutation(() => ({
    mutationFn: (username: string) => unsubscribeKnowledgeGraph(username),
    onSuccess: () => {
      invalidate()
      toast.success("Unsubscribed from graph")
    },
    onError: (error) => {
      console.error("Failed to unsubscribe from knowledge graph:", error)
      toast.error(getErrorMessage(error))
    },
  }))
}
