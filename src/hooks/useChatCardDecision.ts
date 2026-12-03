import { useQuery } from "@tanstack/solid-query"
import { getChatCardStatus } from "@/api/recipes"
import { useAuth } from "@/hooks/useAuth"
import { chatCardStateKey, hydratedCardState } from "@/lib/chatCardState"

/**
 * Read current decisions independently of the immutable conversation.
 *
 * When the conversation history response or a live `chat.card.updated`
 * WebSocket frame has already hydrated this card, no per-card mount GET or
 * interval polling is issued. Reconnect/focus revalidation remains active for
 * in-flight (`applying`) decisions so a dropped completion frame can recover.
 */
export function useChatCardDecision(
  toolCallId: () => string | undefined,
  enabled: () => boolean
) {
  const { user } = useAuth()
  return useQuery(() => {
    const uid = user()?.uid
    const id = toolCallId()
    const hydrated = id
      ? hydratedCardState(uid, chatCardStateKey(id))
      : undefined
    const inFlight = hydrated?.status === "applying"
    return {
      queryKey: ["chat-card-status", uid, id],
      queryFn: async () => {
        const result = await getChatCardStatus(uid!, id!)
        if (result.err) throw result.err
        return result.ok!
      },
      enabled: !!uid && !!id && enabled() && (!hydrated || inFlight),
      staleTime: Number.POSITIVE_INFINITY,
      refetchOnWindowFocus: inFlight ? "always" : false,
      refetchOnReconnect: inFlight ? "always" : false,
      retry: false,
    }
  })
}
