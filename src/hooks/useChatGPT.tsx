import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  type Accessor,
  createEffect,
  createSignal,
  deep,
  snapshot,
} from "solid-js"
import {
  type ChatGPTDeviceLogin,
  type ChatGPTSession,
  ChatGPTSessionSchema,
  getChatGPTStatus,
  logoutChatGPT,
  startChatGPTLogin,
} from "@/api/chatgpt"
import { useAuth } from "@/hooks/useAuth"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"

export function useChatGPTSession() {
  return useDittoQuery({
    queryKey: "chatgptSession",
    url: "/api/v5/chatgpt/session",
    schema: ChatGPTSessionSchema,
    staleTime: 30 * 1000,
  })
}

/**
 * Whether the caller has an authenticated ChatGPT subscription session.
 * Read in an effect so consumers never suspend on the session query.
 */
export function useChatGPTConnected(): Accessor<boolean> {
  const query = useChatGPTSession()
  const [connected, setConnected] = createSignal(false)
  createEffect(
    () => {
      const data = queryData(query)
      return {
        status: data ? snapshot(deep(data)).status : undefined,
        isError: query.isError,
      }
    },
    ({ status, isError }) => {
      if (isError) setConnected(false)
      else if (status !== undefined) setConnected(status === "authenticated")
    }
  )
  return connected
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
  const queryClient = useQueryClient()

  return useMutation<ChatGPTDeviceLogin, Error>(() => ({
    mutationFn: async () => {
      const result = await startChatGPTLogin()
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["chatgptSession"] })
    },
  }))
}

export function usePollChatGPTStatus() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const invalidate = useInvalidateChatGPT()

  return useMutation<ChatGPTSession, Error>(() => ({
    mutationFn: async () => {
      const result = await getChatGPTStatus()
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: (session) => {
      const userId = user()?.uid
      if (userId) {
        queryClient.setQueryData(["chatgptSession", userId], session)
      }
      if (session.status === "authenticated" || session.status === "expired") {
        invalidate()
      }
    },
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
