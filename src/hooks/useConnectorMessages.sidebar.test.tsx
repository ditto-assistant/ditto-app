/**
 * Sending in a connected chat, or opening one that syncs, refreshes the
 * sidebar. The agent directory is paged, so that refresh must read its first
 * page only, not every page already loaded.
 */

import { renderHook, waitFor } from "@solidjs/testing-library"
import {
  InfiniteQueryObserver,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/solid-query"
import type { JSX } from "@solidjs/web"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ChatSidebarListSchema } from "@/api/chatSidebar"

const mocks = vi.hoisted(() => ({
  directoryReads: [] as string[],
  sendConnectorMessage: vi.fn(),
  syncConnection: vi.fn(),
  loadGroupMePage: vi.fn(),
  provider: "slack",
}))

vi.mock("@/api/connectors", () => ({
  ConnectionListSchema: {},
  listConnectorMessages: async () => ({
    ok: { messages: [], hasMore: false, nextCursor: "" },
  }),
  sendConnectorMessage: mocks.sendConnectorMessage,
  syncConnection: mocks.syncConnection,
  loadGroupMePage: mocks.loadGroupMePage,
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: async (url: () => string) => {
    const cursor =
      new URL(url(), "https://test.local").searchParams.get("agentCursor") ?? ""
    mocks.directoryReads.push(cursor)
    return directoryPage(cursor)
  },
}))

const principal = vi.hoisted(() => ({ uid: "u1" }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => principal }),
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    isPending: false,
    data: [
      {
        id: "connection",
        provider: mocks.provider,
        status: "active",
        lastSyncedAt: null,
      },
    ],
  }),
}))

vi.mock("@/lib/toast", () => ({ toast: { error: vi.fn() } }))

import { fetchAgentDirectoryPage } from "./useChatAgentDirectory"
import {
  useConnectorAutoSync,
  useConnectorMessages,
} from "./useConnectorMessages"

const NEXT_CURSOR: Record<string, string> = { "": "c1", c1: "c2", c2: "" }
const directoryPage = (cursor: string) =>
  ChatSidebarListSchema.parse({
    agents: [{ id: `agent-${cursor || "first"}`, name: "Agent" }],
    agentNextCursor: NEXT_CURSOR[cursor],
  })

const directoryKey = ["sessions", "", "u1", "agent-directory", ""] as const
const recentKey = ["sessions", "", "u1", "recent", ""] as const

let client: QueryClient
let stopPane: () => void

/** The agent pane with all three pages of its directory loaded. */
beforeEach(async () => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(recentKey, { pages: [], pageParams: [] })
  const pane = new InfiniteQueryObserver(client, {
    queryKey: directoryKey,
    queryFn: ({ pageParam }) =>
      fetchAgentDirectoryPage(directoryKey, pageParam),
    initialPageParam: "",
    getNextPageParam: (page) => page.agentNextCursor || undefined,
    staleTime: Infinity,
  })
  stopPane = pane.subscribe(() => {})
  await waitFor(() => expect(pane.getCurrentResult().isSuccess).toBe(true))
  await pane.fetchNextPage()
  await pane.fetchNextPage()
  expect(mocks.directoryReads).toEqual(["", "c1", "c2"])
  mocks.directoryReads.length = 0
})

afterEach(() => {
  stopPane()
  client.clear()
  mocks.directoryReads.length = 0
  vi.clearAllMocks()
})

const wrapper = (props: { children: JSX.Element }) => (
  <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
)

async function expectFirstPageRefreshOnly() {
  await waitFor(() =>
    expect(client.getQueryState(recentKey)?.isInvalidated).toBe(true)
  )
  await waitFor(() => expect(mocks.directoryReads.length).toBeGreaterThan(0))
  // Long enough for a full re-read to ask for its later pages.
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(mocks.directoryReads).toEqual([""])
}

it("reads one directory page after a send", async () => {
  mocks.sendConnectorMessage.mockResolvedValue({
    ok: { id: "m1", messageId: "m1", text: "hi", attachments: [] },
  })
  const [session] = createSignal<string | null>("slack-1")
  const { result } = renderHook(() => useConnectorMessages(session), {
    wrapper,
  })
  await result.send("hi")
  await expectFirstPageRefreshOnly()
})

it.each(["slack", "groupme"])(
  "reads one directory page after opening a %s chat syncs it",
  async (provider) => {
    mocks.provider = provider
    mocks.syncConnection.mockResolvedValue({ ok: {} })
    mocks.loadGroupMePage.mockResolvedValue({ ok: {} })
    const [session] = createSignal({
      id: `sidebar-sync-${provider}`,
      metadata: { provider },
    })
    renderHook(() => useConnectorAutoSync(session as never), { wrapper })
    await expectFirstPageRefreshOnly()
  }
)
