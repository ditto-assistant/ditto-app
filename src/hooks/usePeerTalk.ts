import { useMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import {
  PeerTalkAgentResponseSchema,
  PeerTalkMessagesResponseSchema,
  peerTalkPath,
  peerTalkPollInterval,
  peerUsername,
  sendPeerTalkMessage,
} from "@/api/peerTalk"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const PEER_TALK_QUERY_KEY = "peer-talk"

const peerTalkKey = (handle: string, address: string) =>
  [PEER_TALK_QUERY_KEY, peerUsername(handle).toLowerCase(), address] as const

export function usePeerTalkAgent(
  handle: Accessor<string>,
  address: Accessor<string>
) {
  return useDittoQuery({
    queryKey: () => [...peerTalkKey(handle(), address()), "agent"],
    url: () => peerTalkPath(handle(), address()),
    schema: PeerTalkAgentResponseSchema,
    enabled: () => !!peerUsername(handle()),
    staleTime: 60_000,
    // A visitor's open page learns of a change the owner makes.
    refetchInterval: (q) =>
      q.state.data && !q.state.data.agent.own ? 60_000 : false,
    retry: false,
  })
}

/**
 * The conversation with one agent, oldest first. While an answer is awaited
 * it is re-read every 2s, until the answer arrives, the message failed or was
 * held, or three minutes have passed for that message (`peerTalkPollInterval`).
 * `resume()` starts a fresh three minutes and reads it now.
 */
export function usePeerTalkMessages(
  handle: Accessor<string>,
  address: Accessor<string>,
  enabled: Accessor<boolean>
) {
  // When the page started waiting for each last message. Plain state: the
  // interval callback runs inside query-core and must not write signals.
  const waitingSince = new Map<string, number>()
  const query = useDittoQuery({
    queryKey: () => [...peerTalkKey(handle(), address()), "messages"],
    url: () => `${peerTalkPath(handle(), address())}/messages`,
    schema: PeerTalkMessagesResponseSchema,
    enabled,
    staleTime: 0,
    retry: false,
    refetchInterval: (q) => {
      const messages = q.state.data?.messages ?? []
      const last = messages.at(-1)
      if (!last) return false
      const now = Date.now()
      if (!waitingSince.has(last.message_id)) {
        // Only the last message is waited on; forget the ones before it.
        waitingSince.clear()
        waitingSince.set(last.message_id, now)
      }
      return peerTalkPollInterval(
        messages,
        waitingSince.get(last.message_id),
        now
      )
    },
  })
  const resume = () => {
    waitingSince.clear()
    void query.refetch()
  }
  return { query, resume }
}

export function useSendPeerTalkMessage(
  handle: Accessor<string>,
  address: Accessor<string>
) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: {
      body: string
      clientMessageID: string
      maxFeeCredits: number
    }) => {
      const result = await sendPeerTalkMessage(
        handle(),
        address(),
        vars.body,
        vars.clientMessageID,
        vars.maxFeeCredits
      )
      if (result.err) throw result.err
      return result.ok.message
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: [...peerTalkKey(handle(), address()), "messages"],
      }),
  }))
}
