import { useMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { toast } from "@/lib/toast"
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
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors/notifyError"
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

// The other person can share, subscribe or revoke while Settings is closed.
// Refresh these lists on return even when the persisted cache is still fresh.
const refreshSharedAccess = {
  refetchOnMount: "always",
  refetchOnWindowFocus: "always",
} as const

export function useKnowledgeGraphSharesToMe() {
  return useDittoQuery({
    queryKey: knowledgeGraphSharesToMeQueryKey,
    url: (userId) => `/api/v4/users/${userId}/kg/shared-with-me`,
    schema: KnowledgeGraphSharesToMeSchema,
    // A 204 means no invitations. A failed read must reach the inbox.
    fallback: [],
    fallbackOnError: () => false,
    retry: false,
    ...refreshSharedAccess,
    staleTime: 60 * 1000,
  })
}

// kgSuffix builds the optional ?kg=<appID> selector for owner-side hooks. Empty
// (the default) targets the user's main memory.
function kgSuffix(kg?: Accessor<string>): string {
  const v = (kg?.() ?? "").trim()
  return v ? `?kg=${encodeURIComponent(v)}` : ""
}
function kgKey(kg?: Accessor<string>): string {
  return (kg?.() ?? "").trim()
}

// Owner-side sharing hooks take an optional `kg` accessor — the appID of a
// dedicated graph to configure, or "" for the user's main memory. The kg is part
// of the query key so switching graphs refetches that graph's settings.
// Friend shares exist only for main memory. The backend refuses the read for a
// company Space (403), and the sharing panel never shows them for any other
// Space, so only main memory asks.
export function useKnowledgeGraphFriendShares(kg?: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => [...knowledgeGraphFriendSharesQueryKey, kgKey(kg)],
    url: (userId) => `/api/v4/users/${userId}/kg/friend-shares${kgSuffix(kg)}`,
    schema: KnowledgeGraphFriendSharesSchema,
    enabled: () => kgKey(kg) === "",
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

export function useKnowledgeGraphSharingSettings(kg?: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => [...knowledgeGraphSharingSettingsQueryKey, kgKey(kg)],
    url: (userId) =>
      `/api/v4/users/${userId}/kg/sharing-settings${kgSuffix(kg)}`,
    schema: KnowledgeGraphSharingSettingsSchema,
    staleTime: 60 * 1000,
  })
}

export function useKnowledgeGraphSubscriptions() {
  return useDittoQuery({
    queryKey: knowledgeGraphSubscriptionsQueryKey,
    url: (userId) => `/api/v4/users/${userId}/kg/subscriptions`,
    schema: KnowledgeGraphSubscriptionsSchema,
    ...refreshSharedAccess,
    staleTime: 60 * 1000,
  })
}

export function useKnowledgeGraphSubscribers(kg?: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => [...knowledgeGraphSubscribersQueryKey, kgKey(kg)],
    url: (userId) => `/api/v4/users/${userId}/kg/subscribers${kgSuffix(kg)}`,
    schema: KnowledgeGraphSubscribersSchema,
    ...refreshSharedAccess,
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
  const t = useT()

  return useMutation(() => ({
    mutationFn: (share: { graphUsername: string; kgId: string }) =>
      dismissKnowledgeGraphShare(share.graphUsername, share.kgId),
    onSuccess: () => {
      invalidate()
      toast.success(t(msg("Dismissed")))
    },
    onError: (error) => {
      console.error("Failed to dismiss knowledge graph share:", error)
      toast.error(getErrorMessage(error))
    },
  }))
}

export function useShareKnowledgeGraphWithFriend(kg?: Accessor<string>) {
  const invalidate = useInvalidateKnowledgeGraphQueries()
  const t = useT()

  return useMutation(() => ({
    mutationFn: (username: string) =>
      shareKnowledgeGraphWithFriend(username, kg?.()),
    onSuccess: (share) => {
      invalidate()
      toast.success(
        t(msg("Shared your workspace with @{{username}}"), {
          username: share.friendUsername,
        })
      )
    },
    onError: (error) => {
      console.error("Failed to share knowledge graph with friend:", error)
      if (hasErrorStatus(error, 409)) {
        toast.error(t(msg("You can only share with an accepted friend")))
        return
      }
      toast.error(getErrorMessage(error))
    },
  }))
}

export function useRevokeKnowledgeGraphFriendShare(kg?: Accessor<string>) {
  const invalidate = useInvalidateKnowledgeGraphQueries()
  const t = useT()

  return useMutation(() => ({
    mutationFn: (username: string) =>
      revokeKnowledgeGraphFriendShare(username, kg?.()),
    onSuccess: () => {
      invalidate()
      toast.success(t(msg("Sharing revoked")))
    },
    onError: (error) => {
      console.error("Failed to revoke knowledge graph friend share:", error)
      toast.error(getErrorMessage(error))
    },
  }))
}

export function useUpdateKnowledgeGraphSharingSettings(kg?: Accessor<string>) {
  const invalidate = useInvalidateKnowledgeGraphQueries()
  const t = useT()

  return useMutation(() => ({
    mutationFn: (input: UpdateKnowledgeGraphSharingSettingsInput) =>
      updateKnowledgeGraphSharingSettings(input, kg?.()),
    onSuccess: () => {
      invalidate()
      toast.success(t(msg("Workspace sharing updated")))
    },
    onError: (error) => {
      console.error("Failed to update knowledge graph sharing:", error)
      toast.error(getErrorMessage(error))
    },
  }))
}

/**
 * `inlineNotFound`: the caller shows its own message for a handle that has no
 * subscribable Space, so the shared toast is skipped for that case only.
 */
export function useSubscribeKnowledgeGraph(
  options: { inlineNotFound?: boolean } = {}
) {
  const invalidate = useInvalidateKnowledgeGraphQueries()
  const t = useT()

  return useMutation(() => ({
    mutationFn: (target: string | { graphUsername: string; kgId: string }) =>
      typeof target === "string"
        ? subscribeKnowledgeGraph(target)
        : subscribeKnowledgeGraph(target.graphUsername, target.kgId),
    onSuccess: (subscription) => {
      invalidate()
      toast.success(
        t(msg("Subscribed to @{{username}}"), {
          username: subscription.graphUsername,
        })
      )
    },
    onError: (error) => {
      console.error("Failed to subscribe to knowledge graph:", error)
      if (hasErrorStatus(error, 404)) {
        if (!options.inlineNotFound) {
          toast.error(t(msg("This Space is unavailable")))
        }
        return
      }
      notifyError(error, t, { where: "Subscribe to a Space" })
    },
  }))
}

export function useUnsubscribeKnowledgeGraph() {
  const invalidate = useInvalidateKnowledgeGraphQueries()
  const t = useT()

  return useMutation(() => ({
    mutationFn: (username: string) => unsubscribeKnowledgeGraph(username),
    onSuccess: () => {
      invalidate()
      toast.success(t(msg("Unsubscribed from workspace")))
    },
    onError: (error) => {
      console.error("Failed to unsubscribe from knowledge graph:", error)
      toast.error(getErrorMessage(error))
    },
  }))
}
