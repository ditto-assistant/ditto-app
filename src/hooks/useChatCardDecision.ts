import { useQuery } from "@tanstack/solid-query"
import { type ChatCardStatusRead, getChatCardStatus } from "@/api/recipes"
import { useAuth } from "@/hooks/useAuth"
import { chatCardStateKey, hydratedCardState } from "@/lib/chatCardState"

/**
 * Read current decisions independently of the immutable conversation.
 *
 * History and live frames supply decisions, but never the private runs started
 * from an applied authoring card. Re-read those receipts on mount and return,
 * without polling or requesting them for another person's decision.
 */
export function useChatCardDecision(
  toolCallId: () => string | undefined,
  enabled: () => boolean
) {
  const { user } = useAuth()
  return useQuery<ChatCardStatusRead>(() => {
    const uid = user()?.uid
    const id = toolCallId()
    const hydrated = id
      ? hydratedCardState(uid, chatCardStateKey(id))
      : undefined
    const inFlight = hydrated?.status === "applying"
    const ownAuthoring =
      id?.startsWith("workflow-authoring:") === true &&
      (!hydrated?.decidedByUid || hydrated.decidedByUid === uid)
    const refresh = (query: { state: { data?: ChatCardStatusRead } }) =>
      inFlight || (ownAuthoring && query.state.data?.status === "applied")
        ? ("always" as const)
        : false
    return {
      queryKey: ["chat-card-status", uid, id],
      queryFn: async () => {
        const result = await getChatCardStatus(uid!, id!)
        if (result.err) throw result.err
        return result.ok!
      },
      enabled:
        !!uid && !!id && enabled() && (!hydrated || inFlight || ownAuthoring),
      staleTime: Number.POSITIVE_INFINITY,
      refetchOnMount: refresh,
      refetchOnWindowFocus: refresh,
      refetchOnReconnect: refresh,
      retry: false,
    }
  })
}
