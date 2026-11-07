import { useMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import {
  awaitingPeerAnswer,
  PeerTalkAgentResponseSchema,
  PeerTalkMessagesResponseSchema,
  peerTalkPath,
  sendPeerTalkMessage,
} from "@/api/peerTalk"
import { useDittoQuery } from "@/lib/useDittoQuery"

/** How often the conversation is re-read while the agent is answering. */
export const PEER_TALK_POLL_MS = 2500

const peerTalkKey = (handle: string, address: string) =>
  ["peer-talk", handle.replace(/^@/, "").toLowerCase(), address] as const

export function usePeerTalkAgent(
  handle: Accessor<string>,
  address: Accessor<string>
) {
  return useDittoQuery({
    queryKey: () => [...peerTalkKey(handle(), address()), "agent"],
    url: () => peerTalkPath(handle(), address()),
    schema: PeerTalkAgentResponseSchema,
    staleTime: 60_000,
    retry: false,
  })
}

export function usePeerTalkMessages(
  handle: Accessor<string>,
  address: Accessor<string>,
  enabled: Accessor<boolean>
) {
  return useDittoQuery({
    queryKey: () => [...peerTalkKey(handle(), address()), "messages"],
    url: () => `${peerTalkPath(handle(), address())}/messages`,
    schema: PeerTalkMessagesResponseSchema,
    enabled,
    staleTime: 0,
    retry: false,
    // The agent's answer arrives when its turn ends; read again until it has.
    refetchInterval: (query) =>
      awaitingPeerAnswer(query.state.data?.messages ?? [])
        ? PEER_TALK_POLL_MS
        : false,
  })
}

export function useSendPeerTalkMessage(
  handle: Accessor<string>,
  address: Accessor<string>
) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: { body: string; clientMessageID: string }) => {
      const result = await sendPeerTalkMessage(
        handle(),
        address(),
        vars.body,
        vars.clientMessageID
      )
      if (result.err) throw result.err
      return result.ok.message
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: peerTalkKey(handle(), address()),
      }),
  }))
}
