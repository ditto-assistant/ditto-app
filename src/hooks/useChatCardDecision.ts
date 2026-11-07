import { useQuery } from "@tanstack/solid-query"
import { getChatCardStatus } from "@/api/recipes"
import { useAuth } from "@/hooks/useAuth"

/** Read current decisions independently of the immutable conversation. */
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
      enabled: !!uid && !!id && enabled(),
      staleTime: 10_000,
      refetchInterval: (query) =>
        query.state.data?.status === "applying" ? 3_000 : false,
      refetchOnWindowFocus: true,
      retry: false,
    }
  })
}
