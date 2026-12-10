/**
 * Cross-thread send race (the reason sessionID rides the mutation variables):
 * onMutate awaits cancelQueries, and the user can switch threads during that
 * await. The send must land on the thread the user was on when they hit send,
 * with the optimistic bubble on that same thread's cache entry — never the
 * newly opened one.
 */

import { renderHook, waitFor } from "@solidjs/testing-library"
import {
  focusManager,
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/solid-query"
import type { InfiniteData } from "@tanstack/solid-query"
import { createRenderEffect, createSignal, flush, snapshot } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ConnectorMessage, ConnectorMessagesPage } from "@/api/connectors"
import {
  type ConnectorSurfaceDecision,
  mergeConnectorMessagePages,
} from "@/lib/connectorChat"
import { toast } from "@/lib/toast"
import { parseDittoErrorResponse } from "@/lib/fetchDittoAPI"
import { DittoHTTPError } from "@/types/errors"
import {
  CONNECTOR_MESSAGE_EVENTS_CAPABILITY,
  publishChatSocketCapabilities,
  publishChatSocketConnected,
} from "@/api/chatSocket"

const mocks = vi.hoisted(() => ({
  currentUID: "u1",
  groupMeSyncEnabled: true,
  sendConnectorMessage: vi.fn(),
  listConnectorMessages: vi.fn(),
  reactToConnectorMessage: vi.fn(),
  editConnectorMessage: vi.fn(),
  listConnectorReactionOptions: vi.fn<() => Promise<unknown>>(() =>
    Promise.resolve({ ok: { reactions: [], customAllowed: false } })
  ),
  listConnectorParticipants: vi.fn<() => Promise<unknown>>(() =>
    Promise.resolve({ ok: [] })
  ),
  syncConnection: vi.fn(),
  loadGroupMePage: vi.fn(),
  connectionsPending: true,
  connections: undefined as unknown[] | undefined,
}))

vi.mock("@/api/connectors", () => ({
  ConnectionListSchema: {},
  listConnectorMessages: mocks.listConnectorMessages,
  sendConnectorMessage: mocks.sendConnectorMessage,
  reactToConnectorMessage: mocks.reactToConnectorMessage,
  editConnectorMessage: mocks.editConnectorMessage,
  listConnectorReactionOptions: mocks.listConnectorReactionOptions,
  listConnectorParticipants: mocks.listConnectorParticipants,
  syncConnection: mocks.syncConnection,
  loadGroupMePage: mocks.loadGroupMePage,
}))

const auth = vi.hoisted(() => ({ principal: { uid: "u1" } }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => {
      if (auth.principal.uid !== mocks.currentUID)
        auth.principal = { uid: mocks.currentUID }
      return auth.principal
    },
  }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => mocks.groupMeSyncEnabled,
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    get isPending() {
      return mocks.connectionsPending
    },
    get data() {
      return mocks.connections
    },
  }),
}))

vi.mock("@/lib/toast", () => ({
  toast: { error: vi.fn() },
}))

import {
  CONNECTOR_MESSAGES_RECOVERY_POLL_MS,
  connectorMessagesRecoveryInterval,
  optimisticConnectorReactions,
  useConnectorMessages,
  useConnectorParticipants,
  useConnectorAutoSync,
  useConnectorSurfaceDecision,
} from "./useConnectorMessages"
import {
  beginConnectorReactionIntent,
  resetConnectorReactionReconciliationForTests,
} from "@/lib/connectorReactionReconciliation"
import type { JSX } from "@solidjs/web"

const emptyPage: ConnectorMessagesPage = {
  messages: [],
  hasMore: false,
  nextCursor: "",
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("useConnectorAutoSync", () => {
  it("waits for a visible GroupMe view and refreshes once without a polling loop", async () => {
    let visible = false
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockImplementation(() => (visible ? "visible" : "hidden"))
    const queryClient = new QueryClient()
    mocks.connectionsPending = false
    mocks.groupMeSyncEnabled = true
    mocks.connections = [
      {
        id: "groupme-activity",
        provider: "groupme",
        status: "active",
        lastSyncedAt: null,
      },
    ]
    mocks.syncConnection.mockReset().mockResolvedValue({ ok: {} })
    mocks.loadGroupMePage.mockReset().mockResolvedValue({
      ok: { hydrated: true, hasMore: false, nextBeforeId: "", messages: [] },
    })
    const wrapper = (props: { children: JSX.Element }) => (
      <QueryClientProvider client={queryClient}>
        {props.children}
      </QueryClientProvider>
    )
    const hook = renderHook(
      () =>
        useConnectorAutoSync(
          () =>
            ({
              id: "groupme-activity-visible",
              metadata: { provider: "GroupMe" },
            }) as never
        ),
      { wrapper }
    )
    await tick()
    expect(mocks.syncConnection).not.toHaveBeenCalled()
    visible = true
    document.dispatchEvent(new Event("visibilitychange"))
    await waitFor(() =>
      expect(mocks.loadGroupMePage).toHaveBeenCalledExactlyOnceWith(
        "groupme-activity-visible"
      )
    )
    document.dispatchEvent(new Event("visibilitychange"))
    await tick()
    expect(mocks.loadGroupMePage).toHaveBeenCalledOnce()
    expect(mocks.syncConnection).not.toHaveBeenCalled()
    hook.cleanup()
    visibility.mockRestore()
    queryClient.clear()
  })

  it("keeps foreground GroupMe refresh disabled when the cache flag is off", async () => {
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("visible")
    const queryClient = new QueryClient()
    mocks.connectionsPending = false
    mocks.groupMeSyncEnabled = false
    mocks.connections = [
      {
        id: "groupme-disabled",
        provider: "groupme",
        status: "active",
        lastSyncedAt: null,
      },
    ]
    mocks.syncConnection.mockReset()
    mocks.loadGroupMePage.mockReset()
    const wrapper = (props: { children: JSX.Element }) => (
      <QueryClientProvider client={queryClient}>
        {props.children}
      </QueryClientProvider>
    )
    const hook = renderHook(
      () =>
        useConnectorAutoSync(
          () =>
            ({
              id: "groupme-activity-disabled",
              metadata: { provider: "GroupMe" },
            }) as never
        ),
      { wrapper }
    )
    await tick()
    expect(mocks.syncConnection).not.toHaveBeenCalled()
    expect(mocks.loadGroupMePage).not.toHaveBeenCalled()
    hook.cleanup()
    visibility.mockRestore()
    queryClient.clear()
  })

  it("refreshes both native messages and the regular ChatFeed conversation", async () => {
    const queryClient = new QueryClient()
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    mocks.connectionsPending = false
    mocks.connections = [
      {
        id: "connection-auto-sync",
        provider: "slack",
        status: "active",
        lastSyncedAt: null,
      },
    ]
    mocks.syncConnection.mockResolvedValue({ ok: {} })
    const wrapper = (props: { children: JSX.Element }) => (
      <QueryClientProvider client={queryClient}>
        {props.children}
      </QueryClientProvider>
    )
    const [session] = createSignal({
      id: "connector-auto-sync-test",
      metadata: { provider: "slack" },
    })

    renderHook(() => useConnectorAutoSync(session as never), { wrapper })

    await waitFor(() =>
      expect(mocks.syncConnection).toHaveBeenCalledWith("connection-auto-sync")
    )
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ["conversations"] })
    )
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["connector-messages", "u1", "connector-auto-sync-test"],
    })
    queryClient.clear()
  })
})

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
    mocks.currentUID = "u1"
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

  it("does not silently queue a send behind a stale offline hint", async () => {
    mocks.sendConnectorMessage.mockResolvedValue({
      err: new TypeError("Failed to fetch"),
    })
    const onSendError = vi.fn()
    const { result, cleanup } = renderHook(
      () => useConnectorMessages(() => "thread-A", { onSendError }),
      { wrapper }
    )
    onlineManager.setOnline(false)
    try {
      result.send("offline message")
      await waitFor(() => expect(onSendError).toHaveBeenCalledTimes(1))
      expect(result.isSending()).toBe(false)
    } finally {
      onlineManager.setOnline(true)
      await flush()
      cleanup()
      queryClient.clear()
    }
  })

  it("lets inline recovery handle the failure without a duplicate toast", async () => {
    mocks.sendConnectorMessage.mockResolvedValue({
      err: new Error("synthetic failure"),
    })
    vi.mocked(toast.error).mockClear()
    const onSendError = vi.fn(() => false as const)
    const { result, cleanup } = renderHook(
      () => useConnectorMessages(() => "thread-A", { onSendError }),
      { wrapper }
    )
    result.send("Retained draft")
    await waitFor(() => expect(onSendError).toHaveBeenCalledOnce())
    expect(toast.error).not.toHaveBeenCalled()
    cleanup()
    queryClient.clear()
  })

  // DITTO-1228: a send refused because the connection is reconnecting says
  // so, with its reference, instead of the error's own text.
  it("explains a busy connection on send and shows the reference", async () => {
    mocks.sendConnectorMessage.mockResolvedValue({
      err: parseDittoErrorResponse(
        { status: 409, headers: new Headers() } as unknown as Response,
        JSON.stringify({
          message: "chatconnect: this connection is reconnecting",
          code: "connection_busy",
          action: "wait",
          status: 409,
          ref: "dbcfo9nrfp5k9lmrcjhg",
        })
      ),
    })
    vi.mocked(toast.error).mockClear()
    const { result, cleanup } = renderHook(
      () => useConnectorMessages(() => "thread-A"),
      { wrapper }
    )
    result.send("hello")
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    const [title, options] = vi.mocked(toast.error).mock.lastCall ?? []
    expect(title).toBe("Couldn't send message")
    const description = String(
      (options as { description?: unknown } | undefined)?.description
    )
    expect(description).toContain("Wait for it to finish")
    expect(description).toContain("Reference: dbcfo9nrfp5k9lmrcjhg")
    expect(description).not.toContain("chatconnect")
    cleanup()
    queryClient.clear()
  })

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
    flush()
    await tick()

    expect(mocks.sendConnectorMessage).toHaveBeenCalledTimes(1)
    expect(mocks.sendConnectorMessage).toHaveBeenCalledWith(
      "thread-A",
      "hello from A",
      expect.any(String),
      { files: [], replyToMessageId: "", mentions: [] },
      auth.principal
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
    await tick()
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
    flush()
    await tick()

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
    expect(toast.error).toHaveBeenLastCalledWith(
      "Couldn't send message",
      expect.objectContaining({ description: expect.any(String) })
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
    flush()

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
      senderAvatarUrl: "",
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
      senderAvatarUrl: "",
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
    flush()

    resolveSend({ err: new Error("network response lost") })
    await tick()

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
    await tick()

    expect(mocks.sendConnectorMessage).toHaveBeenCalledWith(
      "thread-A",
      "retry me",
      "same-logical-send",
      { files: [], replyToMessageId: "", mentions: [] },
      auth.principal
    )
  })
})

describe("useConnectorMessages canonical edits", () => {
  const original = {
    id: "owned-row",
    messageId: "owned-message",
    clientActionId: "",
    senderId: "u1",
    senderName: "Synthetic owner",
    senderAvatarUrl: "",
    text: "Original text",
    sentAt: "2026-10-23T12:00:00Z",
    editedAt: "",
    replyToMessageId: "",
    reactions: [],
    isFromSelf: true,
    attachments: [],
  }
  beforeEach(() => {
    mocks.currentUID = "u1"
    auth.principal = { uid: "u1" }
    mocks.editConnectorMessage.mockReset()
    vi.mocked(toast.error).mockClear()
    mocks.listConnectorMessages.mockImplementation((id) =>
      Promise.resolve({
        ok:
          id === "thread-A"
            ? { ...emptyPage, messages: [original] }
            : emptyPage,
      })
    )
  })
  const setup = (existingClient?: QueryClient) => {
    const queryClient =
      existingClient ??
      new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      })
    const [sessionID, setSessionID] = createSignal<string | null>("thread-A")
    const wrapper = (props: { children: JSX.Element }) => (
      <QueryClientProvider client={queryClient}>
        {props.children}
      </QueryClientProvider>
    )
    const hook = renderHook(() => useConnectorMessages(sessionID), { wrapper })
    return { ...hook, queryClient, setSessionID }
  }
  it("forwards an edit action ID unchanged across retries and keeps distinct actions separate", async () => {
    const first = "7f15bfed-e6b5-4b27-a311-c34ea1c2e518"
    const next = "186238b4-2ba1-41a8-a644-e4013fdc2792"
    mocks.editConnectorMessage
      .mockResolvedValueOnce({ err: new Error("uncertain edit") })
      .mockResolvedValue({ ok: { ...original, text: "Rewritten text" } })
    const view = setup()
    await waitFor(() => expect(view.result.messages()).toHaveLength(1))
    await expect(
      view.result.edit(original.messageId, "Rewritten text", first)
    ).rejects.toThrow("uncertain edit")
    await view.result.edit(original.messageId, "Rewritten text", first)
    await view.result.edit(original.messageId, "Rewritten text", next)
    expect(
      mocks.editConnectorMessage.mock.calls.map((args) => args[4])
    ).toEqual([first, first, next])
    expect(
      mocks.editConnectorMessage.mock.calls.every(
        (args) => args[3] === auth.principal
      )
    ).toBe(true)
  })
  it("returns the canonical edited message and updates its captured cache after navigating", async () => {
    let finish!: (value: unknown) => void
    mocks.editConnectorMessage.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const view = setup()
    await waitFor(() => expect(view.result.messages()).toHaveLength(1))
    const pending = view.result.edit(original.messageId, "Rewritten text")
    view.setSessionID("thread-B")
    await waitFor(() =>
      expect(mocks.editConnectorMessage).toHaveBeenCalledOnce()
    )
    expect(mocks.editConnectorMessage).toHaveBeenCalledWith(
      "thread-A",
      original.messageId,
      "Rewritten text",
      auth.principal,
      undefined
    )
    const canonical = {
      ...original,
      text: "Rewritten text",
      editedAt: "2026-10-23T12:01:00Z",
    }
    finish({ ok: canonical })
    expect(await pending).toEqual(canonical)
    expect(
      view.queryClient.getQueryData<InfiniteData<ConnectorMessagesPage>>([
        "connector-messages",
        "u1",
        "thread-A",
      ])?.pages[0].messages[0].text
    ).toBe("Rewritten text")
    expect(view.result.messages()).toEqual([])
    view.cleanup()
  })
  it.each(["same-object", "same-uid", "other-user", "other-session"])(
    "reports a failed edit only to its current owner and session after %s",
    async (change) => {
      let finish!: (value: unknown) => void
      mocks.editConnectorMessage.mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve
          })
      )
      const view = setup()
      await waitFor(() => expect(view.result.messages()).toHaveLength(1))
      const pending = view.result.edit(original.messageId, "Retryable edit")
      const rejection = expect(pending).rejects.toThrow(
        "Synthetic edit failure"
      )
      await waitFor(() =>
        expect(mocks.editConnectorMessage).toHaveBeenCalledOnce()
      )
      if (change === "same-uid") auth.principal = { uid: "u1" }
      if (change === "other-user") mocks.currentUID = "u2"
      if (change === "other-session") view.setSessionID("thread-B")
      finish({ err: new Error("Synthetic edit failure") })
      await rejection
      expect(
        view.queryClient.getQueryData<InfiniteData<ConnectorMessagesPage>>([
          "connector-messages",
          "u1",
          "thread-A",
        ])?.pages[0].messages[0].text
      ).toBe("Original text")
      expect(toast.error).toHaveBeenCalledTimes(
        change === "same-object" || change === "same-uid" ? 1 : 0
      )
      view.cleanup()
    }
  )

  it.each(["same-view", "remount", "query-recreate", "switch-away"])(
    "keeps the newer accepted edit when the older receipt arrives last (%s)",
    async (topology) => {
      let older!: (value: unknown) => void, newer!: (value: unknown) => void
      mocks.editConnectorMessage
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              older = resolve
            })
        )
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              newer = resolve
            })
        )
      let view = setup()
      await waitFor(() => expect(view.result.messages()).toHaveLength(1))
      const oldPromise = view.result.edit(original.messageId, "Earlier edit")
      await waitFor(() =>
        expect(mocks.editConnectorMessage).toHaveBeenCalledTimes(1)
      )
      const client = view.queryClient
      if (topology === "remount" || topology === "query-recreate") {
        view.cleanup()
        if (topology === "query-recreate")
          client.removeQueries({
            queryKey: ["connector-messages", "u1", "thread-A"],
            exact: true,
          })
        view = setup(client)
        await waitFor(() => expect(view.result.messages()).toHaveLength(1))
      }
      const newPromise = view.result.edit(
        original.messageId,
        "Latest accepted edit"
      )
      await waitFor(() =>
        expect(mocks.editConnectorMessage).toHaveBeenCalledTimes(2)
      )
      if (topology === "switch-away") view.setSessionID("thread-B")
      const editedAt = "2026-10-23T12:01:00Z" // Native receipt precision may be one second.
      newer({ ok: { ...original, text: "Latest accepted edit", editedAt } })
      await newPromise
      // This case delays an older receipt after both provider writes. The
      // provider's current read still contains the later applied edit.
      mocks.listConnectorMessages.mockImplementation((id) =>
        Promise.resolve({
          ok:
            id === "thread-A"
              ? {
                  ...emptyPage,
                  messages: [
                    { ...original, text: "Latest accepted edit", editedAt },
                  ],
                }
              : emptyPage,
        })
      )
      older({ ok: { ...original, text: "Earlier edit", editedAt } })
      await oldPromise
      expect(
        client.getQueryData<InfiniteData<ConnectorMessagesPage>>([
          "connector-messages",
          "u1",
          "thread-A",
        ])?.pages[0].messages[0].text
      ).toBe("Latest accepted edit")
      if (topology === "switch-away")
        await waitFor(() => expect(view.result.messages()).toEqual([]))
      view.cleanup()
    }
  )
  it("applies an older confirmed edit when a newer attempt fails, then admits another edit", async () => {
    let older!: (value: unknown) => void
    mocks.editConnectorMessage
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            older = resolve
          })
      )
      .mockResolvedValueOnce({ err: new Error("Newer attempt failed") })
    const view = setup()
    await waitFor(() => expect(view.result.messages()).toHaveLength(1))
    const oldPromise = view.result.edit(
      original.messageId,
      "Earlier confirmed edit"
    )
    await waitFor(() =>
      expect(mocks.editConnectorMessage).toHaveBeenCalledTimes(1)
    )
    await expect(
      view.result.edit(original.messageId, "Failed newer edit")
    ).rejects.toThrow("Newer attempt failed")
    mocks.listConnectorMessages.mockResolvedValue({
      ok: {
        ...emptyPage,
        messages: [{ ...original, text: "Earlier confirmed edit" }],
      },
    })
    older({ ok: { ...original, text: "Earlier confirmed edit" } })
    await oldPromise
    expect(view.result.messages()[0].text).toBe("Earlier confirmed edit")
    mocks.editConnectorMessage.mockResolvedValueOnce({
      ok: { ...original, text: "Next edit" },
    })
    await view.result.edit(original.messageId, "Next edit")
    await waitFor(() =>
      expect(view.result.messages()[0].text).toBe("Next edit")
    )
    view.cleanup()
  })
  it("does not suppress a receipt for another message in the same query", async () => {
    const peer = { ...original, id: "other-row", messageId: "other-message" }
    mocks.listConnectorMessages.mockResolvedValue({
      ok: { ...emptyPage, messages: [original, peer] },
    })
    let older!: (value: unknown) => void
    mocks.editConnectorMessage
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            older = resolve
          })
      )
      .mockResolvedValueOnce({
        ok: { ...peer, text: "Other message accepted" },
      })
    const view = setup()
    await waitFor(() => expect(view.result.messages()).toHaveLength(2))
    const oldPromise = view.result.edit(
      original.messageId,
      "First message accepted"
    )
    await waitFor(() =>
      expect(mocks.editConnectorMessage).toHaveBeenCalledTimes(1)
    )
    await view.result.edit(peer.messageId, "Other message accepted")
    older({ ok: { ...original, text: "First message accepted" } })
    await oldPromise
    await waitFor(() =>
      expect(
        Object.fromEntries(
          view.result
            .messages()
            .map((message) => [message.messageId, message.text])
        )
      ).toEqual({
        [original.messageId]: "First message accepted",
        [peer.messageId]: "Other message accepted",
      })
    )
    view.cleanup()
  })
})

describe("useConnectorMessages reactions", () => {
  beforeEach(() => {
    mocks.currentUID = "u1"
    resetConnectorReactionReconciliationForTests()
  })

  it("reconciles a deferred fetch with the identity captured by its query", async () => {
    let resolveMessages: (value: unknown) => void = () => {}
    mocks.listConnectorMessages.mockImplementationOnce(
      () => new Promise((resolve) => (resolveMessages = resolve))
    )
    const staleMessage = {
      id: "row-account-switch",
      messageId: "501",
      clientActionId: "",
      senderId: "u2",
      senderName: "Maya",
      senderAvatarUrl: "",
      text: "Account switch fixture",
      sentAt: "2026-09-12T10:00:00Z",
      editedAt: "",
      replyToMessageId: "",
      reactions: [],
      isFromSelf: false,
      attachments: [],
    }
    beginConnectorReactionIntent(
      {
        uid: "u1",
        sessionID: "thread-account-switch",
        messageID: staleMessage.messageId,
      },
      staleMessage,
      "👍",
      "request-account-switch",
      Date.now()
    )
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const wrapper = (props: { children: JSX.Element }) => (
      <QueryClientProvider client={queryClient}>
        {props.children}
      </QueryClientProvider>
    )
    const [sessionID] = createSignal<string | null>("thread-account-switch")
    const { result } = renderHook(() => useConnectorMessages(sessionID), {
      wrapper,
    })

    await waitFor(() => expect(mocks.listConnectorMessages).toHaveBeenCalled())
    mocks.currentUID = "u2"
    resolveMessages({ ok: { ...emptyPage, messages: [staleMessage] } })

    await waitFor(() => expect(result.messages()).toHaveLength(1))
    expect(result.messages()[0].reactions).toEqual([
      { emoji: "👍", customEmojiId: "", count: 1, byMe: true },
    ])
  })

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
            senderAvatarUrl: "",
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

/**
 * Flattening the loaded pages is O(every message in the thread) and several
 * tracking scopes read it — the surface's item builder, ChatFeed's branch
 * decision, and their own memos. As a plain derived accessor it re-ran on
 * every read: one inbound message on a scrolled-back thread re-flattened the
 * whole transcript ~124 times, and every reader got a fresh array identity so
 * nothing downstream could short-circuit.
 */
describe("connector message list is derived once per change", () => {
  let queryClient: QueryClient

  const page = (ids: string[]): ConnectorMessagesPage => ({
    messages: ids.map((id) => ({
      id,
      messageId: id,
      clientActionId: "",
      senderId: "U-maya",
      senderName: "Maya Chen",
      senderAvatarUrl: "",
      text: `message ${id}`,
      sentAt: "2026-09-11T10:00:00.000Z",
      editedAt: "",
      replyToMessageId: "",
      reactions: [],
      isFromSelf: false,
      attachments: [],
    })),
    hasMore: false,
    nextCursor: "",
  })

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
  })

  const wrapper = (props: { children: JSX.Element }) => (
    <QueryClientProvider client={queryClient}>
      {props.children}
    </QueryClientProvider>
  )

  it("returns the same array identity until the data actually changes", async () => {
    mocks.listConnectorMessages.mockResolvedValue({ ok: page(["m1", "m2"]) })
    const { result } = renderHook(
      () => useConnectorMessages(() => "thread-A"),
      { wrapper }
    )

    await waitFor(() => expect(result.messages()).toHaveLength(2))

    // Repeated reads must not re-derive: same identity, no recomputation.
    const first = result.messages()
    expect(result.messages()).toBe(first)
    expect(result.messages()).toBe(first)

    // ...but a real change must still produce a new list, or the memo would
    // be hiding updates rather than caching them.
    queryClient.setQueryData<InfiniteData<ConnectorMessagesPage>>(
      ["connector-messages", "u1", "thread-A"],
      { pages: [page(["m1", "m2", "m3"])], pageParams: [""] }
    )
    flush()
    await waitFor(() => expect(result.messages()).toHaveLength(3))
    expect(result.messages()).not.toBe(first)
  })

  it("answers the surface branch without holding the transcript", async () => {
    mocks.listConnectorMessages.mockResolvedValue({ ok: page(["m1"]) })
    const { result } = renderHook(
      () => useConnectorSurfaceDecision(() => "thread-A"),
      { wrapper }
    )

    await waitFor(() => expect(result()).toBe("native"))
    // `select` reduces this observer's stored result to a count, so the row
    // objects never reach a second Solid Query store.
    const state = queryClient.getQueryState([
      "connector-messages",
      "u1",
      "thread-A",
    ])
    expect(state?.status).toBe("success")
  })

  it("shares one cache entry with the full hook — no second fetch", async () => {
    // The pairing the real app mounts: ChatFeed takes the branch decision while
    // ConnectorChatSurface renders the rows. They must resolve from the same
    // cache entry, which is the whole reason `select` is used here rather than
    // a separate query — a second fetch would be a regression, not a saving.
    mocks.listConnectorMessages.mockResolvedValue({ ok: page(["m1", "m2"]) })
    const both = renderHook(
      () => ({
        decision: useConnectorSurfaceDecision(() => "thread-A"),
        full: useConnectorMessages(() => "thread-A"),
      }),
      { wrapper }
    )

    await waitFor(() => expect(both.result.decision()).toBe("native"))
    await waitFor(() => expect(both.result.full.messages()).toHaveLength(2))
    expect(mocks.listConnectorMessages).toHaveBeenCalledTimes(1)
    // ...and the two observers agree, despite storing different shapes.
    expect(both.result.full.decision()).toBe(both.result.decision())
  })

  it("keeps the settled branch through a cache reset of the same thread (DITTO-3700)", async () => {
    // resetQueries empties the entry and reports pending. Answering "pending"
    // made ChatFeed swap the native surface for its skeleton — a remount that
    // dropped composer focus — although the reset said nothing new about
    // which surface the thread gets.
    mocks.listConnectorMessages.mockResolvedValue({ ok: page(["m1"]) })
    const seen: ConnectorSurfaceDecision[] = []
    const { result } = renderHook(
      () => {
        const decision = useConnectorSurfaceDecision(() => "thread-A")
        createRenderEffect(decision, (value) => {
          seen.push(value)
        })
        return decision
      },
      { wrapper }
    )
    await waitFor(() => expect(result()).toBe("native"))
    seen.length = 0

    let resolveRefetch!: (value: { ok: ConnectorMessagesPage }) => void
    mocks.listConnectorMessages.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRefetch = resolve
      })
    )
    const reset = queryClient.resetQueries({
      queryKey: ["connector-messages", "u1", "thread-A"],
    })
    flush()
    await tick()
    expect(
      queryClient.getQueryState(["connector-messages", "u1", "thread-A"])
        ?.status
    ).toBe("pending")
    expect(result()).toBe("native")

    resolveRefetch({ ok: page(["m1", "m2"]) })
    await reset
    flush()
    expect(result()).toBe("native")
    // Neither the reset nor the refill changed the answer, so nothing that
    // branches on it re-ran.
    expect(seen).toEqual([])
  })

  it("still adopts an authoritative answer after a reset", async () => {
    mocks.listConnectorMessages.mockResolvedValue({ ok: page(["m1"]) })
    const { result } = renderHook(
      () => useConnectorSurfaceDecision(() => "thread-A"),
      { wrapper }
    )
    await waitFor(() => expect(result()).toBe("native"))
    // The thread really is empty now: the refetch settles and decides.
    mocks.listConnectorMessages.mockResolvedValue({ ok: page([]) })
    await queryClient.resetQueries({
      queryKey: ["connector-messages", "u1", "thread-A"],
    })
    await waitFor(() => expect(result()).toBe("legacy"))
  })

  it("stays pending with no session, so a disabled connector path is inert", async () => {
    // What ChatFeed sees when the connectors flag is off: the shared query is
    // disabled, so this must report "pending" exactly as the old full hook did
    // — ChatFeed returns null before reading it, and the surface never mounts.
    mocks.listConnectorMessages.mockResolvedValue({ ok: page(["m1"]) })
    const { result } = renderHook(
      () => useConnectorSurfaceDecision(() => null),
      {
        wrapper,
      }
    )
    await tick()
    expect(result()).toBe("pending")
    expect(mocks.listConnectorMessages).not.toHaveBeenCalled()
  })

  it("falls back to the legacy surface for an empty thread", async () => {
    mocks.listConnectorMessages.mockResolvedValue({ ok: page([]) })
    const { result } = renderHook(
      () => useConnectorSurfaceDecision(() => "thread-B"),
      { wrapper }
    )
    await waitFor(() => expect(result()).toBe("legacy"))
  })

  it("keeps an empty WhatsApp thread on the native surface for recovery", async () => {
    mocks.listConnectorMessages.mockResolvedValue({ ok: page([]) })
    const { result } = renderHook(
      () =>
        useConnectorSurfaceDecision(
          () => "thread-B",
          () => true
        ),
      { wrapper }
    )
    await waitFor(() => expect(result()).toBe("native"))
  })
})

describe("connector message reactions never leak across shifted messages", () => {
  let queryClient: QueryClient

  const makeMessage = (
    seq: number,
    overrides: Partial<ConnectorMessage> = {}
  ): ConnectorMessage => ({
    id: `uuid-${seq}`,
    messageId: String(215370 + seq),
    clientActionId: "",
    senderId: seq % 2 === 0 ? "U-tao" : "U-alex",
    senderName: seq % 2 === 0 ? "taoStacker" : "Alex",
    senderAvatarUrl: "",
    text: `message ${seq}`,
    sentAt: new Date(
      Date.parse("2026-11-26T11:25:00.000Z") + seq * 10_000
    ).toISOString(),
    editedAt: "",
    replyToMessageId: "",
    reactions: [],
    isFromSelf: false,
    attachments: [],
    ...overrides,
  })

  beforeEach(() => {
    mocks.currentUID = "u1"
    resetConnectorReactionReconciliationForTests()
    mocks.listConnectorMessages.mockReset()
    mocks.sendConnectorMessage.mockReset()
    mocks.reactToConnectorMessage.mockReset()
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
  })

  const wrapper = (props: { children: JSX.Element }) => (
    <QueryClientProvider client={queryClient}>
      {props.children}
    </QueryClientProvider>
  )

  const readReactions = (messages: readonly ConnectorMessage[]) =>
    messages.map((message) => {
      // Touch each row's reactions through the Solid Query projection proxy,
      // matching what ConnectorChatSurface / ReactionPills does on render.
      void message.reactions.length
      return [
        message.messageId || message.id,
        snapshot(message.reactions).map(
          (reaction) =>
            `${reaction.emoji}:${reaction.count}:${reaction.byMe ? "me" : "other"}`
        ),
      ] as const
    })

  it("isolates a realtime reaction and a subsequent optimistic send after a reacted barrier", async () => {
    const sessionID = "external:telegram-channel-nerds"
    const key = ["connector-messages", "u1", sessionID] as const
    const barrier = makeMessage(7, {
      reactions: [{ emoji: "👍", customEmojiId: "", count: 1, byMe: true }],
    })
    mocks.listConnectorMessages.mockResolvedValue({
      ok: {
        messages: [barrier, makeMessage(6), makeMessage(5)],
        hasMore: false,
        nextCursor: "",
      },
    })
    mocks.sendConnectorMessage.mockImplementation(
      () => new Promise(() => {}) // keep optimistic row pending while checking
    )

    const { result, cleanup } = renderHook(
      () => useConnectorMessages(() => sessionID),
      { wrapper }
    )

    await waitFor(() => expect(result.messages()).toHaveLength(3))
    readReactions(result.messages())

    // Six live messages arrive after the reacted barrier, prepending to page 0.
    for (const seq of [8, 9, 10, 11, 12, 13]) {
      queryClient.setQueryData<InfiniteData<ConnectorMessagesPage>>(
        key,
        (current) =>
          current
            ? mergeConnectorMessagePages(current, [makeMessage(seq)])
            : current
      )
      await tick()
      flush()
      await waitFor(() => expect(result.messages()).toHaveLength(3 + (seq - 7)))
      readReactions(result.messages())
    }

    // One peer reaction lands on message 215378 (seq 8).
    queryClient.setQueryData<InfiniteData<ConnectorMessagesPage>>(
      key,
      (current) =>
        current
          ? mergeConnectorMessagePages(current, [
              makeMessage(8, {
                reactions: [
                  { emoji: "🙏", customEmojiId: "", count: 1, byMe: false },
                ],
              }),
            ])
          : current
    )
    await tick()
    flush()

    // User immediately sends a new message; its empty reactions must stay empty.
    result.send("Ditto's submission")
    await tick()
    flush()
    await waitFor(() => expect(result.messages()).toHaveLength(10))

    const byMessage = readReactions(result.messages())
    expect(byMessage.filter(([, rx]) => rx.includes("🙏:1:other"))).toEqual([
      ["215378", ["🙏:1:other"]],
    ])
    expect(byMessage.find(([id]) => id === "215377")?.[1]).toEqual(["👍:1:me"])
    expect(byMessage.at(-1)?.[1]).toEqual([])
    cleanup()
  })

  it("isolates an optimistic self reaction after prepended messages", async () => {
    const sessionID = "external:telegram-chat-ops"
    const key = ["connector-messages", "u1", sessionID] as const
    const barrier = makeMessage(1, {
      reactions: [{ emoji: "👍", customEmojiId: "", count: 1, byMe: true }],
    })
    mocks.listConnectorMessages.mockResolvedValue({
      ok: {
        messages: [barrier],
        hasMore: false,
        nextCursor: "",
      },
    })
    mocks.reactToConnectorMessage.mockImplementation(
      async (_sessionID: string, messageID: string, emoji: string) => ({
        ok: makeMessage(Number(messageID) - 215370, {
          reactions: emoji
            ? [{ emoji, customEmojiId: "", count: 1, byMe: true }]
            : [],
        }),
      })
    )

    const { result, cleanup } = renderHook(
      () => useConnectorMessages(() => sessionID),
      { wrapper }
    )

    await waitFor(() => expect(result.messages()).toHaveLength(1))
    readReactions(result.messages())

    for (const seq of [2, 3, 4, 5]) {
      queryClient.setQueryData<InfiniteData<ConnectorMessagesPage>>(
        key,
        (current) =>
          current
            ? mergeConnectorMessagePages(current, [makeMessage(seq)])
            : current
      )
      await tick()
      flush()
      await waitFor(() => expect(result.messages()).toHaveLength(seq))
      readReactions(result.messages())
    }

    // React 🔥 to only message 215372 (the first post-barrier message whose
    // empty reactions array would otherwise be aliased across 215372..215375).
    result.react("215372", "🔥")
    await tick()
    flush()
    await waitFor(() => {
      const fireRows = readReactions(result.messages()).filter(([, rx]) =>
        rx.includes("🔥:1:me")
      )
      expect(fireRows).toEqual([["215372", ["🔥:1:me"]]])
    })

    // React ❤️ to only the newest message (215375) and confirm isolation holds
    // at both ends of the shifted run.
    result.react("215375", "❤️")
    await tick()
    flush()
    await waitFor(() => {
      const heartRows = readReactions(result.messages()).filter(([, rx]) =>
        rx.includes("❤️:1:me")
      )
      expect(heartRows).toEqual([["215375", ["❤️:1:me"]]])
    })

    const byMessage = readReactions(result.messages())
    expect(byMessage).toEqual([
      ["215371", ["👍:1:me"]],
      ["215372", ["🔥:1:me"]],
      ["215373", []],
      ["215374", []],
      ["215375", ["❤️:1:me"]],
    ])
    cleanup()
  })

  it("does not retry or focus-refetch reaction options or participants after a 422 inactive connection error", async () => {
    vi.useFakeTimers()
    const retryClient = new QueryClient({
      defaultOptions: { queries: { retryDelay: 50 } },
    })
    const retryWrapper = (props: { children: JSX.Element }) => (
      <QueryClientProvider client={retryClient}>
        {props.children}
      </QueryClientProvider>
    )
    focusManager.setFocused(true)
    mocks.listConnectorMessages.mockResolvedValue({ ok: emptyPage })
    mocks.listConnectorReactionOptions.mockReset().mockResolvedValue({
      err: new DittoHTTPError(
        422,
        "chatconnect: the googlemessages connection is not active"
      ),
    })
    mocks.listConnectorParticipants.mockReset().mockResolvedValue({
      err: new DittoHTTPError(
        422,
        "chatconnect: the googlemessages connection is not active"
      ),
    })

    const { cleanup } = renderHook(
      () => {
        useConnectorMessages(() => "external:googlemessages-192-523c385d")
        useConnectorParticipants(
          () => "external:googlemessages-192-523c385d",
          () => true
        )
      },
      { wrapper: retryWrapper }
    )
    try {
      await vi.advanceTimersByTimeAsync(250)
      expect(mocks.listConnectorReactionOptions).toHaveBeenCalledTimes(1)
      expect(mocks.listConnectorParticipants).toHaveBeenCalledTimes(1)

      focusManager.setFocused(false)
      focusManager.setFocused(true)
      await vi.advanceTimersByTimeAsync(250)
      expect(mocks.listConnectorReactionOptions).toHaveBeenCalledTimes(1)
      expect(mocks.listConnectorParticipants).toHaveBeenCalledTimes(1)
    } finally {
      focusManager.setFocused(undefined)
      cleanup()
      vi.useRealTimers()
    }
  })

  it("still retries transient 500 errors for reaction options", async () => {
    vi.useFakeTimers()
    const retryClient = new QueryClient({
      defaultOptions: { queries: { retryDelay: 50 } },
    })
    const retryWrapper = (props: { children: JSX.Element }) => (
      <QueryClientProvider client={retryClient}>
        {props.children}
      </QueryClientProvider>
    )
    mocks.listConnectorMessages.mockResolvedValue({ ok: emptyPage })
    mocks.listConnectorReactionOptions
      .mockReset()
      .mockResolvedValueOnce({ err: new DittoHTTPError(500, "temporary") })
      .mockResolvedValueOnce({
        ok: {
          reactions: [{ emoji: "👍", title: "Thumbs up" }],
          customAllowed: false,
        },
      })

    const { result, cleanup } = renderHook(
      () => useConnectorMessages(() => "external:slack-retry-500"),
      { wrapper: retryWrapper }
    )
    try {
      await vi.advanceTimersByTimeAsync(150)
      expect(mocks.listConnectorReactionOptions).toHaveBeenCalledTimes(2)
      expect(result.reactionOptions().reactions).toHaveLength(1)
    } finally {
      cleanup()
      vi.useRealTimers()
    }
  })

  it("ignores CancelledError when overlapping invalidations cancel fetchOlder and still propagates real errors for retry", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const wrapper = (props: { children: JSX.Element }) => (
      <QueryClientProvider client={queryClient}>
        {props.children}
      </QueryClientProvider>
    )
    const msgNew = makeMessage(2, {
      id: "m-new",
      messageId: "m-new",
      text: "newest",
      sentAt: "2026-12-09T10:29:00Z",
    })
    const msgOld = makeMessage(1, {
      id: "m-old",
      messageId: "m-old",
      text: "older",
      sentAt: "2026-12-09T10:20:00Z",
    })

    const page1: ConnectorMessagesPage = {
      messages: [msgNew],
      hasMore: true,
      nextCursor: "older-cursor",
    }
    const page2: ConnectorMessagesPage = {
      messages: [msgOld],
      hasMore: false,
      nextCursor: "",
    }

    let resolveOlder1!: (val: { ok: ConnectorMessagesPage }) => void
    let resolveHead2!: (val: { ok: ConnectorMessagesPage }) => void
    let resolveHead3!: (val: { ok: ConnectorMessagesPage }) => void
    let headCalls = 0
    let olderCalls = 0

    mocks.listConnectorMessages
      .mockReset()
      .mockImplementation(
        (_sessionID: string, options?: { limit?: number; cursor?: string }) => {
          if (options?.cursor === "older-cursor") {
            olderCalls += 1
            if (olderCalls === 1) {
              return new Promise((resolve) => {
                resolveOlder1 = resolve
              })
            }
            if (olderCalls === 2) {
              return Promise.resolve({
                err: new DittoHTTPError(503, "connector unavailable"),
              })
            }
            return Promise.resolve({ ok: page2 })
          }
          headCalls += 1
          if (headCalls === 1) return Promise.resolve({ ok: page1 })
          if (headCalls === 2) {
            return new Promise((resolve) => {
              resolveHead2 = resolve
            })
          }
          if (headCalls === 3) {
            return new Promise((resolve) => {
              resolveHead3 = resolve
            })
          }
          return Promise.resolve({ ok: page1 })
        }
      )

    const { result, cleanup } = renderHook(
      () => useConnectorMessages(() => "external:slack-cancel-test"),
      { wrapper }
    )
    try {
      await waitFor(() => expect(result.messages().length).toBe(1))
      expect(result.hasMore()).toBe(true)

      const olderPromise = result.fetchOlder()
      await waitFor(() => expect(olderCalls).toBe(1))

      const inv1 = queryClient.invalidateQueries({
        queryKey: ["connector-messages", "u1", "external:slack-cancel-test"],
      })
      await waitFor(() => expect(headCalls).toBe(2))
      const inv2 = queryClient.invalidateQueries({
        queryKey: ["connector-messages", "u1", "external:slack-cancel-test"],
      })
      await waitFor(() => expect(headCalls).toBe(3))

      resolveHead3({ ok: page1 })
      void resolveOlder1
      void resolveHead2
      await Promise.allSettled([inv1, inv2])

      // Cancellation resolves cleanly without surfacing a false error.
      await expect(olderPromise).resolves.toBeUndefined()

      // A real 503 error still rejects so the UI can report what failed and retry.
      await expect(result.fetchOlder()).rejects.toThrow("connector unavailable")

      // Retrying succeeds and loads the older message.
      await expect(result.fetchOlder()).resolves.toBeDefined()
      await waitFor(() =>
        expect(result.messages().map((m) => m.id)).toEqual(["m-old", "m-new"])
      )
    } finally {
      cleanup()
    }
  })
})
