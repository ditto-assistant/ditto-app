import { createMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import {
  KnowledgeGraphSharingSettingsSchema,
  KnowledgeGraphSubscribersSchema,
  KnowledgeGraphSubscriptionsSchema,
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
  }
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
