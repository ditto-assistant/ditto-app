import { withCachedQueryData } from "@/lib/untrackedQueryData"
import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { FLAG_AGENT_GROUP_CHATS } from "@/api/features"
import {
  addGroupChatParticipant,
  type AddGroupChatParticipantInput,
  createGroupChat,
  type CreateGroupChatInput,
  GroupChatMessagesResponseSchema,
  GroupChatSummarySchema,
  listAllGroupChats,
  postGroupChatMessage,
  type PostGroupChatMessageInput,
  removeGroupChatParticipant,
} from "@/api/groupChats"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import {
  GROUP_CHAT_MESSAGES_QUERY_KEY,
  GROUP_CHAT_QUERY_KEY,
  GROUP_CHATS_QUERY_KEY,
} from "@/lib/groupChatState"
import { useDittoQuery } from "@/lib/useDittoQuery"

export function useGroupChatsEnabled(): Accessor<boolean> {
  return useFeature(FLAG_AGENT_GROUP_CHATS)
}

export function useGroupChats(options: { enabled?: Accessor<boolean> } = {}) {
  const auth = useAuth()
  const featureEnabled = useGroupChatsEnabled()
  const key = () => [GROUP_CHATS_QUERY_KEY, auth.user()?.uid ?? ""] as const
  const query = useQuery(() => {
    const uid = auth.user()?.uid ?? ""
    return {
      queryKey: key(),
      queryFn: () => listAllGroupChats(50, 20),
      enabled:
        featureEnabled() &&
        !!uid &&
        (options.enabled ? options.enabled() : true),
      staleTime: 15 * 1000,
      retry: false,
    }
  })
  // The sidebar stays mounted through thread switches and list refreshes.
  return withCachedQueryData(query, key)
}

export function useGroupChat(threadId: Accessor<string | null | undefined>) {
  const featureEnabled = useGroupChatsEnabled()
  return useDittoQuery({
    queryKey: () => [GROUP_CHAT_QUERY_KEY, threadId() ?? ""],
    url: () => `/api/v5/group-chats/${encodeURIComponent(threadId() ?? "")}`,
    schema: GroupChatSummarySchema,
    enabled: () => featureEnabled() && !!threadId(),
    staleTime: 10 * 1000,
    retry: false,
  })
}

export function useGroupChatMessages(
  threadId: Accessor<string | null | undefined>,
  limit: Accessor<number> = () => 200
) {
  const featureEnabled = useGroupChatsEnabled()
  return useDittoQuery({
    queryKey: () => [GROUP_CHAT_MESSAGES_QUERY_KEY, threadId() ?? "", limit()],
    url: () =>
      `/api/v5/group-chats/${encodeURIComponent(threadId() ?? "")}/messages?limit=${limit()}`,
    schema: GroupChatMessagesResponseSchema,
    enabled: () => featureEnabled() && !!threadId(),
    staleTime: 5 * 1000,
    retry: false,
  })
}

export function useCreateGroupChat() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: (input: CreateGroupChatInput) => createGroupChat(input),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: [GROUP_CHATS_QUERY_KEY] })
      if (res.groupChat.id) {
        void queryClient.invalidateQueries({
          queryKey: [GROUP_CHAT_QUERY_KEY, res.groupChat.id],
        })
        void queryClient.invalidateQueries({
          queryKey: [GROUP_CHAT_MESSAGES_QUERY_KEY, res.groupChat.id],
        })
      }
    },
  }))
}

export function usePostGroupChatMessage(threadId: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: (input: PostGroupChatMessageInput) =>
      postGroupChatMessage(threadId(), input),
    onSuccess: (res) => {
      const id = res.message.threadId || threadId()
      void queryClient.invalidateQueries({
        queryKey: [GROUP_CHAT_MESSAGES_QUERY_KEY, id],
      })
      void queryClient.invalidateQueries({ queryKey: [GROUP_CHATS_QUERY_KEY] })
    },
  }))
}

export function useAddGroupChatParticipant(threadId: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: (input: AddGroupChatParticipantInput) =>
      addGroupChatParticipant(threadId(), input),
    onSuccess: (res) => {
      const id = res.id || threadId()
      void queryClient.invalidateQueries({
        queryKey: [GROUP_CHAT_QUERY_KEY, id],
      })
      void queryClient.invalidateQueries({ queryKey: [GROUP_CHATS_QUERY_KEY] })
    },
  }))
}

export function useRemoveGroupChatParticipant(threadId: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: (args: {
      participantType: "human" | "agent"
      participantId: string
    }) =>
      removeGroupChatParticipant(
        threadId(),
        args.participantType,
        args.participantId
      ),
    onSuccess: (res) => {
      const id = res.id || threadId()
      void queryClient.invalidateQueries({
        queryKey: [GROUP_CHAT_QUERY_KEY, id],
      })
      void queryClient.invalidateQueries({ queryKey: [GROUP_CHATS_QUERY_KEY] })
    },
  }))
}
