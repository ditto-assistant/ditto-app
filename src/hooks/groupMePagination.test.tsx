import { renderHook, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, type JSX } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import type { ConnectorMessage } from "@/api/connectors"

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  load: vi.fn(),
  sync: vi.fn(),
  uid: "groupme-owner",
}))
vi.mock("@/api/connectors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/connectors")>()),
  listConnectorMessages: mocks.list,
  loadGroupMePage: mocks.load,
  syncConnection: mocks.sync,
  listConnectorReactionOptions: async () => ({
    ok: { reactions: [], customAllowed: false },
  }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid }) }),
}))
vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => true }))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({ isPending: true, data: [] }),
}))
import {
  useConnectorMessages,
  useConnectorAutoSync,
} from "./useConnectorMessages"

afterEach(() => {
  vi.clearAllMocks()
  mocks.uid = "groupme-owner"
})
const message = (id: string): ConnectorMessage => ({
  id,
  messageId: id,
  clientActionId: "",
  senderId: "peer",
  senderName: "Synthetic",
  senderAvatarUrl: "",
  text: id,
  sentAt: "2010-01-01T00:00:00Z",
  editedAt: "",
  replyToMessageId: "",
  reactions: [],
  attachments: [],
  isFromSelf: false,
})
function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  })
  const wrapper = (props: { children: JSX.Element }) => (
    <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
  )
  return { client, wrapper }
}

it("only fetches one provider page on explicit Load more, coalesces clicks and keeps boundary rows", async () => {
  const { client, wrapper } = setup()
  const session = "external:groupme-explicit-test"
  const state = { hydrated: true, hasMore: true, nextBeforeId: "m2" }
  mocks.list.mockResolvedValue({
    ok: {
      messages: [message("m3"), message("m2")],
      hasMore: false,
      nextCursor: "stored-cursor",
      groupMePage: state,
    },
  })
  mocks.load
    .mockResolvedValueOnce({ err: new Error("synthetic temporary failure") })
    .mockResolvedValueOnce({
      ok: {
        hydrated: true,
        hasMore: false,
        nextBeforeId: "",
        messages: [message("m1")],
      },
    })
  const { result, cleanup } = renderHook(
    () => useConnectorMessages(() => session),
    { wrapper }
  )
  await waitFor(() => expect(result.messages()).toHaveLength(2))
  expect(mocks.load).not.toHaveBeenCalled()
  await expect(result.fetchOlder()).rejects.toThrow(
    "synthetic temporary failure"
  )
  expect(result.isFetchingOlder()).toBe(false)
  expect(result.hasMore()).toBe(true)
  expect(result.messages()).toHaveLength(2)
  await result.fetchOlder()
  await waitFor(() => expect(result.messages()).toHaveLength(3))
  expect(mocks.load).toHaveBeenCalledTimes(2)
  cleanup()
  client.clear()
})

it("recovery reads storage without implicitly following provider pagination", async () => {
  const { client, wrapper } = setup()
  const session = "external:groupme-recovery-test"
  mocks.list.mockResolvedValue({
    ok: {
      messages: [message("m3"), message("m2")],
      hasMore: false,
      nextCursor: "stored-cursor",
      groupMePage: { hydrated: true, hasMore: true, nextBeforeId: "m2" },
    },
  })
  let resolve!: (value: unknown) => void
  mocks.load.mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r
      })
  )
  const { result, cleanup } = renderHook(
    () => useConnectorMessages(() => session),
    { wrapper }
  )
  await waitFor(() => expect(result.messages()).toHaveLength(2))
  expect(mocks.load).not.toHaveBeenCalled()
  const first = result.fetchOlder()
  const second = result.fetchOlder()
  expect(first).toBe(second)
  expect(result.isFetchingOlder()).toBe(true)
  expect(mocks.load).toHaveBeenCalledExactlyOnceWith(session, "m2")
  resolve({
    ok: {
      hydrated: true,
      hasMore: false,
      nextBeforeId: "",
      messages: [message("m2"), message("m1")],
    },
  })
  await first
  await waitFor(() =>
    expect(
      result
        .messages()
        .map((m) => m.messageId)
        .sort()
    ).toEqual(["m1", "m2", "m3"])
  )
  expect(result.hasMore()).toBe(false)
  expect(result.isFetchingOlder()).toBe(false)
  await client.invalidateQueries({
    queryKey: ["connector-messages", "groupme-owner", session],
  })
  expect(mocks.load).toHaveBeenCalledTimes(1)
  cleanup()
  client.clear()
})

it("loads the selected chat even while connection freshness is pending, without calling account sync", async () => {
  const { client, wrapper } = setup()
  const session = {
    id: "external:groupme-hydration-scope",
    metadata: { provider: "groupme" },
  }
  mocks.load.mockResolvedValue({
    ok: { hydrated: true, hasMore: false, nextBeforeId: "", messages: [] },
  })
  const { cleanup } = renderHook(
    () => {
      useConnectorAutoSync(() => session as never)
      useConnectorAutoSync(() => session as never)
    },
    { wrapper }
  )
  await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1))
  expect(mocks.load).toHaveBeenCalledWith(session.id)
  expect(mocks.sync).not.toHaveBeenCalled()
  cleanup()
  client.clear()
})

it("does not append another account's result after a switch", async () => {
  const { client, wrapper } = setup()
  const [session, setSession] = createSignal("external:groupme-account-A")
  mocks.list.mockResolvedValue({
    ok: {
      messages: [message("m2")],
      hasMore: false,
      nextCursor: "stored",
      groupMePage: { hydrated: true, hasMore: true, nextBeforeId: "m2" },
    },
  })
  let resolve!: (value: unknown) => void
  mocks.load.mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r
      })
  )
  const { result, cleanup } = renderHook(() => useConnectorMessages(session), {
    wrapper,
  })
  await waitFor(() => expect(result.messages()).toHaveLength(1))
  const pending = result.fetchOlder()
  mocks.uid = "different-owner"
  setSession("external:groupme-account-B")
  resolve({
    ok: {
      messages: [message("private-A")],
      hydrated: true,
      hasMore: false,
      nextBeforeId: "",
    },
  })
  await pending
  await waitFor(() =>
    expect(result.messages().some((m) => m.id === "private-A")).toBe(false)
  )
  expect(
    JSON.stringify(
      client.getQueryData([
        "connector-messages",
        "different-owner",
        "external:groupme-account-A",
      ])
    ) ?? ""
  ).not.toContain("private-A")
  cleanup()
  client.clear()
})
