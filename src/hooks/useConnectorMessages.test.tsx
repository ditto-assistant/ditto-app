/**
 * Cross-thread send race (the reason sessionID rides the mutation variables):
 * onMutate awaits cancelQueries, and the user can switch threads during that
 * await. The send must land on the thread the user was on when they hit send,
 * with the optimistic bubble on that same thread's cache entry — never the
 * newly opened one.
 */

import { renderHook, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { InfiniteData } from "@tanstack/solid-query"
import { createSignal, type JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ConnectorMessagesPage } from "@/api/connectors"
import {
  CONNECTOR_MESSAGE_EVENTS_CAPABILITY,
  publishChatSocketCapabilities,
  publishChatSocketConnected,
} from "@/api/chatSocket"

const mocks = vi.hoisted(() => ({
  sendConnectorMessage: vi.fn(),
  listConnectorMessages: vi.fn(),
  reactToConnectorMessage: vi.fn(),
  listConnectorReactionOptions: vi.fn(() =>
    Promise.resolve({ ok: { reactions: [], customAllowed: false } })
  ),
}))

vi.mock("@/api/connectors", () => ({
  ConnectionListSchema: {},
  listConnectorMessages: mocks.listConnectorMessages,
  sendConnectorMessage: mocks.sendConnectorMessage,
  reactToConnectorMessage: mocks.reactToConnectorMessage,
  listConnectorReactionOptions: mocks.listConnectorReactionOptions,
  syncConnection: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({ isPending: true, data: undefined }),
}))

vi.mock("sonner-solid", () => ({
  toast: { error: vi.fn() },
}))

import {
  CONNECTOR_MESSAGES_RECOVERY_POLL_MS,
  connectorMessagesRecoveryInterval,
  optimisticConnectorReactions,
  useConnectorMessages,
} from "./useConnectorMessages"

const emptyPage: ConnectorMessagesPage = {
  messages: [],
  hasMore: false,
  nextCursor: "",
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("optimisticConnectorReactions", () => {
  it("adds, replaces, removes, and preserves other people's totals", () => {
    const initial = [
      { emoji: "👍", customEmojiId: "", count: 3, byMe: true },
      { emoji: "🔥", customEmojiId: "", count: 2, byMe: false },
    ]
    expect(optimisticConnectorReactions(initial, "🎉")).toEqual([
      { emoji: "👍", customEmojiId: "", count: 2, byMe: false },
      { emoji: "🔥", customEmojiId: "", count: 2, byMe: false },
      { emoji: "🎉", customEmojiId: "", count: 1, byMe: true },
    ])
    expect(optimisticConnectorReactions(initial, "")).toEqual([
      { emoji: "👍", customEmojiId: "", count: 2, byMe: false },
      { emoji: "🔥", customEmojiId: "", count: 2, byMe: false },
    ])
    expect(initial[0]).toEqual({
      emoji: "👍",
      customEmojiId: "",
      count: 3,
      byMe: true,
    })
  })
})

describe("useConnectorMessages send", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    publishChatSocketCapabilities([])
    publishChatSocketConnected(false)
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    mocks.listConnectorMessages.mockResolvedValue({ ok: emptyPage })
    mocks.sendConnectorMessage.mockReset()
  })

  const wrapper = (props: { children: JSX.Element }) => (
    <QueryClientProvider client={queryClient}>
      {props.children}
    </QueryClientProvider>
  )

  it("targets the thread that was active at send time, not after a switch", async () => {
    let resolveSend: (value: unknown) => void = () => {}
    mocks.sendConnectorMessage.mockImplementation(
      () => new Promise((resolve) => (resolveSend = resolve))
    )

    const [sessionID, setSessionID] = createSignal<string | null>("thread-A")
    const { result } = renderHook(() => useConnectorMessages(sessionID), {
      wrapper,
    })

    result.send("hello from A")
    // The race: switch threads while onMutate's awaited cancelQueries is
    // still in flight — BEFORE mutationFn has read anything.
    setSessionID("thread-B")
    await flush()

    expect(mocks.sendConnectorMessage).toHaveBeenCalledTimes(1)
    expect(mocks.sendConnectorMessage).toHaveBeenCalledWith(
      "thread-A",
      "hello from A",
      expect.any(String),
      { files: [], replyToMessageId: "", mentions: [] }
    )

    // The optimistic bubble sits on thread-A's cache entry, not thread-B's.
    const cacheA = queryClient.getQueryData<
      InfiniteData<ConnectorMessagesPage>
    >(["connector-messages", "u1", "thread-A"])
    expect(cacheA?.pages[0]?.messages[0]?.text).toBe("hello from A")
    const cacheB = queryClient.getQueryData<
      InfiniteData<ConnectorMessagesPage>
    >(["connector-messages", "u1", "thread-B"])
    expect(
      cacheB?.pages?.[0]?.messages?.some((m) => m.text === "hello from A")
    ).toBeFalsy()

    resolveSend({ err: new Error("cleanup") })
    await flush()
  })

  it("reports a failed send with the text and the thread it targeted", async () => {
    mocks.sendConnectorMessage.mockResolvedValue({
      err: new Error("HTTP 422: Slack rejected this message"),
    })
    const onSendError = vi.fn()

    const [sessionID, setSessionID] = createSignal<string | null>("thread-A")
    const { result } = renderHook(
      () => useConnectorMessages(sessionID, { onSendError }),
      { wrapper }
    )

    result.send("doomed")
    setSessionID("thread-B")
    await flush()

    expect(onSendError).toHaveBeenCalledWith(
      "doomed",
      "thread-A",
      expect.any(String),
      [],
      expect.objectContaining({
        message: "HTTP 422: Slack rejected this message",
      }),
      expect.objectContaining({
        text: "doomed",
        files: [],
        replyToMessageId: "",
        mentions: [],
      })
    )
  })

  it("keeps a socket-confirmed send when the HTTP response fails", async () => {
    let resolveSend: (value: unknown) => void = () => {}
    mocks.sendConnectorMessage.mockImplementation(
      () => new Promise((resolve) => (resolveSend = resolve))
    )
    const onSendError = vi.fn()
    const key = ["connector-messages", "u1", "thread-A"] as const
    queryClient.setQueryData<InfiniteData<ConnectorMessagesPage>>(key, {
      pages: [emptyPage],
      pageParams: [""],
    })

    const [sessionID] = createSignal<string | null>("thread-A")
    const { result } = renderHook(
      () => useConnectorMessages(sessionID, { onSendError }),
      { wrapper }
    )

    result.send("delivered despite response loss")
    await waitFor(() =>
      expect(mocks.sendConnectorMessage).toHaveBeenCalledTimes(1)
    )
    const actionId = mocks.sendConnectorMessage.mock.calls[0]?.[2] as string
    const canonical = {
      id: "row-confirmed",
      messageId: "provider-confirmed",
      clientActionId: actionId,
      senderId: "u1",
      senderName: "Me",
      text: "delivered despite response loss",
      sentAt: "2026-09-02T12:00:00Z",
      isFromSelf: true,
      attachments: [],
      editedAt: "",
      replyToMessageId: "",
      reactions: [],
    }
    const unrelated = {
      ...canonical,
      id: "row-unrelated",
      messageId: "provider-unrelated",
      clientActionId: "",
      senderId: "peer",
      senderName: "Alice",
      text: "concurrent incoming message",
      isFromSelf: false,
      editedAt: "",
      replyToMessageId: "",
      reactions: [],
    }
    queryClient.setQueryData<InfiniteData<ConnectorMessagesPage>>(key, (old) =>
      old
        ? {
            ...old,
            pages: old.pages.map((page, index) =>
              index === 0 ? { ...page, messages: [canonical, unrelated] } : page
            ),
          }
        : old
    )

    resolveSend({ err: new Error("network response lost") })
    await flush()

    expect(
      queryClient
        .getQueryData<InfiniteData<ConnectorMessagesPage>>(key)
        ?.pages.flatMap((page) => page.messages)
        .map((message) => message.id)
    ).toEqual(["row-confirmed", "row-unrelated"])
    expect(onSendError).not.toHaveBeenCalled()
  })

  it("reuses an explicit action id for an ambiguous-send retry", async () => {
    mocks.sendConnectorMessage.mockResolvedValue({
      err: new Error("network response lost"),
    })
    const [sessionID] = createSignal<string | null>("thread-A")
    const { result } = renderHook(() => useConnectorMessages(sessionID), {
      wrapper,
    })

    result.send("retry me", { retryActionId: "same-logical-send" })
    await flush()

    expect(mocks.sendConnectorMessage).toHaveBeenCalledWith(
      "thread-A",
      "retry me",
      "same-logical-send",
      { files: [], replyToMessageId: "", mentions: [] }
    )
  })
})

describe("useConnectorMessages reactions", () => {
  it("renders optimistically before the provider responds and rolls back a rejection", async () => {
    let rejectReaction: (value: unknown) => void = () => {}
    mocks.reactToConnectorMessage.mockImplementation(
      () => new Promise((resolve) => (rejectReaction = resolve))
    )
    mocks.listConnectorMessages.mockResolvedValue({
      ok: {
        ...emptyPage,
        messages: [
          {
            id: "row-1",
            messageId: "500",
            clientActionId: "",
            senderId: "u2",
            senderName: "Maya",
            text: "Ship it",
            sentAt: new Date().toISOString(),
            editedAt: "",
            replyToMessageId: "",
            reactions: [],
            isFromSelf: false,
            attachments: [],
          },
        ],
      },
    })
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    const wrapper = (props: { children: JSX.Element }) => (
      <QueryClientProvider client={queryClient}>
        {props.children}
      </QueryClientProvider>
    )
    const [sessionID] = createSignal<string | null>("thread-reaction")
    const { result } = renderHook(() => useConnectorMessages(sessionID), {
      wrapper,
    })
    await waitFor(() => expect(result.messages()).toHaveLength(1))

    result.react("500", "👍")
    await waitFor(() =>
      expect(result.messages()[0].reactions).toEqual([
        { emoji: "👍", customEmojiId: "", count: 1, byMe: true },
      ])
    )
    expect(mocks.reactToConnectorMessage).toHaveBeenCalledTimes(1)

    rejectReaction({ err: new Error("HTTP 422: reaction not allowed") })
    await waitFor(() => expect(result.messages()[0].reactions).toEqual([]))
  })
})

describe("useConnectorMessages recovery", () => {
  it("polls unless a connected websocket negotiated connector events", () => {
    expect(connectorMessagesRecoveryInterval(false, false)).toBe(
      CONNECTOR_MESSAGES_RECOVERY_POLL_MS
    )
    expect(connectorMessagesRecoveryInterval(true, false)).toBe(
      CONNECTOR_MESSAGES_RECOVERY_POLL_MS
    )
    expect(connectorMessagesRecoveryInterval(true, true)).toBe(false)
  })

  it("reactively disables recovery only after capability negotiation", async () => {
    publishChatSocketCapabilities([])
    publishChatSocketConnected(false)
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    mocks.listConnectorMessages.mockResolvedValue({ ok: emptyPage })
    const wrapper = (props: { children: JSX.Element }) => (
      <QueryClientProvider client={queryClient}>
        {props.children}
      </QueryClientProvider>
    )
    const [sessionID] = createSignal<string | null>("thread-recovery")
    const hook = renderHook(() => useConnectorMessages(sessionID), { wrapper })
    const refetchInterval = () =>
      (
        queryClient.getQueryCache().find({
          queryKey: ["connector-messages", "u1", "thread-recovery"],
        })?.options as { refetchInterval?: number | false } | undefined
      )?.refetchInterval

    await waitFor(() =>
      expect(refetchInterval()).toBe(CONNECTOR_MESSAGES_RECOVERY_POLL_MS)
    )
    publishChatSocketConnected(true)
    await waitFor(() =>
      expect(refetchInterval()).toBe(CONNECTOR_MESSAGES_RECOVERY_POLL_MS)
    )
    publishChatSocketCapabilities([CONNECTOR_MESSAGE_EVENTS_CAPABILITY])
    await waitFor(() => expect(refetchInterval()).toBe(false))
    publishChatSocketConnected(false)
    await waitFor(() =>
      expect(refetchInterval()).toBe(CONNECTOR_MESSAGES_RECOVERY_POLL_MS)
    )

    hook.cleanup()
  })
})
