import { useQuery } from "@tanstack/solid-query"
import { getChatCardStatus } from "@/api/recipes"
import { useAuth } from "@/hooks/useAuth"
import { chatCardStateKey, isCardHydrated } from "@/lib/chatCardState"

/**
 * Read current decisions independently of the immutable conversation.
 *
 * When the conversation history response or a live `chat.card.updated`
 * WebSocket frame has already hydrated this card, no per-card GET is issued
 * and no GET polling is performed.
 */
export function useChatCardDecision(
  toolCallId: () => string | undefined,
  enabled: () => boolean
) {
  const { user } = useAuth()
  return useQuery(() => {
    const uid = user()?.uid
    const id = toolCallId()
    return {
      queryKey: ["chat-card-status", uid, id],
      queryFn: async () => {
        const result = await getChatCardStatus(uid!, id!)
        if (result.err) throw result.err
        return result.ok!
      },
      enabled:
        !!uid &&
        !!id &&
        enabled() &&
        !isCardHydrated(uid, chatCardStateKey(id)),
      staleTime: Number.POSITIVE_INFINITY,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      retry: false,
    }
  })
}
