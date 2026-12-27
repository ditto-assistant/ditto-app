import { type Accessor } from "solid-js"
import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  BittensorDiscordConnectionsListSchema,
  bittensorDiscordConnectionsUrl,
  confirmBittensorDiscordConnection,
  disconnectBittensorDiscordConnection,
  startBittensorDiscordChallenge,
  type StartBittensorDiscordChallengeInput,
  testBittensorDiscordWebhook,
  updateBittensorDiscordConnection,
  type UpdateBittensorDiscordInput,
} from "@/api/bittensorDiscord"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const BITTENSOR_DISCORD_QUERY_KEY = "bittensorDiscordConnections"

export function useBittensorDiscordConnections(
  options: {
    enabled?: boolean | Accessor<boolean>
    live?: Accessor<boolean>
  } = {}
) {
  const live = () => options.live?.() ?? false
  return useDittoQuery({
    queryKey: () => [BITTENSOR_DISCORD_QUERY_KEY, live() ? "live" : "db"],
    url: (userId) => bittensorDiscordConnectionsUrl(userId, live()),
    schema: BittensorDiscordConnectionsListSchema,
    enabled: options.enabled,
    staleTime: 30 * 1000,
    retry: false,
  })
}

export function useStartBittensorDiscordChallenge() {
  const auth = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: StartBittensorDiscordChallengeInput) => {
      const uid = auth.user()?.uid
      if (!uid) throw new Error("Not signed in")
      const res = await startBittensorDiscordChallenge(uid, input)
      if (res.err) throw res.err
      return res.ok
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: [BITTENSOR_DISCORD_QUERY_KEY],
      })
    },
  }))
}

export function useConfirmBittensorDiscordConnection() {
  const auth = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (connectionId: string) => {
      const uid = auth.user()?.uid
      if (!uid) throw new Error("Not signed in")
      const res = await confirmBittensorDiscordConnection(uid, connectionId)
      if (res.err) throw res.err
      return res.ok
    },
    onSuccess: (data) => {
      if (data.status === "confirmed") {
        void queryClient.invalidateQueries({
          queryKey: [BITTENSOR_DISCORD_QUERY_KEY],
        })
      }
    },
  }))
}

export function useUpdateBittensorDiscordConnection() {
  const auth = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (args: {
      connectionId: string
      input: UpdateBittensorDiscordInput
    }) => {
      const uid = auth.user()?.uid
      if (!uid) throw new Error("Not signed in")
      const res = await updateBittensorDiscordConnection(
        uid,
        args.connectionId,
        args.input
      )
      if (res.err) throw res.err
      return res.ok
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: [BITTENSOR_DISCORD_QUERY_KEY],
      })
    },
  }))
}

export function useTestBittensorDiscordWebhook() {
  const auth = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (connectionId: string) => {
      const uid = auth.user()?.uid
      if (!uid) throw new Error("Not signed in")
      const res = await testBittensorDiscordWebhook(uid, connectionId)
      if (res.err) throw res.err
      return res.ok
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: [BITTENSOR_DISCORD_QUERY_KEY],
      })
    },
  }))
}

export function useDisconnectBittensorDiscordConnection() {
  const auth = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (args: {
      connectionId: string
      deleteMentionRole?: boolean
    }) => {
      const uid = auth.user()?.uid
      if (!uid) throw new Error("Not signed in")
      const res = await disconnectBittensorDiscordConnection(
        uid,
        args.connectionId,
        args.deleteMentionRole ?? true
      )
      if (res.err) throw res.err
      return res.ok
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: [BITTENSOR_DISCORD_QUERY_KEY],
      })
    },
  }))
}
