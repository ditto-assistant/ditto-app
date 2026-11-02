import { flush } from "solid-js"
import { type InfiniteData, QueryClient } from "@tanstack/solid-query"
import { describe, expect, it, vi } from "vitest"

import {
  type ChatSocketEvent,
  ChatSocketEventSchema,
  connectorProjectionRevision,
  userTopic,
} from "@/api/chatSocket"
import type { ConnectorMessage, ConnectorMessagesPage } from "@/api/connectors"
import { applyConnectorRealtimeEvent } from "./ChatSocketContext"

vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://staging-api.heyditto.ai",
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
}))

const uid = "self-uid"
const sessionID = "external:telegram:chat-1"
const key = ["connector-messages", uid, sessionID] as const

function event(data: Record<string, unknown>): ChatSocketEvent {
  return ChatSocketEventSchema.parse({
    type: "connector.messages.updated",
    topic: userTopic(uid),
    data,
  })
}

function message(reactions: ConnectorMessage["reactions"]): ConnectorMessage {
  return {
    id: "row-1",
    messageId: "37117",
    clientActionId: "",
    senderId: "sender-1",
    senderName: "Jared",
    senderAvatarUrl: "",
    text: "Even I need some demos",
    sentAt: "2026-09-11T13:35:48Z",
    editedAt: "",
    replyToMessageId: "",
    reactions,
    isFromSelf: false,
    attachments: [],
  }
}

function page(current: ConnectorMessage): InfiniteData<ConnectorMessagesPage> {
  return {
    pages: [{ messages: [current], hasMore: false, nextCursor: "" }],
    pageParams: [""],
  }
}

describe("applyConnectorRealtimeEvent", () => {
  it("refreshes the inbox and Apps immediately only for the connection owner", () => {
    const queryClient = new QueryClient()
    const enqueue = vi.fn()
    const revision = connectorProjectionRevision()
    const frame = ChatSocketEventSchema.parse({
      type: "connector.connection.updated",
      topic: userTopic(uid),
      data: { provider: "telegram", connectionID: "connection-1" },
    })

    flush()
    expect(
      applyConnectorRealtimeEvent(frame, uid, queryClient, { enqueue })
    ).toBe(true)

    flush()
    expect(enqueue).toHaveBeenLastCalledWith([
      ["connector-attention", uid],
      ["notifications", "inbox", uid],
    ])

    flush()
    expect(connectorProjectionRevision()).toBe(revision + 1)

    flush()
    expect(
      applyConnectorRealtimeEvent(
        { ...frame, topic: userTopic("other") },
        uid,
        queryClient,
        { enqueue }
      )
    ).toBe(false)

    flush()
    expect(enqueue).toHaveBeenLastCalledWith([])

    flush()
    expect(connectorProjectionRevision()).toBe(revision + 1)
  })

  it("turns Telegram refresh-only reaction events into an immediate targeted refetch", () => {
    const queryClient = new QueryClient()
    const enqueue = vi.fn()

    flush()
    expect(
      applyConnectorRealtimeEvent(
        event({ sessionIDs: [sessionID], requiresRefresh: true }),
        uid,
        queryClient,
        { enqueue }
      )
    ).toBe(true)

    flush()
    expect(enqueue).toHaveBeenCalledWith([
      key,
      ["connector-thread-read-states", uid],
    ])
  })

  it("applies add, replace, remove, and duplicate canonical reaction states", () => {
    const queryClient = new QueryClient()
    const enqueue = vi.fn()
    queryClient.setQueryData(key, page(message([])))
    flush()

    const apply = (reactions: ConnectorMessage["reactions"]) =>
      applyConnectorRealtimeEvent(
        event({
          sessionIDs: [sessionID],
          messages: [{ sessionID, message: message(reactions) }],
        }),
        uid,
        queryClient,
        { enqueue }
      )

    apply([{ emoji: "👍", customEmojiId: "", count: 1, byMe: true }])
    apply([{ emoji: "❤️", customEmojiId: "", count: 2, byMe: false }])
    apply([{ emoji: "❤️", customEmojiId: "", count: 2, byMe: false }])
    apply([])

    flush()
    expect(
      queryClient.getQueryData<InfiniteData<ConnectorMessagesPage>>(key)
        ?.pages[0].messages[0].reactions
    ).toEqual([])

    flush()
    expect(enqueue).toHaveBeenCalledTimes(4)
  })
})
