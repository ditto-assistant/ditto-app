import type { QueryClient } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import type { ChatSocketEvent } from "@/api/chatSocket"
import {
  type GroupChatMessage,
  GroupChatMessageSchema,
  type GroupChatsListResponse,
} from "@/api/groupChats"

export const GROUP_CHATS_QUERY_KEY = "groupChats"
export const GROUP_CHAT_QUERY_KEY = "groupChat"
export const GROUP_CHAT_MESSAGES_QUERY_KEY = "groupChatMessages"

export interface GroupChatActiveStream {
  streamId: string
  threadId: string
  agentId: string
  agentName: string
  content: string
  updatedAt: number
}

const STREAM_STALE_MS = 2 * 60 * 1000
const MAX_COMPLETED_STREAM_IDS = 128
const streamExpiryTimers = new Map<string, ReturnType<typeof setTimeout>>()
const completedExplicitStreamIds = new Set<string>()

function streamTimerKey(threadId: string, streamId: string): string {
  return `${threadId}\x00${streamId}`
}

function markExplicitStreamCompleted(
  threadId: string,
  explicitStreamId: string
): void {
  if (!threadId || !explicitStreamId) return
  const key = streamTimerKey(threadId, explicitStreamId)
  completedExplicitStreamIds.add(key)
  if (completedExplicitStreamIds.size > MAX_COMPLETED_STREAM_IDS) {
    const oldest = completedExplicitStreamIds.values().next().value
    if (oldest !== undefined) completedExplicitStreamIds.delete(oldest)
  }
}

function isExplicitStreamCompleted(
  threadId: string,
  explicitStreamId: string
): boolean {
  if (!threadId || !explicitStreamId) return false
  return completedExplicitStreamIds.has(
    streamTimerKey(threadId, explicitStreamId)
  )
}

function clearStreamExpiryTimer(threadId: string, streamId: string): void {
  const key = streamTimerKey(threadId, streamId)
  const timer = streamExpiryTimers.get(key)
  if (timer !== undefined) {
    clearTimeout(timer)
    streamExpiryTimers.delete(key)
  }
}

type GroupChatStreams = Record<string, Record<string, GroupChatActiveStream>>

function withoutStream(
  prev: GroupChatStreams,
  threadId: string,
  streamId: string
): GroupChatStreams {
  const threadStreams = prev[threadId]
  if (!threadStreams || !threadStreams[streamId]) return prev
  const remaining = { ...threadStreams }
  delete remaining[streamId]
  const next = { ...prev }
  if (Object.keys(remaining).length === 0) {
    delete next[threadId]
  } else {
    next[threadId] = remaining
  }
  return next
}

function removeGroupChatStream(threadId: string, streamId: string): void {
  clearStreamExpiryTimer(threadId, streamId)
  setGroupChatStreams((prev) => withoutStream(prev, threadId, streamId))
}

function scheduleStreamExpiry(threadId: string, streamId: string): void {
  clearStreamExpiryTimer(threadId, streamId)
  const key = streamTimerKey(threadId, streamId)
  const timer = setTimeout(() => {
    streamExpiryTimers.delete(key)
    removeGroupChatStream(threadId, streamId)
  }, STREAM_STALE_MS)
  streamExpiryTimers.set(key, timer)
}

const [activeGroupChatId, setActiveGroupChatIdSignal] = createSignal<
  string | null
>(null)

const [groupChatStreams, setGroupChatStreams] = createSignal<GroupChatStreams>(
  {}
)

export { activeGroupChatId }

export function selectGroupChat(threadId: string | null): void {
  setActiveGroupChatIdSignal(threadId)
}

export function clearActiveGroupChat(): void {
  setActiveGroupChatIdSignal(null)
}

export function groupChatStreamsFor(threadId: string): GroupChatActiveStream[] {
  const byStream = groupChatStreams()[threadId]
  if (!byStream) return []
  const cutoff = Date.now() - STREAM_STALE_MS
  return Object.values(byStream).filter((s) => s.updatedAt >= cutoff)
}

export function clearGroupChatStreams(threadId?: string): void {
  if (!threadId) {
    for (const timer of streamExpiryTimers.values()) {
      clearTimeout(timer)
    }
    streamExpiryTimers.clear()
    completedExplicitStreamIds.clear()
    setGroupChatStreams({})
    return
  }
  const prefix = `${threadId}\x00`
  for (const [key, timer] of streamExpiryTimers.entries()) {
    if (key.startsWith(prefix)) {
      clearTimeout(timer)
      streamExpiryTimers.delete(key)
    }
  }
  for (const key of completedExplicitStreamIds) {
    if (key.startsWith(prefix)) {
      completedExplicitStreamIds.delete(key)
    }
  }
  setGroupChatStreams((prev) => {
    if (!prev[threadId]) return prev
    const next = { ...prev }
    delete next[threadId]
    return next
  })
}

function appendMessageToCache(
  queryClient: QueryClient,
  msg: GroupChatMessage
): void {
  const matches = queryClient.getQueriesData<{ items: GroupChatMessage[] }>({
    queryKey: [GROUP_CHAT_MESSAGES_QUERY_KEY, msg.threadId],
  })
  for (const [queryKey, existing] of matches) {
    if (!existing || !Array.isArray(existing.items)) continue
    // TLA+ invMessagesSortedOldestFirst / invNoDuplicateMessageIdsOrClientIds:
    // optimisticUserSend -> wsMessageOtherAt2 (or serverHydratesRealUserMsg) ->
    // wsMessageConfirmUserAt1 left messages unsorted or duplicated when
    // replacing only the first match in place.
    const nextItems = [
      ...existing.items.filter(
        (item) =>
          item.id !== msg.id &&
          (!msg.clientMessageId || item.clientMessageId !== msg.clientMessageId)
      ),
      msg,
    ].sort((a, b) => {
      const aTime = Date.parse(a.createdAt)
      const bTime = Date.parse(b.createdAt)
      if (Number.isNaN(aTime)) {
        return Number.isNaN(bTime) ? a.id.localeCompare(b.id) : -1
      }
      if (Number.isNaN(bTime)) return 1
      const diff = aTime - bTime
      return diff !== 0 ? diff : a.id.localeCompare(b.id)
    })
    queryClient.setQueryData(queryKey, {
      ...existing,
      items: nextItems,
    })
  }
}

function updateGroupChatPreviewInCache(
  queryClient: QueryClient,
  msg: GroupChatMessage
): boolean {
  const matches = queryClient.getQueriesData<GroupChatsListResponse>({
    queryKey: [GROUP_CHATS_QUERY_KEY],
  })
  let foundInAnyList = false
  for (const [queryKey, existing] of matches) {
    if (!existing || !Array.isArray(existing.items)) continue
    const idx = existing.items.findIndex((item) => item.id === msg.threadId)
    if (idx < 0) continue
    foundInAnyList = true
    const target = existing.items[idx]
    // TLA+ invPreviewNeverRegressesToOlderMessage: wsMessageOtherAt2 ->
    // wsMessageConfirmUserAt1 overwrote a newer preview with an older message.
    const currentTimestamp = Date.parse(
      target.lastMessage?.createdAt || target.updatedAt || ""
    )
    const incomingTimestamp = Date.parse(msg.createdAt || "")
    if (
      !Number.isNaN(currentTimestamp) &&
      !Number.isNaN(incomingTimestamp) &&
      incomingTimestamp < currentTimestamp
    ) {
      continue
    }
    const updated = {
      ...target,
      updatedAt: msg.createdAt || target.updatedAt,
      lastMessage: msg,
    }
    const nextItems = existing.items.slice()
    nextItems.splice(idx, 1)
    nextItems.unshift(updated)
    queryClient.setQueryData(queryKey, {
      ...existing,
      items: nextItems,
    })
  }
  return foundInAnyList
}

/**
 * The live stream a durable agent message replaces. A `streamID` names it.
 * Without one, the message matches by its agent, and one agent can have
 * several streams open in a chat (two turns that overlap). Only one of them
 * finished, so at most one is cleared: the one whose text is the message, or
 * the only one open. Otherwise none is, because clearing one that is still
 * writing loses its text; the server's `group.stream.done` names the right one.
 */
function streamReplacedBy(
  threadStreams: Record<string, GroupChatActiveStream> | undefined,
  msg: GroupChatMessage,
  streamID: string
): string | undefined {
  if (!threadStreams) return undefined
  if (streamID) return threadStreams[streamID] ? streamID : undefined
  const entries = Object.entries(threadStreams)
  const candidates = entries.filter(
    ([, stream]) =>
      (!!msg.authorAgentId && stream.agentId === msg.authorAgentId) ||
      (!stream.agentId &&
        !!msg.authorName &&
        stream.agentName === msg.authorName) ||
      // A stream that started without agent details, alone in the chat.
      (entries.length === 1 && !stream.agentId && stream.agentName === "Agent")
  )
  const content = msg.content.trim()
  const sameText = candidates.find(
    ([, stream]) => stream.content.trim() === content
  )
  if (sameText) return sameText[0]
  return candidates.length === 1 ? candidates[0][0] : undefined
}

/**
 * Applies realtime WebSocket events for agent group chats (`group.*`).
 * Returns true if the event was handled.
 */
export function applyGroupChatRealtimeEvent(
  event: ChatSocketEvent,
  queryClient: QueryClient
): boolean {
  if (!event.type.startsWith("group.")) return false

  const threadId = event.threadID || event.agentID || ""

  if (event.type === "group.participants.updated") {
    void queryClient.invalidateQueries({ queryKey: [GROUP_CHATS_QUERY_KEY] })
    if (threadId) {
      void queryClient.invalidateQueries({
        queryKey: [GROUP_CHAT_QUERY_KEY, threadId],
      })
    }
    return true
  }

  if (event.type === "group.message") {
    const parsed = GroupChatMessageSchema.safeParse(event.data)
    if (
      parsed.success &&
      (!event.threadID || event.threadID === parsed.data.threadId)
    ) {
      const msg = parsed.data
      appendMessageToCache(queryClient, msg)
      // Remove the live stream this durable message replaces. It is chosen
      // from the updater's state: a replay can deliver a stream and its
      // message in one drain, before the stream's writes are committed.
      if (msg.authorType === "agent") {
        if (event.streamID) {
          markExplicitStreamCompleted(msg.threadId, event.streamID)
        }
        setGroupChatStreams((prev) => {
          const streamId = streamReplacedBy(
            prev[msg.threadId],
            msg,
            event.streamID || ""
          )
          if (!streamId) return prev
          clearStreamExpiryTimer(msg.threadId, streamId)
          return withoutStream(prev, msg.threadId, streamId)
        })
      }
      if (!updateGroupChatPreviewInCache(queryClient, msg)) {
        void queryClient.invalidateQueries({
          queryKey: [GROUP_CHATS_QUERY_KEY],
          refetchType: "active",
        })
      }
    } else if (threadId) {
      void queryClient.invalidateQueries({
        queryKey: [GROUP_CHAT_MESSAGES_QUERY_KEY, threadId],
      })
      void queryClient.invalidateQueries({
        queryKey: [GROUP_CHATS_QUERY_KEY],
        refetchType: "active",
      })
    } else {
      void queryClient.invalidateQueries({
        queryKey: [GROUP_CHAT_MESSAGES_QUERY_KEY],
      })
    }
    return true
  }

  if (event.type === "group.stream.start") {
    const streamId = event.streamID || event.chatAgentID || ""
    if (!threadId || !streamId) return true
    // TLA+ invFinishedStreamNotResurrectedByLateDelta: wsAgentMessageWithStream1
    // (or wsStream1Done) -> wsStream1Start resurrected a completed explicit stream.
    if (event.streamID && isExplicitStreamCompleted(threadId, event.streamID)) {
      return true
    }
    const now = Date.now()
    scheduleStreamExpiry(threadId, streamId)
    setGroupChatStreams((prev) => ({
      ...prev,
      [threadId]: {
        ...(prev[threadId] ?? {}),
        [streamId]: {
          streamId,
          threadId,
          agentId: event.chatAgentID || "",
          agentName: event.agentTitle || "Agent",
          content: "",
          updatedAt: now,
        },
      },
    }))
    return true
  }

  if (event.type === "group.stream.delta") {
    const streamId = event.streamID || event.chatAgentID || ""
    const delta = event.content || ""
    if (!threadId || !streamId || !delta) return true
    // TLA+ invFinishedStreamNotResurrectedByLateDelta: ignore late chunks for
    // an explicit streamID already finished by group.stream.done/group.message.
    if (event.streamID && isExplicitStreamCompleted(threadId, event.streamID)) {
      return true
    }
    const now = Date.now()
    scheduleStreamExpiry(threadId, streamId)
    setGroupChatStreams((prev) => {
      const threadStreams = prev[threadId] ?? {}
      const existing = threadStreams[streamId] ?? {
        streamId,
        threadId,
        agentId: event.chatAgentID || "",
        agentName: event.agentTitle || "Agent",
        content: "",
        updatedAt: now,
      }
      return {
        ...prev,
        [threadId]: {
          ...threadStreams,
          [streamId]: {
            ...existing,
            content: existing.content + delta,
            updatedAt: now,
          },
        },
      }
    })
    return true
  }

  if (event.type === "group.stream.done") {
    const streamId = event.streamID || event.chatAgentID || ""
    if (!threadId || !streamId) return true
    if (event.streamID) {
      markExplicitStreamCompleted(threadId, event.streamID)
    }
    removeGroupChatStream(threadId, streamId)
    void queryClient.invalidateQueries({
      queryKey: [GROUP_CHAT_MESSAGES_QUERY_KEY, threadId],
      refetchType: "active",
    })
    return true
  }

  return true
}
