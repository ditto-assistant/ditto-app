import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  type ChatGPTDeviceLogin,
  type ChatGPTSession,
  ChatGPTSessionSchema,
  getChatGPTStatus,
  logoutChatGPT,
  startChatGPTLogin,
} from "@/api/chatgpt"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"

export function useChatGPTSession() {
  return useDittoQuery({
    queryKey: "chatgptSession",
    url: "/api/v5/chatgpt/session",
    schema: ChatGPTSessionSchema,
    staleTime: 30 * 1000,
  })
}

function useInvalidateChatGPT() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return () => {
    const userId = user()?.uid
    queryClient.invalidateQueries({ queryKey: ["chatgptSession"] })
    queryClient.invalidateQueries({ queryKey: ["providerModels", "chatgpt"] })
    if (userId) {
      queryClient.invalidateQueries({ queryKey: ["user", userId] })
    }
  }
}

export function useStartChatGPTLogin() {
  const invalidate = useInvalidateChatGPT()

  return useMutation<ChatGPTDeviceLogin, Error>(() => ({
    mutationFn: async () => {
      const result = await startChatGPTLogin()
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: invalidate,
  }))
}

export function usePollChatGPTStatus() {
  const invalidate = useInvalidateChatGPT()

  return useMutation<ChatGPTSession, Error>(() => ({
    mutationFn: async () => {
      const result = await getChatGPTStatus()
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: invalidate,
  }))
}

export function useLogoutChatGPT() {
  const invalidate = useInvalidateChatGPT()

  return useMutation<ChatGPTSession, Error>(() => ({
    mutationFn: async () => {
      const result = await logoutChatGPT()
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: invalidate,
  }))
}
