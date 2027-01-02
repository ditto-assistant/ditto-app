import { QueryClient } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { beforeEach, describe, expect, it } from "vitest"
import { type ChatSocketEvent, ChatSocketEventSchema } from "@/api/chatSocket"
import type {
  GroupChatMessage,
  GroupChatsListResponse,
  GroupChatSummary,
} from "@/api/groupChats"
import {
  applyGroupChatRealtimeEvent,
  clearGroupChatStreams,
  GROUP_CHAT_MESSAGES_QUERY_KEY,
  GROUP_CHATS_QUERY_KEY,
  groupChatStreamsFor,
} from "./groupChatState"

function makeEvent(input: Record<string, unknown>): ChatSocketEvent {
  return ChatSocketEventSchema.parse(input)
}

function makeMessage(
  overrides: Partial<GroupChatMessage> = {}
): GroupChatMessage {
  return {
    id: "msg-1",
    threadId: "group:gc-1",
    threadUserId: "user-alice",
    authorType: "human",
    authorUid: "user-alice",
    authorAgentId: "",
    authorAgentKgId: "",
    authorName: "Alice",
    authorUsername: "alice",
    content: "Hello",
    replyToMessageId: "",
    turnRootMessageId: "",
    hop: 0,
    mentionedAgentIds: [],
    status: "sent",
    clientMessageId: "",
    createdAt: "2027-01-02T10:00:00.000Z",
    ...overrides,
  }
}

function makeSummary(
  overrides: Partial<GroupChatSummary> = {}
): GroupChatSummary {
  return {
    id: "group:gc-1",
    threadUserId: "user-alice",
    title: "Crew",
    status: "active",
    kgId: "",
    creatorUid: "user-alice",
    canManageParticipants: true,
    turnPolicy: {
      mode: "addressed_or_lead",
      maxAgentHops: 2,
      maxRepliesPerTurn: 4,
      allowAgentToAgent: true,
    },
    participants: [],
    createdAt: "2027-01-02T09:00:00.000Z",
    updatedAt: "2027-01-02T10:00:00.000Z",
    ...overrides,
  }
}

describe("groupChatState TLA+ regressions", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient()
    clearGroupChatStreams()
    flush()
  })

  it("does not regress sidebar preview when an older group.message arrives out of order (TLA+ invPreviewNeverRegressesToOlderMessage)", () => {
    const newerMsg = makeMessage({
      id: "msg-newer",
      content: "Newer message",
      createdAt: "2027-01-02T10:05:00.000Z",
    })
    const olderMsg = makeMessage({
      id: "msg-older",
      content: "Older message",
      createdAt: "2027-01-02T10:01:00.000Z",
    })
    const listKey = [GROUP_CHATS_QUERY_KEY, ""]
    queryClient.setQueryData<GroupChatsListResponse>(listKey, {
      items: [
        makeSummary({
          id: "group:gc-other",
          updatedAt: "2027-01-02T10:06:00.000Z",
        }),
        makeSummary({
          id: "group:gc-1",
          updatedAt: newerMsg.createdAt,
          lastMessage: newerMsg,
        }),
      ],
      nextCursor: "",
    })

    applyGroupChatRealtimeEvent(
      makeEvent({
        type: "group.message",
        threadID: "group:gc-1",
        data: olderMsg,
      }),
      queryClient
    )

    const updated = queryClient.getQueryData<GroupChatsListResponse>(listKey)!
    const target = updated.items.find((item) => item.id === "group:gc-1")!
    expect(target.lastMessage?.id).toBe("msg-newer")
    expect(target.updatedAt).toBe(newerMsg.createdAt)
    expect(updated.items[0]!.id).toBe("group:gc-other")
  })

  it("does not resurrect a finished explicit streamID on late stream start or delta (TLA+ invFinishedStreamNotResurrectedByLateDelta)", () => {
    const agentMsg = makeMessage({
      id: "msg-agent-1",
      authorType: "agent",
      authorUid: "",
      authorAgentId: "agent-a",
      authorName: "Agent A",
      content: "Done reply",
      createdAt: "2027-01-02T10:02:00.000Z",
    })

    applyGroupChatRealtimeEvent(
      makeEvent({
        type: "group.message",
        threadID: "group:gc-1",
        streamID: "stream-1",
        data: agentMsg,
      }),
      queryClient
    )

    applyGroupChatRealtimeEvent(
      makeEvent({
        type: "group.stream.start",
        threadID: "group:gc-1",
        streamID: "stream-1",
        chatAgentID: "agent-a",
        agentTitle: "Agent A",
      }),
      queryClient
    )
    applyGroupChatRealtimeEvent(
      makeEvent({
        type: "group.stream.delta",
        threadID: "group:gc-1",
        streamID: "stream-1",
        chatAgentID: "agent-a",
        agentTitle: "Agent A",
        content: "stale chunk",
      }),
      queryClient
    )

    flush()
    expect(groupChatStreamsFor("group:gc-1")).toEqual([])

    // Fallback streams keyed only by chatAgentID (no explicit streamID) must
    // still be able to start a subsequent turn for the same agent.
    applyGroupChatRealtimeEvent(
      makeEvent({
        type: "group.stream.start",
        threadID: "group:gc-1",
        chatAgentID: "agent-a",
        agentTitle: "Agent A",
      }),
      queryClient
    )
    applyGroupChatRealtimeEvent(
      makeEvent({
        type: "group.stream.done",
        threadID: "group:gc-1",
        chatAgentID: "agent-a",
      }),
      queryClient
    )
    applyGroupChatRealtimeEvent(
      makeEvent({
        type: "group.stream.delta",
        threadID: "group:gc-1",
        chatAgentID: "agent-a",
        agentTitle: "Agent A",
        content: "next turn",
      }),
      queryClient
    )
    flush()
    expect(groupChatStreamsFor("group:gc-1")).toHaveLength(1)
    expect(groupChatStreamsFor("group:gc-1")[0]!.content).toBe("next turn")
  })

  it("re-sorts messages chronologically when optimistic confirmation has an earlier server timestamp (TLA+ invMessagesSortedOldestFirst)", () => {
    const msgKey = [GROUP_CHAT_MESSAGES_QUERY_KEY, "group:gc-1"]
    queryClient.setQueryData<{ items: GroupChatMessage[] }>(msgKey, {
      items: [
        makeMessage({
          id: "srv-2",
          content: "Other reply",
          createdAt: "2027-01-02T10:02:00.000Z",
        }),
        makeMessage({
          id: "opt-1",
          clientMessageId: "client-1",
          content: "My message",
          createdAt: "2027-01-02T10:03:00.000Z",
        }),
      ],
    })

    applyGroupChatRealtimeEvent(
      makeEvent({
        type: "group.message",
        threadID: "group:gc-1",
        data: makeMessage({
          id: "srv-1",
          clientMessageId: "client-1",
          content: "My message",
          createdAt: "2027-01-02T10:01:00.000Z",
        }),
      }),
      queryClient
    )

    const items = queryClient.getQueryData<{ items: GroupChatMessage[] }>(
      msgKey
    )!.items
    expect(items.map((item) => item.id)).toEqual(["srv-1", "srv-2"])
  })

  it("deduplicates both the server-hydrated row and the optimistic placeholder on confirmation (TLA+ invNoDuplicateMessageIdsOrClientIds)", () => {
    const msgKey = [GROUP_CHAT_MESSAGES_QUERY_KEY, "group:gc-1"]
    queryClient.setQueryData<{ items: GroupChatMessage[] }>(msgKey, {
      items: [
        makeMessage({
          id: "srv-1",
          clientMessageId: "",
          content: "My message",
          createdAt: "2027-01-02T10:01:00.000Z",
        }),
        makeMessage({
          id: "opt-1",
          clientMessageId: "client-1",
          content: "My message",
          createdAt: "2027-01-02T10:03:00.000Z",
        }),
      ],
    })

    applyGroupChatRealtimeEvent(
      makeEvent({
        type: "group.message",
        threadID: "group:gc-1",
        data: makeMessage({
          id: "srv-1",
          clientMessageId: "client-1",
          content: "My message",
          createdAt: "2027-01-02T10:01:00.000Z",
        }),
      }),
      queryClient
    )

    const items = queryClient.getQueryData<{ items: GroupChatMessage[] }>(
      msgKey
    )!.items
    expect(items).toHaveLength(1)
    expect(items[0]!.id).toBe("srv-1")
    expect(items[0]!.clientMessageId).toBe("client-1")
  })
})
