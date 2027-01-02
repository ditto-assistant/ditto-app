import { flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, Loading, type Setter } from "solid-js"
import type { JSX } from "@solidjs/web"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  CONNECTOR_MESSAGE_EVENTS_CAPABILITY,
  publishChatSocketCapabilities,
  publishChatSocketConnected,
} from "@/api/chatSocket"
import { emitAgentsGone, onAgentRestored } from "@/lib/agentGoneEvents"
import type { Session } from "@/api/sessions"
import { synthesizeAgentMainThread } from "@/components/threads/agentFolders"
import { draftStorageKey } from "@/lib/composerDrafts"
import { deletedChat, markChatDeleted } from "@/lib/deletedChats"
import { toast } from "@/lib/toast"
import {
  beginSharedAgentsLoading,
  isSharedOwnerPending,
  setSharedAgentsRegistry,
  SharedAgentSummarySchema,
} from "@/api/agentShares"
import { DittoBackendError, DittoHTTPError } from "@/types/errors"
import type { ChatAgent } from "@/api/chatAgents"
import RemoteSessions from "@/components/shell/RemoteSessions"
import { chatHeaderTitle } from "@/components/shell/chatHeaderTitle"
import {
  clearAllAgentsHomeSnapshots,
  readAgentsHomeSnapshot,
  writeAgentsHomeCountsSnapshot,
} from "@/lib/agentsHomeSnapshot"
import {
  CONNECTOR_SESSIONS_RECOVERY_POLL_MS,
  connectorSessionsRecoveryInterval,
  ThreadProvider,
  useThreads,
  useThreadSearch,
} from "./useThreads"

const authMocks = vi.hoisted(() => ({
  user: () => ({ uid: "user-1" }),
  accountScopedStateVersion: () => 0 as number,
}))

const threadMocks = vi.hoisted(() => ({
  activeKgID: vi.fn<() => string | undefined>(() => ""),
  resetGraphState: () => {},
  fetchWithDittoHeaders: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn<
    (
      urlFactory: unknown,
      schema?: unknown,
      options?: { signal?: AbortSignal }
    ) => Promise<unknown>
  >(async () => ({
    items: [],
    nextCursor: "",
    agents: [],
    agentNextCursor: "",
    pinned: {
      items: [],
      nextCursor: "",
      total: 0,
      returned: 0,
      hasMore: false,
    },
    warnings: [],
  })),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openThread: vi.fn() }),
}))
vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: () => null,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: authMocks.user,
    accountScopedStateVersion: authMocks.accountScopedStateVersion,
  }),
}))

vi.mock("@/hooks/activeGraphParam", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/activeGraphParam")>()),
  registerGraphScopedStateReset: (reset: () => void) => {
    threadMocks.resetGraphState = reset
    return () => {}
  },
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => threadMocks.activeKgID,
}))

vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: (...args: unknown[]) =>
    threadMocks.fetchWithDittoHeaders(...args),
}))

vi.mock("@/lib/firebase", () => ({
  getActiveAuth: () => ({ currentUser: authMocks.user() }),
}))

vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://preview-api.example",
}))

vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => ({
  parseDittoErrorResponse: (
    await importOriginal<typeof import("@/lib/fetchDittoAPI")>()
  ).parseDittoErrorResponse,
  fetchDittoAPIOrThrow: threadMocks.fetchDittoAPIOrThrow,
}))

const errorMocks = vi.hoisted(() => ({ notifyError: vi.fn() }))
vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  notifyError: errorMocks.notifyError,
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    data: { items: [] },
    isPending: false,
    isLoading: false,
    isFetching: false,
  }),
}))

type ThreadsContext = ReturnType<typeof useThreads>

let queryClient: QueryClient
let setAccountScopedStateVersion: Setter<number>

function makeSession(id: string): Session {
  return {
    id,
    type: "chat",
    title: "Work",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: "2026-07-03T00:00:00.000Z",
    updatedAt: "2026-07-03T00:00:00.000Z",
  }
}

function sidebarListResponse(
  items: Session[] = [],
  nextCursor = "",
  options: {
    pinnedNextCursor?: string
    agentNextCursor?: string
    pinnedItems?: Session[]
  } = {}
) {
  return {
    items,
    nextCursor,
    agents: [],
    agentsTotal: 0,
    agentNextCursor: options.agentNextCursor ?? "",
    pinned: {
      items: options.pinnedItems ?? [],
      nextCursor: options.pinnedNextCursor ?? "",
      total: 0,
      returned: 0,
      hasMore: false,
    },
    warnings: [],
  }
}

function sidebarUnreadResponse(items: Session[] = [], nextCursor = "") {
  return {
    items,
    agents: [],
    agentsTotal: 0,
    nextCursor,
    total: items.length,
    unreadMessages: 0,
  }
}

function sidebarCountsResponse() {
  return {
    total: 0,
    pinnedTotal: 0,
    unreadTotal: 0,
    unreadMessages: 0,
    agentsTotal: 0,
    providers: [],
  }
}

const SEARCH_DEBOUNCE_MS = 250

const recentKey = (kgID = "", uid = "user-1") =>
  ["sessions", kgID, uid, "recent", ""] as const
const unreadKey = (kgID = "", uid = "user-1") =>
  ["sessions", kgID, uid, "unread", ""] as const

function renderThreadProvider(
  directoryOnly: () => boolean = () => false,
  children?: (threads: ThreadsContext) => JSX.Element
) {
  let threads!: ThreadsContext

  const Harness = () => {
    threads = useThreads()
    return children?.(threads) ?? null
  }

  render(() => (
    <QueryClientProvider client={queryClient}>
      <ThreadProvider directoryOnly={directoryOnly()}>
        <Harness />
      </ThreadProvider>
    </QueryClientProvider>
  ))

  return () => threads
}

beforeEach(() => {
  localStorage.clear()
  clearAllAgentsHomeSnapshots()
  publishChatSocketCapabilities([])
  publishChatSocketConnected(false)
  queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  const [version, setVersion] = createSignal(0)
  authMocks.accountScopedStateVersion = version
  setAccountScopedStateVersion = setVersion
  threadMocks.activeKgID.mockReset()
  threadMocks.activeKgID.mockReturnValue("")
  threadMocks.fetchWithDittoHeaders.mockReset()
  errorMocks.notifyError.mockReset()
  threadMocks.fetchDittoAPIOrThrow.mockReset()
  threadMocks.fetchDittoAPIOrThrow.mockImplementation(
    async (urlFactory: unknown) => {
      const url =
        typeof urlFactory === "function"
          ? String(urlFactory())
          : String(urlFactory)
      if (url.includes("/counts")) return sidebarCountsResponse()
      if (url.includes("/unread")) return sidebarUnreadResponse()
      if (url.includes("/items/"))
        return { item: makeSession("thread-1"), agents: [] }
      return sidebarListResponse()
    }
  )
})

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  queryClient.clear()
})

/** Hold every selected-item GET for `sessionId` until the test resolves it. */
function deferSelectedItems(sessionId: string) {
  const resolvers: ((value: unknown) => void)[] = []
  threadMocks.fetchDittoAPIOrThrow.mockImplementation(
    async (urlFactory: unknown) => {
      const url =
        typeof urlFactory === "function"
          ? String(urlFactory())
          : String(urlFactory)
      if (url.includes(`/items/${sessionId}`))
        return new Promise((resolve) => {
          resolvers.push(resolve)
        })
      if (url.includes("/counts")) return sidebarCountsResponse()
      if (url.includes("/unread")) return sidebarUnreadResponse()
      if (url.includes("/items/"))
        return { item: makeSession("main"), agents: [] }
      return sidebarListResponse()
    }
  )
  return resolvers
}

/** Answer the selected-item GET for `sessionId` with `error`. */
function rejectSelectedItem(sessionId: string, error: Error) {
  threadMocks.fetchDittoAPIOrThrow.mockImplementation(
    async (urlFactory: unknown) => {
      const url =
        typeof urlFactory === "function"
          ? String(urlFactory())
          : String(urlFactory)
      if (url.includes(`/items/${sessionId}`)) throw error
      if (url.includes("/counts")) return sidebarCountsResponse()
      if (url.includes("/unread")) return sidebarUnreadResponse()
      if (url.includes("/items/"))
        return { item: makeSession("main"), agents: [] }
      return sidebarListResponse()
    }
  )
}

/** Resolve once the selected-item query for `sessionId` publishes its error to observers. */
function selectedItemFailed(sessionId: string) {
  const { promise, resolve } = Promise.withResolvers<void>()
  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (
      event.type === "observerResultsUpdated" &&
      event.query.queryKey[3] === "selected" &&
      event.query.queryKey[4] === sessionId &&
      event.query.state.status === "error"
    ) {
      unsubscribe()
      resolve()
    }
  })
  return promise
}

describe("ThreadProvider unreadable selection (DITTO-2150)", () => {
  it("keeps a chat shared with this account open without asking its own directory", async () => {
    setSharedAgentsRegistry([
      SharedAgentSummarySchema.parse({
        id: "shared-agent",
        ownerUid: "owner",
        name: "Trip planner",
        mainThreadId: "shared-thread",
        shareId: "share",
      }),
    ])
    try {
      rejectSelectedItem(
        "shared-thread",
        new DittoBackendError({
          status: 404,
          message: "chat sidebar item not found",
          ref: "req-shared",
        })
      )
      const threads = renderThreadProvider()
      threads().setActiveThreadId("shared-thread")
      flush()
      await new Promise((resolve) => setTimeout(resolve, 50))
      flush()
      expect(threads().activeThreadId()).toBe("shared-thread")
      const asked = threadMocks.fetchDittoAPIOrThrow.mock.calls.map(([url]) =>
        String(typeof url === "function" ? url() : url)
      )
      expect(asked.some((url) => url.includes("/items/shared-thread"))).toBe(
        false
      )
    } finally {
      setSharedAgentsRegistry([])
    }
  })

  it.each([404, 403])(
    "falls back to Main when the selected chat answers %i",
    async (status) => {
      const error = new DittoBackendError({
        status,
        message: "chat sidebar item not found",
        ref: "req-2150",
      })
      rejectSelectedItem("deleted-thread", error)
      const threads = renderThreadProvider()
      threads().setActiveThreadId("deleted-thread")
      flush()

      await waitFor(() => expect(threads().activeThreadId()).toBeNull())
      expect(errorMocks.notifyError).toHaveBeenCalledTimes(1)
      expect(errorMocks.notifyError.mock.calls[0]?.[0]).toBe(error)
      expect(errorMocks.notifyError.mock.calls[0]?.[2]).toMatchObject({
        operation: "Couldn't open that chat",
        transient: true,
      })
    }
  )

  describe("a deleted chat with unsent text (DITTO-5440)", () => {
    const gone = (status: number) =>
      new DittoBackendError({
        status,
        message: "chat sidebar item not found",
        ref: "req-5440",
      })
    const draftIn = (agentID: string) => {
      const scope = { accountVersion: 0, uid: "user-1", agentID, kgID: "" }
      localStorage.setItem(
        draftStorageKey(scope),
        JSON.stringify({ prompt: "Half a thought", updatedAt: Date.now() })
      )
    }
    const open = async (id: string) => {
      const threads = renderThreadProvider()
      threads().setActiveThreadId(id)
      flush()
      await new Promise((resolve) => setTimeout(resolve, 50))
      flush()
      return threads
    }

    it("stays in the chat, without a notice of its own", async () => {
      rejectSelectedItem("gone-draft", gone(404))
      draftIn("gone-draft")
      const threads = await open("gone-draft")
      expect(threads().activeThreadId()).toBe("gone-draft")
      expect(deletedChat("user-1", "", "gone-draft")).toBe("unknown")
      expect(errorMocks.notifyError).not.toHaveBeenCalled()
    })

    it("stays, and keeps the reason, once the server refused a message", async () => {
      rejectSelectedItem("gone-refused", gone(404))
      markChatDeleted("user-1", "", "gone-refused", "agent")
      const threads = await open("gone-refused")
      expect(threads().activeThreadId()).toBe("gone-refused")
      expect(deletedChat("user-1", "", "gone-refused")).toBe("agent")
    })

    it("still leaves for a draft in another chat, or a chat that refuses access", async () => {
      rejectSelectedItem("gone-empty", gone(404))
      draftIn("another-chat")
      expect((await open("gone-empty"))().activeThreadId()).toBeNull()
      cleanup()
      rejectSelectedItem("no-access", gone(403))
      draftIn("no-access")
      expect((await open("no-access"))().activeThreadId()).toBeNull()
    })
  })

  describe("editing a chat deleted somewhere else (DITTO-5442)", () => {
    const refuse = (code: string) =>
      threadMocks.fetchWithDittoHeaders.mockImplementation(
        async () =>
          new Response(
            JSON.stringify({ status: 410, code, message: "deleted" }),
            { status: 410, headers: { "Content-Type": "application/json" } }
          )
      )
    const searchKey = ["sessions", "", "user-1", "search", "trip"]
    const listed = (id: string) => {
      queryClient.setQueryData(searchKey, {
        pages: [sidebarListResponse([makeSession(id), makeSession("kept")])],
        pageParams: [""],
      })
      const threads = renderThreadProvider()
      threads().setActiveThreadId(id)
      flush()
      return threads
    }
    const rows = () =>
      queryClient
        .getQueryData<{ pages: { items: { id: string }[] }[] }>(searchKey)!
        .pages[0]!.items.map((item) => item.id)

    it.each([
      ["a pin", { pinned: true }],
      ["a rename", { title: "New" }],
      ["a restore", { status: "active" }],
    ])("drops the chat when %s is refused", async (_, edit) => {
      const threads = listed("deleted-chat")
      refuse("agent_deleted")
      await expect(
        threads().updateThread("deleted-chat", edit)
      ).rejects.toMatchObject({ payload: { code: "agent_deleted" } })
      flush()
      expect(rows()).toEqual(["kept"])
      expect(threads().activeThreadId()).toBeNull()
      expect(errorMocks.notifyError).not.toHaveBeenCalled()
    })

    it("keeps an open chat with unsent text on screen", async () => {
      localStorage.setItem(
        draftStorageKey({
          accountVersion: 0,
          uid: "user-1",
          agentID: "typed-in",
          kgID: "",
        }),
        JSON.stringify({ prompt: "Half a thought", updatedAt: Date.now() })
      )
      const threads = listed("typed-in")
      refuse("chat_deleted")
      await expect(
        threads().updateThread("typed-in", { status: "archived" })
      ).rejects.toThrow()
      flush()
      expect(rows()).toEqual(["kept"])
      expect(threads().activeThreadId()).toBe("typed-in")
      expect(deletedChat("user-1", "", "typed-in")).toBe("chat")
    })

    it("keeps the chat when the edit failed for another reason", async () => {
      const threads = listed("still-there")
      threadMocks.fetchWithDittoHeaders.mockResolvedValue({
        ok: false,
        status: 503,
      })
      await expect(
        threads().updateThread("still-there", { title: "New" })
      ).rejects.toThrow()
      flush()
      expect(rows()).toEqual(["still-there", "kept"])
      expect(threads().activeThreadId()).toBe("still-there")
    })

    it("refuses to read a deleted agent for editing, but not Main or an archived one", async () => {
      const threads = listed("read-deleted")
      const stored = (status: string) =>
        threadMocks.fetchWithDittoHeaders.mockImplementation(async () => ({
          ok: true,
          json: async () => ({ metadata: { a: 1 }, status }),
        }))
      stored("archived")
      expect(await threads().readThreadMetadata("read-deleted")).toEqual({
        a: 1,
      })
      stored("deleted")
      expect(await threads().readThreadMetadata("main")).toEqual({ a: 1 })
      await expect(
        threads().readThreadMetadata("read-deleted")
      ).rejects.toMatchObject({ payload: { code: "agent_deleted" } })
      flush()
      expect(rows()).toEqual(["kept"])
    })
  })

  describe("a selection left behind in another space (DITTO-2802)", () => {
    const notFound = () =>
      new DittoBackendError({
        status: 404,
        message: "request aborted: stream not found",
        code: "stream_not_found",
        ref: "dbsc1dfrfp5h6s0ldal0",
      })
    /**
     * The space the user left: its cached sidebar lists its Main and a chat,
     * which must NOT be enough to silence an error (only provenance is).
     */
    function seedLeftSpace() {
      queryClient.setQueryData(recentKey("app_ditto_kg"), {
        pageParams: [""],
        pages: [
          {
            ...sidebarListResponse([makeSession("ditto-chat")]),
            agents: [
              {
                id: "main:app_ditto_kg",
                kind: "chat",
                name: "Main Ditto",
                mainThreadId: "main:app_ditto_kg",
                kgId: "app_ditto_kg",
                status: "active",
                pinned: false,
                threadCount: 1,
                lastActivityAt: null,
                metadata: {},
                connections: [],
              },
            ],
          },
        ],
      })
    }

    it("falls back to Main without a toast for a Main resolved in the space just left", async () => {
      seedLeftSpace()
      threadMocks.activeKgID.mockReturnValue("app_subnet_kg")
      rejectSelectedItem("main%3Aapp_ditto_kg", notFound())
      const threads = renderThreadProvider()
      // What the switch did on main: Main read from the old space's directory.
      threads().setActiveThreadId("main:app_ditto_kg", {
        resolvedIn: "app_ditto_kg",
      })
      flush()

      await waitFor(() => expect(threads().activeThreadId()).toBeNull())
      expect(errorMocks.notifyError).not.toHaveBeenCalled()
    })

    it.each([
      // A link the user followed, even to a chat another space's cached
      // sidebar still lists (deleted since, or never in this space).
      ["a chat another space's cache lists", "ditto-chat", "ditto-chat", {}],
      [
        "another space's Main opened without an origin",
        "main:app_ditto_kg",
        "main%3Aapp_ditto_kg",
        {},
      ],
      [
        "this space's own Main resolved here",
        "main:app_subnet_kg",
        "main%3Aapp_subnet_kg",
        { resolvedIn: "app_subnet_kg" },
      ],
      ["a chat no space lists", "gone-chat", "gone-chat", {}],
    ])("still toasts for %s", async (_label, id, encoded, options) => {
      seedLeftSpace()
      threadMocks.activeKgID.mockReturnValue("app_subnet_kg")
      const error = notFound()
      rejectSelectedItem(encoded, error)
      const threads = renderThreadProvider()
      threads().setActiveThreadId(id, options)
      flush()

      await waitFor(() => expect(threads().activeThreadId()).toBeNull())
      expect(errorMocks.notifyError).toHaveBeenCalledTimes(1)
      expect(errorMocks.notifyError.mock.calls[0]?.[0]).toBe(error)
    })
  })

  it("keeps the selection when the lookup fails for another reason", async () => {
    rejectSelectedItem(
      "thread-1",
      new DittoBackendError({ status: 503, message: "unavailable" })
    )
    const threads = renderThreadProvider()
    const failed = selectedItemFailed("thread-1")
    threads().setActiveThreadId("thread-1")
    flush()

    await failed
    expect(
      threadMocks.fetchDittoAPIOrThrow.mock.calls.some(([url]) =>
        String(typeof url === "function" ? url() : url).includes(
          "/items/thread-1"
        )
      )
    ).toBe(true)
    flush()
    expect(threads().activeThreadId()).toBe("thread-1")
    expect(errorMocks.notifyError).not.toHaveBeenCalled()
  })
})

describe("ThreadProvider", () => {
  it("publishes directory refresh titles into the open header without replacing focused draft or reading nodes", async () => {
    const row = { ...makeSession("remote"), pinned: true }
    let directoryTitle = "Work"
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(async (url) => {
      if (String(url).includes("/sessions/active"))
        return {
          sessions: [
            {
              threadId: row.id,
              sessionId: "launch",
              title: directoryTitle,
              kgID: "",
              harness: "claude-code",
              host: "Mac",
              online: true,
              metadata: { inference: { session: "launch" } },
            },
          ],
        }
      return { item: row, agents: [] }
    })
    const threads = renderThreadProvider(
      () => true,
      (context) => (
        <>
          <h1>
            {chatHeaderTitle(
              context.activeThreadId(),
              context.sessions(),
              context.sidebarAgents(),
              ""
            )}
          </h1>
          <textarea aria-label="Draft" />
          <div data-testid="reading-position" />
          <RemoteSessions />
        </>
      )
    )
    threads().registerThreadMetadata(row)
    threads().setActiveThreadId(row.id)
    await screen.findByRole("button", { name: /Work.*Router/ })
    const draft = screen.getByRole("textbox") as HTMLTextAreaElement
    const reading = screen.getByTestId("reading-position")
    draft.value = "Unsent remote prompt"
    draft.focus()
    reading.scrollTop = 137
    const removed: Node[] = []
    const observer = new MutationObserver((records) => {
      for (const record of records) removed.push(...record.removedNodes)
    })
    observer.observe(draft.parentNode!, { childList: true, subtree: true })
    directoryTitle = "Investigate native title updates"
    await queryClient.invalidateQueries({
      queryKey: ["remoteSessionDirectory"],
    })
    await waitFor(() =>
      expect(screen.getByRole("heading").textContent).toBe(directoryTitle)
    )
    expect(
      screen.getByRole("button", { name: /Investigate native title updates/ })
    ).toBeTruthy()
    flush()
    expect(
      threads()
        .sessions()
        .find((session) => session.id === row.id)
    ).toMatchObject({
      ...row,
      title: directoryTitle,
    })
    expect(screen.getByRole("textbox")).toBe(draft)
    expect(draft.value).toBe("Unsent remote prompt")
    expect(document.activeElement).toBe(draft)
    expect(screen.getByTestId("reading-position")).toBe(reading)
    expect(reading.scrollTop).toBe(137)
    expect(removed.some((node) => node === draft || node.contains(draft))).toBe(
      false
    )
    observer.disconnect()
  })

  it("rejects a late directory title after manual rename, including a poll begun during the rename", async () => {
    const threads = renderThreadProvider(() => true)
    threads().registerThreadMetadata(makeSession("remote"))
    const beforeRename = threads().captureDirectoryTitleUpdate()
    let finish!: (value: unknown) => void
    threadMocks.fetchWithDittoHeaders.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const rename = threads().updateThread("remote", { title: "My manual name" })
    const duringRename = threads().captureDirectoryTitleUpdate()
    finish({ ok: true })
    await rename
    for (const publish of [beforeRename, duringRename])
      publish([{ threadId: "remote", title: "Stale native name", kgID: "" }])
    flush()
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "remote")?.title
    ).toBe("My manual name")
    // A later authoritative read remains usable; the manual write does not lock polling forever.
    threads().captureDirectoryTitleUpdate()([
      { threadId: "remote", title: "My manual name", kgID: "" },
    ])
    flush()
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "remote")?.title
    ).toBe("My manual name")
  })

  it("allows a new directory title after a failed manual rename settles", async () => {
    const threads = renderThreadProvider(() => true)
    threads().registerThreadMetadata(makeSession("remote"))
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({ ok: false })
    await expect(
      threads().updateThread("remote", { title: "Failed manual name" })
    ).rejects.toThrow()
    threads().captureDirectoryTitleUpdate()([
      { threadId: "remote", title: "Authoritative native title", kgID: "" },
    ])
    flush()
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "remote")?.title
    ).toBe("Authoritative native title")
  })

  it("retains a directory title when an older selected metadata request finishes later", async () => {
    const selected = deferSelectedItems("remote")
    const threads = renderThreadProvider(() => true)
    threads().registerThreadMetadata(makeSession("remote"))
    threads().setActiveThreadId("remote")
    await waitFor(() => expect(selected.length).toBeGreaterThan(0))
    threads().captureDirectoryTitleUpdate()([
      { threadId: "remote", title: "Fresh native title", kgID: "" },
    ])
    for (const resolve of selected)
      resolve({ item: makeSession("remote"), agents: [] })
    await waitFor(() =>
      expect(
        queryClient.getQueryData([
          "sessions",
          "",
          "user-1",
          "selected",
          "remote",
        ])
      ).toMatchObject({ item: { title: "Fresh native title" } })
    )
    flush()
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "remote")?.title
    ).toBe("Fresh native title")
  })

  it("preserves a directory title against a late terminal metadata refresh while applying other fresh fields", async () => {
    const row = makeSession("remote")
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([row])],
      pageParams: [""],
    })
    const threads = renderThreadProvider()
    threads().setActiveThreadId("remote")
    await waitFor(() =>
      expect(
        threads()
          .sessions()
          .some((item) => item.id === "remote")
      ).toBe(true)
    )
    const selected = deferSelectedItems("remote")
    const refresh = threads().refreshSelectedThreadMetadata(
      "remote",
      "",
      "user-1"
    )
    await waitFor(() => expect(selected).toHaveLength(1))
    threads().captureDirectoryTitleUpdate()([
      { threadId: "remote", title: "Fresh native title", kgID: "" },
    ])
    selected[0]!({ item: { ...row, pinned: true }, agents: [] })
    await refresh
    expect(
      threads()
        .sessions()
        .find((item) => item.id === "remote")
    ).toMatchObject({ title: "Fresh native title", pinned: true })
  })

  it.each(["selected", "terminal"])(
    "preserves a newer %s metadata title against a previously started directory request",
    async (source) => {
      const row = makeSession("remote")
      if (source === "terminal")
        queryClient.setQueryData(recentKey(), {
          pages: [sidebarListResponse([row])],
          pageParams: [""],
        })
      const selected = deferSelectedItems("remote")
      const threads = renderThreadProvider(() => source === "selected")
      threads().registerThreadMetadata(row)
      threads().setActiveThreadId("remote")
      flush()
      const staleDirectory = threads().captureDirectoryTitleUpdate()
      const refresh =
        source === "terminal"
          ? threads().refreshSelectedThreadMetadata("remote", "", "user-1")
          : undefined
      await waitFor(() => expect(selected).toHaveLength(1))
      selected[0]!({
        item: { ...row, title: "Newer manual title from server" },
        agents: [],
      })
      await refresh
      await waitFor(() =>
        expect(
          threads()
            .sessions()
            .find((item) => item.id === "remote")?.title
        ).toBe("Newer manual title from server")
      )
      staleDirectory([
        { threadId: "remote", title: "Older native title", kgID: "" },
      ])
      flush()
      expect(
        threads()
          .sessions()
          .find((item) => item.id === "remote")?.title
      ).toBe("Newer manual title from server")
    }
  )

  it("does not publish a held manual rename into a graph returned to after an A to B to A switch", async () => {
    const threads = renderThreadProvider(() => true)
    threads().registerThreadMetadata(makeSession("remote"))
    let finish!: (value: unknown) => void
    threadMocks.fetchWithDittoHeaders.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const rename = threads().updateThread("remote", {
      title: "Old graph rename",
    })
    threadMocks.activeKgID.mockReturnValue("other")
    threadMocks.resetGraphState()
    threadMocks.activeKgID.mockReturnValue("")
    threads().registerThreadMetadata({
      ...makeSession("remote"),
      title: "New title after return",
    })
    finish({ ok: true })
    await rename
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "remote")?.title
    ).toBe("New title after return")
  })

  it("does not cancel a newer selected GET when an old graph rename finishes", async () => {
    const threads = renderThreadProvider(
      () => true,
      () => (
        <>
          <textarea aria-label="Returned graph draft" />
          <div data-testid="returned-reading-position" />
        </>
      )
    )
    threads().registerThreadMetadata(makeSession("remote"))
    let finish!: (value: unknown) => void
    threadMocks.fetchWithDittoHeaders.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const rename = threads().updateThread("remote", {
      title: "Old graph rename",
    })
    threadMocks.activeKgID.mockReturnValue("other")
    threadMocks.resetGraphState()
    threadMocks.activeKgID.mockReturnValue("")
    threads().registerThreadMetadata({
      ...makeSession("remote"),
      title: "New title after return",
    })
    const selected = deferSelectedItems("remote")
    threads().setActiveThreadId("remote")
    await waitFor(() => expect(selected).toHaveLength(1))
    const selectedSignal = threadMocks.fetchDittoAPIOrThrow.mock.calls.find(
      ([url]) =>
        typeof url === "function" && String(url()).includes("/items/remote")
    )?.[2]?.signal
    expect(selectedSignal).toBeDefined()
    const draft = screen.getByRole("textbox", {
      name: "Returned graph draft",
    }) as HTMLTextAreaElement
    const reading = screen.getByTestId("returned-reading-position")
    draft.value = "Keep this new graph draft"
    draft.focus()
    reading.scrollTop = 91
    finish({ ok: true })
    await rename
    expect(selectedSignal!.aborted).toBe(false)
    expect(screen.getByRole("textbox", { name: "Returned graph draft" })).toBe(
      draft
    )
    expect(draft.value).toBe("Keep this new graph draft")
    expect(document.activeElement).toBe(draft)
    expect(screen.getByTestId("returned-reading-position")).toBe(reading)
    expect(reading.scrollTop).toBe(91)
    expect(
      queryClient.getQueryState([
        "sessions",
        "",
        "user-1",
        "selected",
        "remote",
      ])?.isInvalidated
    ).toBe(true)
    expect(
      queryClient.getQueryState([
        "sessions",
        "",
        "user-1",
        "selected",
        "remote",
      ])?.fetchStatus
    ).toBe("fetching")
    selected[0]!({
      item: { ...makeSession("remote"), title: "New live metadata title" },
      agents: [],
    })
    await waitFor(() =>
      expect(
        threads()
          .sessions()
          .find((row) => row.id === "remote")?.title
      ).toBe("New live metadata title")
    )
    expect(draft.value).toBe("Keep this new graph draft")
    expect(document.activeElement).toBe(draft)
    expect(reading.scrollTop).toBe(91)
  })

  it("invalidates the captured sessions cache after an out-of-scope successful PATCH without refetching", async () => {
    const row = makeSession("remote")
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([row])],
      pageParams: [""],
    })
    const threads = renderThreadProvider(() => true)
    threads().registerThreadMetadata(row)
    let finish!: (value: unknown) => void
    threadMocks.fetchWithDittoHeaders.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const rename = threads().updateThread("remote", {
      title: "Saved in old graph",
    })
    threadMocks.activeKgID.mockReturnValue("other")
    threadMocks.resetGraphState()
    threads().registerThreadMetadata({ ...row, title: "Current graph title" })
    const requestsBefore = threadMocks.fetchDittoAPIOrThrow.mock.calls.length
    finish({ ok: true })
    await rename
    expect(queryClient.getQueryState(recentKey())?.isInvalidated).toBe(true)
    expect(queryClient.getQueryData(recentKey())).toMatchObject({
      pages: [{ items: [{ title: "Work" }] }],
    })
    flush()
    expect(
      threads()
        .sessions()
        .find((session) => session.id === "remote")?.title
    ).toBe("Current graph title")
    expect(threadMocks.fetchDittoAPIOrThrow.mock.calls.length).toBe(
      requestsBefore
    )
    threadMocks.activeKgID.mockReturnValue("")
  })

  it.each(["before", "during"])(
    "accepts fresh metadata when a failed rename overlaps a GET started %s the PATCH",
    async (timing) => {
      const selected = deferSelectedItems("remote")
      const threads = renderThreadProvider(() => true)
      threads().registerThreadMetadata(makeSession("remote"))
      if (timing === "before") {
        threads().setActiveThreadId("remote")
        await waitFor(() => expect(selected).toHaveLength(1))
      }
      let finish!: (value: unknown) => void
      threadMocks.fetchWithDittoHeaders.mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve
          })
      )
      const rename = threads().updateThread("remote", {
        title: "Failed local rename",
      })
      const rejected = expect(rename).rejects.toThrow("Failed to update thread")
      if (timing === "during") {
        threads().setActiveThreadId("remote")
        await waitFor(() => expect(selected).toHaveLength(1))
      }
      finish({ ok: false })
      await rejected
      selected[0]!({
        item: { ...makeSession("remote"), title: "Fresh server title" },
        agents: [],
      })
      await waitFor(() =>
        expect(
          threads()
            .sessions()
            .find((row) => row.id === "remote")?.title
        ).toBe("Fresh server title")
      )
    }
  )

  it("scopes memory-saving writes to the account and graph that captured them (DITTO-2395)", () => {
    // Connector session ids carry no user: the same chat can be loaded under
    // two accounts or graphs. A write captured in one scope must not land in
    // another, even for the same session id.
    const external = (memorySaving: boolean): Session => ({
      ...makeSession("external:telegram-ab12cd"),
      type: "external",
      metadata: { provider: "telegram" },
      memorySaving,
    })
    const saving = () =>
      threads()
        .sessions()
        .find((row) => row.id === "external:telegram-ab12cd")?.memorySaving
    const threads = renderThreadProvider(() => true)
    threads().registerThreadMetadata(external(true))

    const accountA = threads().captureThreadWriteScope()!
    expect(
      accountA.patch("external:telegram-ab12cd", { memorySaving: false })
    ).toBe(true)
    flush()
    expect(saving()).toBe(false)

    // Account switch: B loads the same session id with saving on.
    setAccountScopedStateVersion(1)
    flush()
    threads().registerThreadMetadata(external(true))
    expect(accountA.inScope()).toBe(false)
    expect(
      accountA.patch("external:telegram-ab12cd", { memorySaving: false })
    ).toBe(false)
    expect(
      accountA.patch("external:telegram-ab12cd", { memorySaving: undefined })
    ).toBe(false)
    flush()
    expect(saving()).toBe(true)

    // Graph switch within B.
    const graphOne = threads().captureThreadWriteScope()!
    threadMocks.activeKgID.mockReturnValue("other")
    expect(
      graphOne.patch("external:telegram-ab12cd", { memorySaving: false })
    ).toBe(false)
    threadMocks.activeKgID.mockReturnValue("")
    flush()
    expect(saving()).toBe(true)
  })

  it("isolates directory title updates by graph and account generation", () => {
    const threads = renderThreadProvider(() => true)
    threads().registerThreadMetadata(makeSession("remote"))
    const publish = threads().captureDirectoryTitleUpdate()
    publish([{ threadId: "remote", title: "Other graph", kgID: "other" }])
    flush()
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "remote")?.title
    ).toBe("Work")
    threadMocks.activeKgID.mockReturnValue("other")
    publish([{ threadId: "remote", title: "Wrong graph", kgID: "" }])
    threadMocks.resetGraphState()
    threadMocks.activeKgID.mockReturnValue("")
    threads().registerThreadMetadata({
      ...makeSession("remote"),
      title: "Returned graph",
    })
    publish([{ threadId: "remote", title: "Old graph generation", kgID: "" }])
    flush()
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "remote")?.title
    ).toBe("Returned graph")
    setAccountScopedStateVersion(1)
    flush()
    threads().registerThreadMetadata({
      ...makeSession("remote"),
      title: "Replacement account",
    })
    publish([{ threadId: "remote", title: "Old account", kgID: "" }])
    flush()
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "remote")?.title
    ).toBe("Replacement account")
  })

  it("loads only selected metadata until Recents is explicitly enabled, then disables the global lanes again", async () => {
    const [directoryOnly, setDirectoryOnly] = createSignal(true)
    const threads = renderThreadProvider(directoryOnly)
    const requested = () =>
      threadMocks.fetchDittoAPIOrThrow.mock.calls.map(([url]) =>
        typeof url === "function" ? String(url()) : String(url)
      )
    await waitFor(() =>
      expect(requested().some((url) => url.includes("/items/main"))).toBe(true)
    )
    flush()
    expect(requested().every((url) => url.includes("/items/"))).toBe(true)
    flush()
    expect(threads().isPending()).toBe(false)

    threads().setActiveThreadId("deep-linked-chat")
    flush()
    await waitFor(() =>
      expect(
        requested().some((url) => url.includes("/items/deep-linked-chat"))
      ).toBe(true)
    )
    setDirectoryOnly(false)
    flush()
    await waitFor(() =>
      expect(requested().some((url) => url.includes("limit=50"))).toBe(true)
    )
    await waitFor(() => expect(threads().isFetching()).toBe(false))
    setDirectoryOnly(true)
    flush()
    threadMocks.fetchDittoAPIOrThrow.mockClear()
    await queryClient.invalidateQueries({ queryKey: ["sessions"] })
    flush()
    expect(requested().every((url) => url.includes("/items/"))).toBe(true)
    flush()
    expect(threads().activeThreadId()).toBe("deep-linked-chat")
  })

  it("sends every sidebar lane as the account its path names, across an account switch (DITTO-2482)", async () => {
    const [account, setAccount] = createSignal({ uid: "user-1" })
    const previousUser = authMocks.user
    authMocks.user = account
    try {
      renderThreadProvider(() => false)
      /** [uid named by the path, uid of the principal the fetch was given]. */
      const principals = () =>
        threadMocks.fetchDittoAPIOrThrow.mock.calls.map(([url, , options]) => {
          const path = typeof url === "function" ? String(url()) : String(url)
          const named = /\/users\/([^/?]+)\//.exec(path)?.[1] ?? ""
          const given = (options as { user?: { uid?: string } } | undefined)
            ?.user?.uid
          return [named, given ?? "(none)"] as const
        })
      const lanes = ["/counts", "/unread", "limit=50", "/items/"]
      const requestedFor = (uid: string) =>
        threadMocks.fetchDittoAPIOrThrow.mock.calls
          .map(([url]) =>
            typeof url === "function" ? String(url()) : String(url)
          )
          .filter((url) => url.includes(`/users/${uid}/`))
      await waitFor(() =>
        expect(
          lanes.every((lane) =>
            requestedFor("user-1").some((url) => url.includes(lane))
          )
        ).toBe(true)
      )

      setAccount({ uid: "user-2" })
      setAccountScopedStateVersion(1)
      flush()
      await waitFor(() =>
        expect(
          lanes.every((lane) =>
            requestedFor("user-2").some((url) => url.includes(lane))
          )
        ).toBe(true)
      )

      const all = principals().filter(([named]) => named)
      expect(all.length).toBeGreaterThanOrEqual(lanes.length * 2)
      expect(all.filter(([named, given]) => named !== given)).toEqual([])
    } finally {
      authMocks.user = previousUser
    }
  })

  it("keeps unloaded-child lanes stale when optimistic messages touch the new child", async () => {
    const threads = renderThreadProvider(() => true)
    const keys = ["recent", "pinned", "search", "app-scoped"].map((lane) => [
      "sessions",
      "",
      "user-1",
      lane,
      "agent:planner",
      "",
    ])
    const data = {
      pages: [sidebarListResponse([makeSession("planner-main")])],
      pageParams: [""],
    }
    for (const key of keys)
      queryClient.setQueryData(key, data, { updatedAt: 1 })
    // First-send creation invalidates the collapsed agent's cached list.
    // Its optimistic prompt and response must not mark that old list fresh.
    await queryClient.invalidateQueries({
      queryKey: ["sessions"],
      refetchType: "none",
    })
    threads().registerThreadMetadata(makeSession("new-child"))
    threads().touchSession("new-child")

    for (const key of keys) {
      flush()
      expect(queryClient.getQueryState(key)).toMatchObject({
        dataUpdatedAt: 1,
        isInvalidated: true,
      })
      flush()
      expect(queryClient.getQueryData(key)).toEqual(data)
    }
  })

  it("moves an existing chat by message activity when a local send touches it", () => {
    const threads = renderThreadProvider()
    threads().registerThreadMetadata({
      ...makeSession("active-chat"),
      lastActivityAt: "2026-07-03T00:00:00.000Z",
    })

    flush()
    const before = Date.now()
    threads().touchSession("active-chat")
    flush()
    const touched = threads()
      .sessions()
      .find((row) => row.id === "active-chat")

    flush()
    expect(touched).toBeDefined()
    flush()
    expect(touched?.lastActivityAt).toBe(touched?.updatedAt)
    flush()
    expect(Date.parse(touched?.lastActivityAt ?? "")).toBeGreaterThanOrEqual(
      before
    )
  })

  it("publishes a successful rename to registered, selected and loaded scoped metadata without Recents", async () => {
    const row = {
      ...makeSession("child"),
      title: "New Thread",
      agentId: "planner",
      threadKind: "normal" as const,
    }
    const selectedKey = ["sessions", "", "user-1", "selected", row.id]
    const scopedKey = [
      "sessions",
      "",
      "user-1",
      "app-scoped",
      "agent:planner",
      "",
    ]
    const searchKey = ["sessions", "", "user-1", "search", "new"]
    const otherScopeKey = [
      "sessions",
      "other-space",
      "user-1",
      "app-scoped",
      "agent:planner",
      "",
    ]
    const lane = {
      pages: [sidebarListResponse([row], "next", { pinnedItems: [row] })],
      pageParams: [""],
    }
    for (const key of [scopedKey, searchKey, otherScopeKey, recentKey()])
      queryClient.setQueryData(key, lane)
    queryClient.setQueryData(selectedKey, { item: row, agents: [] })
    const threads = renderThreadProvider(() => true)
    threads().registerThreadMetadata(row)
    threads().setActiveThreadId(row.id)
    flush()
    await waitFor(() =>
      expect(
        threads()
          .sessions()
          .find((item) => item.id === row.id)?.title
      ).toBe("New Thread")
    )
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({ ok: true })

    await threads().updateThread(row.id, { title: "Launch readiness" })

    flush()
    expect(
      threads()
        .sessions()
        .find((item) => item.id === row.id)
    ).toMatchObject({ ...row, title: "Launch readiness" })
    for (const key of [scopedKey, searchKey, recentKey()]) {
      flush()
      expect(queryClient.getQueryData(key)).toMatchObject({
        pages: [
          {
            items: [{ ...row, title: "Launch readiness" }],
            pinned: { items: [{ ...row, title: "Launch readiness" }] },
            nextCursor: "next",
          },
        ],
        pageParams: [""],
      })
    }
    flush()
    expect(queryClient.getQueryData(selectedKey)).toMatchObject({
      item: { ...row, title: "Launch readiness" },
    })
    flush()
    expect(queryClient.getQueryData(otherScopeKey)).toEqual(lane)
    queryClient.removeQueries({ queryKey: selectedKey, exact: true })
    queryClient.removeQueries({ queryKey: recentKey(), exact: true })
    flush()
    expect(
      threads()
        .sessions()
        .find((item) => item.id === row.id)?.title
    ).toBe("Launch readiness")
    const urls = threadMocks.fetchDittoAPIOrThrow.mock.calls.map(([url]) =>
      typeof url === "function" ? String(url()) : String(url)
    )
    flush()
    expect(urls.every((url) => url.includes("/items/"))).toBe(true)
  })

  it("retains the registered title on a failed rename", async () => {
    const threads = renderThreadProvider(() => true)
    threads().registerThreadMetadata(makeSession("child"))
    threads().setActiveThreadId("child")
    flush()
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({ ok: false })
    await expect(
      threads().updateThread("child", { title: "Not saved" })
    ).rejects.toThrow("Failed to update thread")
    flush()
    expect(
      threads()
        .sessions()
        .find((item) => item.id === "child")?.title
    ).toBe("Work")
  })

  it("refreshes only the selected registered item's server title on directory invalidation", async () => {
    const row = {
      ...makeSession("child"),
      title: "New Thread",
      agentId: "planner",
      threadKind: "normal" as const,
    }
    let title = row.title
    const urls: string[] = []
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(async (urlFactory) => {
      const url =
        typeof urlFactory === "function"
          ? String(urlFactory())
          : String(urlFactory)
      urls.push(url)
      return {
        item: url.includes("/items/child")
          ? { ...row, title, readToken: title, unread: true, unreadMessages: 1 }
          : makeSession("main"),
        agents: [],
      }
    })
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([row])],
      pageParams: [""],
    })
    const threads = renderThreadProvider(() => true)
    threads().registerThreadMetadata(row)
    threads().setActiveThreadId(row.id)
    flush()
    await waitFor(() =>
      expect(
        threads()
          .sessions()
          .find((item) => item.id === row.id)?.title
      ).toBe("New Thread")
    )
    await waitFor(() =>
      expect(
        queryClient.getQueryData(["sessions", "", "user-1", "selected", row.id])
      ).toMatchObject({ item: { title: "New Thread" } })
    )
    title = "QA ready confirmation"
    await queryClient.invalidateQueries({
      queryKey: ["sessions", "", "user-1"],
    })
    await waitFor(() =>
      expect(
        threads()
          .sessions()
          .find((item) => item.id === row.id)?.title
      ).toBe(title)
    )
    flush()
    expect(threads().selectedReadState()).toMatchObject({
      sessionId: row.id,
      readToken: title,
      unread: true,
    })
    flush()
    expect(urls.every((url) => url.includes("/items/"))).toBe(true)
    flush()
    expect(urls.some((url) => url.includes("/items/child"))).toBe(true)
  })

  it("does not apply a delayed rename to a replacement account scope", async () => {
    const threads = renderThreadProvider(() => true)
    threads().registerThreadMetadata(makeSession("child"))
    let resolve!: (value: { ok: boolean }) => void
    threadMocks.fetchWithDittoHeaders.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done
        })
    )
    const saving = threads().updateThread("child", {
      title: "Old account title",
    })
    setAccountScopedStateVersion(1)
    flush()
    threads().registerThreadMetadata({
      ...makeSession("child"),
      title: "Current scope title",
    })
    resolve({ ok: true })
    await saving
    flush()
    expect(
      threads()
        .sessions()
        .find((item) => item.id === "child")?.title
    ).toBe("Current scope title")
  })

  it("re-reads a late terminal response that raced a newer lane frontier", async () => {
    const row = {
      ...makeSession("thread-1"),
      readToken: "old",
      unread: true,
      unreadMessages: 1,
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([row])],
      pageParams: [""],
    })
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")
    flush()
    await waitFor(() =>
      expect(threads().selectedReadState()?.readToken).toBe("old")
    )
    const resolvers = deferSelectedItems("thread-1")
    const refresh = threads().refreshSelectedThreadMetadata(
      "thread-1",
      "",
      "user-1"
    )
    await waitFor(() => expect(resolvers).toHaveLength(1))
    const newer = { ...row, readToken: "new", unread: false, unreadMessages: 0 }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([newer])],
      pageParams: [""],
    })
    resolvers[0]?.({ item: row, agents: [] })

    // The stale response is not applied, and not silently dropped either.
    await waitFor(() => expect(resolvers).toHaveLength(2))
    flush()
    expect(threads().selectedReadState()?.readToken).toBe("new")
    resolvers[1]?.({ item: newer, agents: [] })
    await refresh

    flush()
    expect(threads().selectedReadState()).toEqual({
      sessionId: "thread-1",
      readToken: "new",
      unread: false,
      unreadMessages: 0,
    })
    flush()
    expect(resolvers).toHaveLength(2)
  })

  it("keeps a same-token mark-read when an older metadata response lands after the ack", async () => {
    const row = {
      ...makeSession("thread-1"),
      readToken: "t1",
      unread: true,
      unreadMessages: 2,
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([row])],
      pageParams: [""],
    })
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: true,
      json: async () => ({ id: "thread-1", provider: "", marked: true }),
    })
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")
    flush()
    await waitFor(() =>
      expect(threads().selectedReadState()?.unread).toBe(true)
    )
    const resolvers = deferSelectedItems("thread-1")

    // The GET leaves before the ack and returns after it, carrying the same
    // token but the pre-ack unread state.
    const refresh = threads().refreshSelectedThreadMetadata(
      "thread-1",
      "",
      "user-1"
    )
    await waitFor(() => expect(resolvers).toHaveLength(1))
    await threads().acknowledgeSelectedThreadRead("thread-1")
    await waitFor(() =>
      expect(threads().selectedReadState()?.unread).toBe(false)
    )
    resolvers[0]?.({ item: { ...row, title: "Renamed" }, agents: [] })
    await refresh

    flush()
    expect(threads().selectedReadState()).toEqual({
      sessionId: "thread-1",
      readToken: "t1",
      unread: false,
      unreadMessages: 0,
    })
    // Other fields of the response still apply.
    flush()
    expect(
      threads()
        .sessions()
        .find((session) => session.id === "thread-1")?.title
    ).toBe("Renamed")
    flush()
    expect(resolvers).toHaveLength(1)
  })

  it("converges a stale local frontier onto a newer server frontier", async () => {
    const row = {
      ...makeSession("thread-1"),
      readToken: "stale",
      unread: false,
      unreadMessages: 0,
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([row])],
      pageParams: [""],
    })
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")
    flush()
    await waitFor(() =>
      expect(threads().selectedReadState()?.readToken).toBe("stale")
    )
    const resolvers = deferSelectedItems("thread-1")
    const serverItem = {
      ...row,
      readToken: "server-new",
      unread: true,
      unreadMessages: 1,
    }
    const refresh = threads().refreshSelectedThreadMetadata(
      "thread-1",
      "",
      "user-1"
    )
    await waitFor(() => expect(resolvers).toHaveLength(1))
    // A lagging lane refetch lands mid-request with yet another old token.
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([{ ...row, readToken: "stale-replica" }])],
      pageParams: [""],
    })
    resolvers[0]?.({ item: serverItem, agents: [] })
    await waitFor(() => expect(resolvers).toHaveLength(2))
    resolvers[1]?.({ item: serverItem, agents: [] })
    await refresh

    flush()
    expect(threads().selectedReadState()).toEqual({
      sessionId: "thread-1",
      readToken: "server-new",
      unread: true,
      unreadMessages: 1,
    })
  })

  it("bounds re-reads when every selected metadata response races a cache write", async () => {
    const row = { ...makeSession("thread-1"), readToken: "local-0" }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([row])],
      pageParams: [""],
    })
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")
    flush()
    await waitFor(() =>
      expect(threads().selectedReadState()?.readToken).toBe("local-0")
    )
    let itemCalls = 0
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (urlFactory: unknown) => {
        const url = String((urlFactory as () => string)())
        if (!url.includes("/items/thread-1")) return sidebarListResponse()
        itemCalls += 1
        queryClient.setQueryData(recentKey(), {
          pages: [
            sidebarListResponse([{ ...row, readToken: `local-${itemCalls}` }]),
          ],
          pageParams: [""],
        })
        return {
          item: { ...row, readToken: `server-${itemCalls}` },
          agents: [],
        }
      }
    )

    await threads().refreshSelectedThreadMetadata("thread-1", "", "user-1")

    flush()
    expect(itemCalls).toBe(3)
    flush()
    expect(threads().selectedReadState()?.readToken).toBe("local-3")
  })

  it("applies fetched metadata to its row after the selection moves on, but not across scopes", async () => {
    const [graph, setGraph] = createSignal<string | undefined>("")
    threadMocks.activeKgID.mockImplementation(graph)
    const row = { ...makeSession("thread-1"), readToken: "before" }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([row, makeSession("other")])],
      pageParams: [""],
    })
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")
    flush()
    await waitFor(() =>
      expect(threads().selectedReadState()?.readToken).toBe("before")
    )
    const resolvers = deferSelectedItems("thread-1")
    const tokenOf = () =>
      queryClient
        .getQueryData<{ pages: { items: Session[] }[] }>(recentKey())
        ?.pages[0]?.items.find((session) => session.id === "thread-1")
        ?.readToken

    const moved = threads().refreshSelectedThreadMetadata(
      "thread-1",
      "",
      "user-1"
    )
    await waitFor(() => expect(resolvers).toHaveLength(1))
    threads().setActiveThreadId("other")
    flush()
    resolvers[0]?.({ item: { ...row, readToken: "after" }, agents: [] })
    await moved
    flush()
    expect(tokenOf()).toBe("after")

    threads().setActiveThreadId("thread-1")
    flush()
    const switched = threads().refreshSelectedThreadMetadata(
      "thread-1",
      "",
      "user-1"
    )
    await waitFor(() => expect(resolvers).toHaveLength(2))
    setGraph("org-b")
    flush()
    resolvers[1]?.({ item: { ...row, readToken: "leaked" }, agents: [] })
    await switched
    flush()
    expect(tokenOf()).toBe("after")
    flush()
    expect(
      queryClient.getQueryData(["sessions", "org-b", "user-1", "recent", ""])
    ).toBeUndefined()
  })

  it("projects Main metadata even when no Main row is in recent or pinned", async () => {
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (factory: unknown) => {
        const url = String((factory as () => string)())
        if (url.includes("/items/main"))
          return {
            item: {
              ...makeSession("main"),
              readToken: "main-fresh",
              unread: true,
              unreadMessages: 1,
            },
            agents: [],
          }
        if (url.includes("/counts")) return sidebarCountsResponse()
        if (url.includes("/unread")) return sidebarUnreadResponse()
        return sidebarListResponse()
      }
    )
    const threads = renderThreadProvider()
    await waitFor(() =>
      expect(threads().selectedReadState()).toEqual({
        sessionId: "main",
        readToken: "main-fresh",
        unread: true,
        unreadMessages: 1,
      })
    )
    flush()
    expect(
      queryClient.getQueryData<{ pages: { items: Session[] }[] }>(recentKey())
        ?.pages[0].items
    ).toEqual([])
  })

  it("polls bounded sessions metadata unless a connected socket negotiated connector events", async () => {
    flush()
    expect(connectorSessionsRecoveryInterval(false, false)).toBe(
      CONNECTOR_SESSIONS_RECOVERY_POLL_MS
    )
    flush()
    expect(connectorSessionsRecoveryInterval(true, false)).toBe(
      CONNECTOR_SESSIONS_RECOVERY_POLL_MS
    )
    flush()
    expect(connectorSessionsRecoveryInterval(true, true)).toBe(false)

    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")
    flush()
    const refetchInterval = (lane: string, id = "") =>
      (
        queryClient.getQueryCache().find({
          queryKey: ["sessions", "", "user-1", lane, id],
          exact: true,
        })?.options as { refetchInterval?: number | false } | undefined
      )?.refetchInterval
    const polledLanes = ["recent", "unread", "counts"]
    const expectPolling = (interval: number | false) => {
      for (const lane of polledLanes) {
        flush()
        expect(refetchInterval(lane)).toBe(interval)
      }
      // Recovery never re-polls pinned pages or the selected item's read
      // token.
      flush()
      expect(refetchInterval("pinned")).toBeFalsy()
      flush()
      expect(refetchInterval("selected", "thread-1")).toBeFalsy()
    }

    await waitFor(() => expectPolling(CONNECTOR_SESSIONS_RECOVERY_POLL_MS))
    publishChatSocketConnected(true)
    await waitFor(() => expectPolling(CONNECTOR_SESSIONS_RECOVERY_POLL_MS))
    publishChatSocketCapabilities([CONNECTOR_MESSAGE_EVENTS_CAPABILITY])
    await waitFor(() => expectPolling(false))
    publishChatSocketConnected(false)
    await waitFor(() => expectPolling(CONNECTOR_SESSIONS_RECOVERY_POLL_MS))
    flush()
    expect(
      threadMocks.fetchDittoAPIOrThrow.mock.calls.some(([urlFactory]) => {
        const url =
          typeof urlFactory === "function"
            ? String(urlFactory())
            : String(urlFactory)
        return /\/sessions(?:\?|$)/.test(url)
      })
    ).toBe(false)
  })

  it("projects session titles when cache updates share a timestamp", async () => {
    const first = makeSession("thread-1")
    const updatedAt = Date.now()
    queryClient.setQueryData(
      recentKey(),
      { pages: [sidebarListResponse([first])], pageParams: [""] },
      { updatedAt }
    )
    const threads = renderThreadProvider()

    await waitFor(() => expect(threads().sessions()[0]?.title).toBe("Work"))

    queryClient.setQueryData(
      recentKey(),
      {
        pages: [sidebarListResponse([{ ...first, title: "Growth" }])],
        pageParams: [""],
      },
      { updatedAt }
    )
    await waitFor(() => expect(threads().sessions()[0]?.title).toBe("Growth"))
  })

  it("does not suspend a parent when the successful sessions query resets", async () => {
    const session = makeSession("thread-1")
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([session])],
      pageParams: [""],
    })
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      () => new Promise(() => {})
    )
    const Harness = () => {
      const threads = useThreads()
      return <p>{threads.sessions()[0]?.title ?? "No session"}</p>
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Loading fallback={<p>Suspended</p>}>
          <ThreadProvider>
            <Harness />
          </ThreadProvider>
        </Loading>
      </QueryClientProvider>
    ))

    flush()
    expect(screen.getByText("Work")).toBeInTheDocument()
    void queryClient.resetQueries({ queryKey: recentKey() })

    await waitFor(() => {
      flush()
      expect(screen.queryByText("Suspended")).toBeNull()
      flush()
      expect(screen.getByText("Work")).toBeInTheDocument()
    })
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([])],
      pageParams: [""],
    })
    await waitFor(() =>
      expect(screen.getByText("No session")).toBeInTheDocument()
    )
  })

  it("drops retained reset rows when the graph or account scope changes", async () => {
    const [graph, setGraph] = createSignal<string | undefined>("")
    threadMocks.activeKgID.mockImplementation(graph)
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      () => new Promise(() => {})
    )
    const pinned = { ...makeSession("pinned-1"), pinned: true }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([makeSession("thread-1")])],
      pageParams: [""],
    })
    queryClient.setQueryData(["sessions", "", "user-1", "pinned", ""], {
      pages: [sidebarListResponse([], "", { pinnedItems: [pinned] })],
      pageParams: [""],
    })
    const threads = renderThreadProvider()
    flush()
    expect(threads().sessions()).toHaveLength(2)
    void queryClient.resetQueries({ queryKey: recentKey() })
    void queryClient.resetQueries({
      queryKey: ["sessions", "", "user-1", "pinned", ""],
    })
    await waitFor(() =>
      expect(queryClient.getQueryData(recentKey())).toBeUndefined()
    )
    flush()
    expect(threads().sessions()).toHaveLength(2)
    setAccountScopedStateVersion(1)
    flush()
    await waitFor(() => expect(threads().sessions()).toHaveLength(0))
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([makeSession("thread-1")])],
      pageParams: [""],
    })
    await waitFor(() => expect(threads().sessions()).toHaveLength(1))
    setGraph("another-graph")
    flush()
    await waitFor(() => expect(threads().sessions()).toHaveLength(0))
    flush()
    expect(queryClient.getQueryState(recentKey("another-graph"))?.status).toBe(
      "pending"
    )
  })

  it("creates Search sessions with metadata and an idempotency key atomically", async () => {
    const created = {
      ...makeSession("search-card-1"),
      title: "Search",
      metadata: {
        searchCard: { version: 1 as const, state: "active" as const },
      },
    }
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: true,
      json: async () => created,
    })
    const release = beginSharedAgentsLoading()
    const threads = renderThreadProvider()

    await expect(
      threads().createThread({
        title: "Search",
        metadata: created.metadata,
        clientRequestID: "search-request-1",
      })
    ).resolves.toMatchObject(created)
    // Its own new chat: the first message waits for nobody's list.
    expect(isSharedOwnerPending("search-card-1")).toBe(false)
    release()

    const [, init] = threadMocks.fetchWithDittoHeaders.mock.calls[0] as [
      string,
      RequestInit,
    ]
    flush()
    expect(JSON.parse(String(init.body))).toEqual({
      title: "Search",
      thoughtTrainItems: [],
      metadata: created.metadata,
      clientRequestID: "search-request-1",
      allowedTools: [],
    })
  })

  it("clears selected and edited thread state when account-scoped state resets", async () => {
    const threads = renderThreadProvider()

    threads().setActiveThreadId("thread-1")
    flush()
    threads().setEditingSession(makeSession("thread-1"))

    flush()
    expect(threads().activeThreadId()).toBe("thread-1")
    flush()
    expect(threads().editingSession()?.id).toBe("thread-1")

    setAccountScopedStateVersion(1)
    flush()

    await waitFor(() => {
      flush()
      expect(threads().activeThreadId()).toBeNull()
      flush()
      expect(threads().editingSession()).toBeNull()
    })
  })

  it("keeps pagination explicit instead of auto-draining old metadata pages", async () => {
    const seenUrls: string[] = []
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (urlFactory: unknown) => {
        const url =
          typeof urlFactory === "function"
            ? String(urlFactory())
            : String(urlFactory)
        seenUrls.push(url)
        if (url.includes("/counts")) return sidebarCountsResponse()
        if (url.includes("/unread")) return sidebarUnreadResponse()
        return sidebarListResponse(
          [],
          url.includes("cursor=next") ? "" : "next"
        )
      }
    )
    const threads = renderThreadProvider()

    await waitFor(() =>
      expect(seenUrls.some((url) => url.includes("/chat-sidebar?"))).toBe(true)
    )
    await Promise.resolve()

    flush()
    expect(seenUrls.some((url) => url.includes("cursor=next"))).toBe(false)

    await waitFor(() => expect(threads().hasNextPage()).toBe(true))
    await threads().fetchNextPage()

    flush()
    expect(seenUrls.some((url) => url.includes("cursor=next"))).toBe(true)
  })

  it("requests no default standalone agent lane", async () => {
    const seenUrls: string[] = []
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (urlFactory: unknown) => {
        const url =
          typeof urlFactory === "function"
            ? String(urlFactory())
            : String(urlFactory)
        seenUrls.push(url)
        if (url.includes("/counts")) return sidebarCountsResponse()
        if (url.includes("/unread")) return sidebarUnreadResponse()
        return sidebarListResponse([], "", { agentNextCursor: "ignored" })
      }
    )
    const threads = renderThreadProvider()

    await waitFor(() =>
      expect(seenUrls.filter((url) => url.includes("/counts"))).toHaveLength(1)
    )
    await waitFor(() => expect(threads().isFetching()).toBe(false))
    const listUrls = seenUrls.filter((url) => url.includes("/chat-sidebar?"))
    // Recent and pinned only; the backend pages agents for search alone.
    flush()
    expect(listUrls).toHaveLength(2)
    flush()
    expect(listUrls.some((url) => /agent(Cursor|Limit)/.test(url))).toBe(false)
    flush()
    expect(
      queryClient.getQueryCache().find({
        queryKey: ["sessions", "", "user-1", "agents", ""],
      })
    ).toBeUndefined()
  })

  it("takes a thread the server retired out of the loaded lanes at once", async () => {
    // Moving a conversation back empties and retires the chat it was in. The
    // lanes are read from the cache, so the row has to leave the cache: waiting
    // for a refetch would keep it on screen, and for good while offline.
    const retired = makeSession("thread-retired")
    const kept = makeSession("thread-kept")
    const searchKey = ["sessions", "", "user-1", "search", "trip"]
    const otherScopeKey = [
      "sessions",
      "other-space",
      "user-1",
      "search",
      "trip",
    ]
    const lane = {
      pages: [
        sidebarListResponse([retired, kept], "next", {
          pinnedItems: [retired],
        }),
      ],
      pageParams: [""],
    }
    for (const key of [searchKey, otherScopeKey])
      queryClient.setQueryData(key, lane)
    const threads = renderThreadProvider()

    threads().forgetThread(retired.id)

    flush()
    expect(queryClient.getQueryData(searchKey)).toMatchObject({
      pages: [
        { items: [{ id: kept.id }], pinned: { items: [] }, nextCursor: "next" },
      ],
    })
    // Another workspace's lanes are not this one's to edit.
    flush()
    expect(queryClient.getQueryData(otherScopeKey)).toEqual(lane)
  })

  it("shows an edited agent's new name and description without waiting for a refetch (DITTO-4104)", async () => {
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: true,
      json: async () => ({}),
    })
    const directoryKey = ["sessions", "", "user-1", "agent-directory", ""]
    const agent = (id: string) => ({
      id,
      mainThreadId: `${id}-main`,
      name: "New Thread",
      kind: "chat",
      status: "active",
      pinned: false,
      metadata: { description: "Old", avatar: { color: "red", shape: "cat" } },
    })
    queryClient.setQueryData(directoryKey, {
      pages: [
        { ...sidebarListResponse(), agents: [agent("edited")] },
        { ...sidebarListResponse(), agents: [agent("other")] },
      ],
      pageParams: ["", "next"],
    })
    const agents = () =>
      queryClient
        .getQueryData<{
          pages: { agents: ReturnType<typeof agent>[] }[]
        }>(directoryKey)
        ?.pages.flatMap((page) => page.agents)
    const threads = renderThreadProvider()

    await threads().updateThread("edited-main", {
      title: "Trip planner",
      metadata: { description: "Plans trips" },
    })

    flush()
    expect(agents()).toEqual([
      {
        ...agent("edited"),
        name: "Trip planner",
        metadata: {
          description: "Plans trips",
          avatar: { color: "red", shape: "cat" },
        },
      },
      agent("other"),
    ])

    // A chat that is not an agent's main thread never renames the agent, and
    // the server ignores a blank title.
    await threads().updateThread("some-chat", { title: "Side chat" })
    await threads().updateThread("other-main", { title: "  " })
    flush()
    expect(agents()?.map((row) => row.name)).toEqual([
      "Trip planner",
      "New Thread",
    ])
  })

  it("deletes a thread in the Space it is given, not the open one (DITTO-5295)", async () => {
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({ ok: true })
    const threads = renderThreadProvider()
    await threads().deleteThread("one-main", { kgID: "app_work_user1" })
    const [url, init] = threadMocks.fetchWithDittoHeaders.mock.calls.at(-1)!
    expect(String(url)).toMatch(/\/sessions\/one-main\?kg=app_work_user1$/)
    expect(init).toMatchObject({ method: "DELETE" })
  })

  it.each([
    {
      action: "deleting",
      run: (threads: ThreadsContext) => threads.deleteThread("gone"),
      ids: ["kept"],
    },
    {
      action: "restoring",
      run: (threads: ThreadsContext) =>
        threads.updateThread("gone", { status: "active" }),
      ids: ["kept"],
    },
    {
      // The archived row's own data comes from the refetch.
      action: "archiving",
      run: (threads: ThreadsContext) =>
        threads.updateThread("new", { status: "archived", pinned: false }),
      ids: ["gone", "kept"],
    },
  ])(
    "refreshes the Archive list after $action an agent (DITTO-4242)",
    async ({ run, ids }) => {
      threadMocks.fetchWithDittoHeaders.mockResolvedValue({
        ok: true,
        json: async () => ({}),
      })
      // The key the Archive page's query ends up with: useDittoQuery appends
      // the uid after the graph.
      const archiveKey = ["sessions", "archived", "", "user-1"]
      const otherScopeKey = ["sessions", "archived", "other-space", "user-1"]
      const list = {
        items: [makeSession("gone"), makeSession("kept")],
        nextCursor: "",
      }
      queryClient.setQueryData(archiveKey, list)
      queryClient.setQueryData(otherScopeKey, list)
      const threads = renderThreadProvider()

      await run(threads())

      flush()
      expect(
        queryClient
          .getQueryData<typeof list>(archiveKey)
          ?.items.map((session) => session.id)
      ).toEqual(ids)
      expect(queryClient.getQueryState(archiveKey)?.isInvalidated).toBe(true)
      expect(queryClient.getQueryData(otherScopeKey)).toEqual(list)
      expect(queryClient.getQueryState(otherScopeKey)?.isInvalidated).toBe(
        false
      )
    }
  )

  it("remembers only successful local archives until restore or graph reset", async () => {
    const threads = renderThreadProvider()
    threadMocks.fetchWithDittoHeaders.mockResolvedValueOnce({ ok: false })
    await expect(
      threads().updateThread("filed", { status: "archived" })
    ).rejects.toThrow()
    expect(threads().isLocallyArchived("filed")).toBe(false)
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: true,
      json: async () => ({}),
    })
    await threads().updateThread("filed", { status: "archived" })
    expect(threads().isLocallyArchived("filed")).toBe(true)
    await threads().updateThread("filed", { status: "active" })
    expect(threads().isLocallyArchived("filed")).toBe(false)
    await threads().updateThread("filed", { status: "archived" })
    threadMocks.resetGraphState()
    flush()
    expect(threads().isLocallyArchived("filed")).toBe(false)
  })

  it("prunes a registered search row once it is deleted or archived", async () => {
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: true,
      json: async () => ({}),
    })
    const threads = renderThreadProvider()
    const ids = () =>
      threads()
        .sessions()
        .map((session) => session.id)
    threads().registerThreadMetadata(makeSession("old-deleted"))
    threads().registerThreadMetadata(makeSession("old-archived"))
    threads().registerThreadMetadata(makeSession("old-renamed"))
    await waitFor(() =>
      expect(ids()).toEqual(
        expect.arrayContaining(["old-deleted", "old-archived", "old-renamed"])
      )
    )

    await threads().deleteThread("old-deleted")
    await threads().updateThread("old-archived", {
      status: "archived",
      pinned: false,
    })
    await threads().updateThread("old-renamed", { title: "Renamed" })

    await waitFor(() => {
      flush()
      expect(ids()).not.toContain("old-deleted")
      flush()
      expect(ids()).not.toContain("old-archived")
    })
    flush()
    expect(ids()).toContain("old-renamed")
  })

  it("forgets an opened agent once it is deleted, archived or gone", async () => {
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: true,
      json: async () => ({}),
    })
    const threads = renderThreadProvider()
    const ids = () =>
      threads()
        .sidebarAgents()
        .map((agent) => agent.id)
    for (const id of ["deleted", "archived", "gone", "kept"]) {
      threads().registerThreadMetadata(makeSession(`${id}-main`), [
        {
          id,
          name: "Namesake",
          kind: "chat",
          mainThreadId: `${id}-main`,
          kgId: "",
          status: "active",
          pinned: false,
          threadCount: 1,
          lastActivityAt: null,
          metadata: {},
          connections: [],
        },
      ])
    }
    await waitFor(() => {
      flush()
      expect(ids()).toEqual(
        expect.arrayContaining(["deleted", "archived", "gone", "kept"])
      )
    })

    await threads().deleteThread("deleted-main")
    await threads().updateThread("archived-main", { status: "archived" })
    // Archived from its own menu, moved or merged: no chat is written.
    emitAgentsGone(["gone"])
    // A side chat is not its agent: deleting one keeps the agent.
    await threads().deleteThread("kept-side-chat")

    await waitFor(() => {
      flush()
      expect(ids()).toEqual(["kept"])
    })
  })

  it("says that an agent is back only once its chat is restored", async () => {
    const restored: string[] = []
    const stop = onAgentRestored((id) => restored.push(id))
    try {
      const threads = renderThreadProvider()
      threadMocks.fetchWithDittoHeaders.mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({}),
      })
      await expect(
        threads().updateThread("failed-main", { status: "active" })
      ).rejects.toThrow("Failed to update thread")
      threadMocks.fetchWithDittoHeaders.mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({}),
      })
      await threads().updateThread("gone-main", { status: "archived" })
      await threads().updateThread("renamed-main", { title: "New name" })
      await threads().updateThread("back-main", { status: "active" })
      expect(restored).toEqual(["back-main"])
    } finally {
      stop()
    }
  })

  it.each([
    {
      action: "delete",
      run: (threads: ThreadsContext) => threads.deleteThread("old-row"),
      error: "Failed to delete thread",
    },
    {
      action: "archive",
      run: (threads: ThreadsContext) =>
        threads.updateThread("old-row", { status: "archived", pinned: false }),
      error: "Failed to update thread",
    },
  ])(
    "keeps the row, selection and selected cache when $action fails",
    async ({ run, error }) => {
      threadMocks.fetchWithDittoHeaders.mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({}),
      })
      const row = makeSession("old-row")
      const selectedKey = ["sessions", "", "user-1", "selected", "old-row"]
      const threads = renderThreadProvider()
      threads().registerThreadMetadata(row)
      threads().setActiveThreadId("old-row")
      queryClient.setQueryData(selectedKey, { item: row, agents: [] })
      await waitFor(() =>
        expect(
          threads()
            .sessions()
            .map((session) => session.id)
        ).toContain("old-row")
      )
      const invalidate = vi.spyOn(queryClient, "invalidateQueries")

      await expect(run(threads())).rejects.toThrow(error)

      flush()
      expect(threads().activeThreadId()).toBe("old-row")
      flush()
      expect(
        threads()
          .sessions()
          .map((session) => session.id)
      ).toContain("old-row")
      flush()
      expect(queryClient.getQueryData(selectedKey)).toEqual({
        item: row,
        agents: [],
      })
      flush()
      expect(invalidate).not.toHaveBeenCalled()
    }
  )

  describe("selected item outside every loaded lane", () => {
    const other = { ...makeSession("other"), readToken: "other-token" }

    /** Serve selected items from a mutable table and record every item GET. */
    function serveSelectedItems(items: Map<string, Session>) {
      const itemUrls: string[] = []
      threadMocks.fetchDittoAPIOrThrow.mockImplementation(
        async (urlFactory: unknown) => {
          const url =
            typeof urlFactory === "function"
              ? String(urlFactory())
              : String(urlFactory)
          const id = /\/items\/([^/?]+)(?:\?|$)/.exec(url)?.[1]
          if (id) {
            itemUrls.push(url)
            const item = items.get(decodeURIComponent(id))
            if (!item) throw new Error(`Unexpected item request ${url}`)
            return { item, agents: [] }
          }
          if (url.includes("/counts")) return sidebarCountsResponse()
          if (url.includes("/unread")) return sidebarUnreadResponse()
          return sidebarListResponse([other])
        }
      )
      return (id: string) =>
        itemUrls.filter((url) => url.includes(`/items/${id}`)).length
    }

    it.each([
      { name: "Main", id: "main", select: null },
      { name: "a deep-linked chat", id: "deep-1", select: "deep-1" },
    ])(
      "refetches $name on return after a terminal invalidated it while away",
      async ({ id, select }) => {
        queryClient.setQueryData(recentKey(), {
          pages: [sidebarListResponse([other])],
          pageParams: [""],
        })
        const items = new Map<string, Session>([
          ["main", { ...makeSession("main"), readToken: "main-0" }],
          [id, { ...makeSession(id), readToken: `${id}-old`, unread: false }],
        ])
        const itemRequests = serveSelectedItems(items)
        const threads = renderThreadProvider()
        threads().setActiveThreadId(select)
        await waitFor(() =>
          expect(threads().selectedReadState()?.readToken).toBe(`${id}-old`)
        )
        flush()
        expect(itemRequests(id)).toBe(1)

        // Leaving and returning inside staleTime reuses the cached item.
        threads().setActiveThreadId("other")
        await waitFor(() =>
          expect(threads().selectedReadState()?.sessionId).toBe("other")
        )
        threads().setActiveThreadId(select)
        await waitFor(() =>
          expect(threads().selectedReadState()?.sessionId).toBe(id)
        )
        flush()
        expect(itemRequests(id)).toBe(1)

        // A reply lands while away: nothing observes the key, so no GET yet.
        threads().setActiveThreadId("other")
        await waitFor(() =>
          expect(threads().selectedReadState()?.sessionId).toBe("other")
        )
        items.set(id, {
          ...makeSession(id),
          readToken: `${id}-new`,
          unread: true,
          unreadMessages: 1,
        })
        await threads().refreshSelectedThreadMetadata(id, "", "user-1")
        flush()
        expect(itemRequests(id)).toBe(1)

        threads().setActiveThreadId(select)
        await waitFor(() =>
          expect(threads().selectedReadState()).toEqual({
            sessionId: id,
            readToken: `${id}-new`,
            unread: true,
            unreadMessages: 1,
          })
        )
        flush()
        expect(itemRequests(id)).toBe(2)
        // A row in a loaded lane never runs its own selected-item query.
        flush()
        expect(itemRequests("other")).toBe(0)
      }
    )
  })

  it("refreshes only the open row's read frontier after a reply lands", async () => {
    const selected = {
      ...makeSession("thread-1"),
      unread: false,
      unreadMessages: 0,
      readToken: "before-reply",
    }
    const other = { ...makeSession("other"), readToken: "other-token" }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([selected, other])],
      pageParams: [""],
    })
    const seenUrls: string[] = []
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (urlFactory: unknown) => {
        const url =
          typeof urlFactory === "function"
            ? String(urlFactory())
            : String(urlFactory)
        seenUrls.push(url)
        if (url.includes("/items/thread-1")) {
          return {
            item: {
              ...selected,
              unread: true,
              unreadMessages: 1,
              readToken: "after-reply",
            },
            agents: [],
          }
        }
        if (url.includes("/counts")) return sidebarCountsResponse()
        if (url.includes("/unread")) return sidebarUnreadResponse()
        return sidebarListResponse()
      }
    )
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: true,
      json: async () => ({ id: "thread-1", provider: "ditto", marked: true }),
    })
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")
    flush()
    await waitFor(() =>
      expect(threads().selectedReadState()?.readToken).toBe("before-reply")
    )
    await waitFor(() => expect(threads().isFetching()).toBe(false))
    seenUrls.length = 0

    // A terminal burst coalesces to one item request.
    await Promise.all([
      threads().refreshSelectedThreadMetadata("thread-1", "", "user-1"),
      threads().refreshSelectedThreadMetadata("thread-1", "", "user-1"),
    ])

    flush()
    expect(seenUrls).toEqual([
      "/api/v3/users/user-1/chat-sidebar/items/thread-1",
    ])
    await waitFor(() =>
      expect(threads().selectedReadState()).toEqual({
        sessionId: "thread-1",
        readToken: "after-reply",
        unread: true,
        unreadMessages: 1,
      })
    )
    flush()
    expect(
      threads()
        .sessions()
        .find((session) => session.id === "other")?.readToken
    ).toBe("other-token")

    // The fresh frontier is what gets acknowledged.
    await threads().acknowledgeSelectedThreadRead("thread-1")
    flush()
    expect(threadMocks.fetchWithDittoHeaders).toHaveBeenCalledWith(
      "https://preview-api.example/api/v3/users/user-1/chat-sidebar/items/thread-1/read",
      expect.objectContaining({
        body: JSON.stringify({ readToken: "after-reply" }),
      })
    )

    // Once the user moved on, a late terminal fetches nothing.
    threads().setActiveThreadId("other")
    flush()
    seenUrls.length = 0
    await threads().refreshSelectedThreadMetadata("thread-1", "", "user-1")
    flush()
    expect(seenUrls.some((url) => url.includes("/items/"))).toBe(false)
  })

  it("registers server search metadata so an unloaded selection is visible locally", async () => {
    const old = makeSession("old-thread")
    const threads = renderThreadProvider()

    flush()
    expect(
      threads()
        .sessions()
        .some((session) => session.id === old.id)
    ).toBe(false)

    threads().registerThreadMetadata(old)

    await waitFor(() =>
      expect(
        threads()
          .sessions()
          .some((session) => session.id === old.id)
      ).toBe(true)
    )
  })

  it("keeps an old selected search row available outside loaded sidebar pages", async () => {
    const old = {
      ...makeSession("old-aaliyah"),
      title: "Aaliyah Ledger Old Telegram",
      type: "external" as const,
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([makeSession("visible-thread")])],
      pageParams: [""],
    })
    const threads = renderThreadProvider()

    threads().registerThreadMetadata(old)
    threads().setActiveThreadId(old.id)
    flush()

    await waitFor(() => {
      flush()
      expect(threads().activeThreadId()).toBe(old.id)
      flush()
      expect(
        threads()
          .sessions()
          .some((session) => session.title === "Aaliyah Ledger Old Telegram")
      ).toBe(true)
    })
  })

  it("posts the selected read token exactly after selected content is acknowledged", async () => {
    const unread = {
      ...makeSession("thread-1"),
      metadata: { provider: "slack" },
      unread: true,
      unreadMessages: 2,
      readToken: "read-token-1",
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([unread])],
      pageParams: [""],
    })
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: true,
      json: async () => ({
        id: "thread-1",
        provider: "slack",
        marked: true,
        readAt: "2026-09-13T20:00:00.000Z",
      }),
    })
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")
    flush()

    await threads().acknowledgeSelectedThreadRead("thread-1")

    flush()
    expect(threadMocks.fetchWithDittoHeaders).toHaveBeenCalledWith(
      "https://preview-api.example/api/v3/users/user-1/chat-sidebar/items/thread-1/read?provider=slack",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ readToken: "read-token-1" }),
      })
    )
    const firstReadCall = threadMocks.fetchWithDittoHeaders.mock.calls[0]
    if (!firstReadCall) throw new Error("Missing mark-read request")
    flush()
    expect((firstReadCall[1] as RequestInit).body).not.toContain("readAt")
    await waitFor(() => {
      const session = threads()
        .sessions()
        .find((candidate) => candidate.id === "thread-1")
      flush()
      expect(session?.unread).toBe(false)
      flush()
      expect(session?.unreadMessages).toBe(0)
    })
  })

  describe("unread replies of the open chat (DITTO-5378)", () => {
    const agent = {
      id: "agent-1",
      kind: "chat",
      name: "Scout",
      mainThreadId: "thread-1",
      unreadChats: 1,
      unreadMessages: 1,
    } as ChatAgent
    const mainAgent = {
      ...agent,
      id: "main",
      kind: "main",
      mainThreadId: "main-row",
    } as ChatAgent
    const unreadRow = (
      id: string,
      agentId: string,
      unreadMessages = 1
    ): Session => ({
      ...makeSession(id),
      agentId,
      unread: true,
      unreadMessages,
    })
    const open = (
      threadId: string | null,
      unread: Session[] | null,
      nextCursor = ""
    ) => {
      queryClient.setQueryData(recentKey(), {
        pages: [
          sidebarListResponse([
            { ...makeSession("thread-1"), agentId: "agent-1" },
            { ...makeSession("side-1"), agentId: "agent-1" },
            { ...makeSession("thread-2"), agentId: "agent-2" },
          ]),
        ],
        pageParams: [""],
      })
      if (unread) {
        queryClient.setQueryData(unreadKey(), {
          pages: [sidebarUnreadResponse(unread, nextCursor)],
          pageParams: [""],
        })
      } else {
        threadMocks.fetchDittoAPIOrThrow.mockImplementation(
          () => new Promise(() => {})
        )
      }
      const threads = renderThreadProvider()
      if (threadId) threads().setActiveThreadId(threadId)
      flush()
      return (row: ChatAgent = agent) => {
        const shown = threads().withoutOpenChatUnread(row)
        return [shown.unreadChats, shown.unreadMessages]
      }
    }

    it("leaves out a reply in the open chat before any refresh names it", () => {
      // The agent's row landed first: the unread lane is still empty.
      expect(open("thread-1", [])()).toEqual([0, 0])
    })

    it("leaves out a reply in the open chat once the unread lane names it", () => {
      expect(open("thread-1", [unreadRow("thread-1", "agent-1")])()).toEqual([
        0, 0,
      ])
    })

    it("keeps the agent's unread replies in its other chats", () => {
      const shown = open("thread-1", [
        unreadRow("thread-1", "agent-1"),
        unreadRow("side-1", "agent-1", 2),
        unreadRow("thread-2", "agent-2", 5),
      ])
      expect(
        shown({ ...agent, unreadChats: 2, unreadMessages: 3 } as ChatAgent)
      ).toEqual([1, 2])
    })

    it("counts the agent's main chat while one of its other chats is open", () => {
      const shown = open("side-1", [unreadRow("thread-1", "agent-1")])
      expect(shown()).toEqual([1, 1])
    })

    it("keeps the unread replies of an agent whose chat isn't open", () => {
      expect(open("thread-2", [])()).toEqual([1, 1])
      cleanup()
      expect(open(null, [])()).toEqual([1, 1])
    })

    it("knows Ditto's open chat by either of its names", () => {
      const shown = open(null, [unreadRow("main-row", "main")])
      expect(shown(mainAgent)).toEqual([0, 0])
    })

    it("keeps the count while the tab is hidden", () => {
      const visibility = vi
        .spyOn(document, "visibilityState", "get")
        .mockReturnValue("hidden")
      try {
        expect(open("thread-1", [])()).toEqual([1, 1])
      } finally {
        visibility.mockRestore()
      }
    })

    it("keeps the count when the unread chats aren't all known", () => {
      expect(open("thread-1", null)()).toEqual([1, 1])
      cleanup()
      queryClient.clear()
      expect(open("thread-1", [], "more")()).toEqual([1, 1])
    })
  })

  it("does not acknowledge a token seen only in the background unread lane", async () => {
    const unread = {
      ...makeSession("thread-1"),
      unread: true,
      unreadMessages: 1,
      readToken: "unread-only-token",
    }
    queryClient.setQueryData(unreadKey(), {
      pages: [sidebarUnreadResponse([unread])],
      pageParams: [""],
    })
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")
    flush()

    await threads().acknowledgeSelectedThreadRead("thread-1")

    flush()
    expect(threadMocks.fetchWithDittoHeaders).not.toHaveBeenCalled()
  })

  it("acknowledges Main when the visible selected session is implicit", async () => {
    const main = {
      ...makeSession("main"),
      title: "Main Agent",
      unread: true,
      unreadMessages: 1,
      readToken: "main-read-token",
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([main])],
      pageParams: [""],
    })
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: true,
      json: async () => ({
        id: "main",
        provider: "ditto",
        marked: true,
        readAt: "2026-09-13T20:00:00.000Z",
      }),
    })
    const threads = renderThreadProvider()

    await threads().acknowledgeSelectedThreadRead("main")

    flush()
    expect(threadMocks.fetchWithDittoHeaders).toHaveBeenCalledWith(
      "https://preview-api.example/api/v3/users/user-1/chat-sidebar/items/main/read",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ readToken: "main-read-token" }),
      })
    )
    await waitFor(() =>
      expect(threads().selectedReadState()?.unread).toBe(false)
    )
  })

  it("updates selected read state when metadata arrives after the body", async () => {
    const threads = renderThreadProvider()
    threads().setActiveThreadId("late-thread")
    flush()

    flush()
    expect(threads().selectedReadState()).toBeNull()

    threads().registerThreadMetadata({
      ...makeSession("late-thread"),
      unread: true,
      unreadMessages: 1,
      readToken: "late-read-token",
    })

    await waitFor(() =>
      expect(threads().selectedReadState()).toEqual({
        sessionId: "late-thread",
        readToken: "late-read-token",
        unread: true,
        unreadMessages: 1,
      })
    )
  })

  it("preserves unread when newer activity changes the selected read token before mark completes", async () => {
    const unread = {
      ...makeSession("thread-1"),
      unread: true,
      unreadMessages: 1,
      readToken: "old-token",
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([unread])],
      pageParams: [""],
    })
    let resolveResponse!: (value: unknown) => void
    threadMocks.fetchWithDittoHeaders.mockReturnValue(
      new Promise((resolve) => {
        resolveResponse = resolve
      })
    )
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")
    flush()
    const mark = threads().acknowledgeSelectedThreadRead("thread-1")

    queryClient.setQueryData(recentKey(), {
      pages: [
        sidebarListResponse([
          { ...unread, unreadMessages: 2, readToken: "new-token" },
        ]),
      ],
      pageParams: [""],
    })
    await waitFor(() =>
      expect(
        threads()
          .sessions()
          .find((candidate) => candidate.id === "thread-1")?.readToken
      ).toBe("new-token")
    )
    threads().setActiveThreadId("other")
    flush()
    resolveResponse({
      ok: true,
      json: async () => ({
        id: "thread-1",
        provider: "",
        marked: true,
        readAt: "2026-09-13T20:00:00.000Z",
      }),
    })
    await mark

    const session = threads()
      .sessions()
      .find((candidate) => candidate.id === "thread-1")
    flush()
    expect(session?.unread).toBe(true)
    flush()
    expect(session?.unreadMessages).toBe(2)
    flush()
    expect(session?.readToken).toBe("new-token")
  })

  it("keeps a successful Slack read after switching to another chat", async () => {
    const unread = {
      ...makeSession("slack-dm"),
      type: "external",
      metadata: { provider: "slack" },
      unread: true,
      unreadMessages: 1,
      readToken: "slack-read-token",
    } as Session
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([unread, makeSession("other")])],
      pageParams: [""],
    })
    let resolveResponse!: (value: unknown) => void
    threadMocks.fetchWithDittoHeaders.mockReturnValue(
      new Promise((resolve) => {
        resolveResponse = resolve
      })
    )
    const threads = renderThreadProvider()
    threads().setActiveThreadId("slack-dm")
    flush()
    const mark = threads().acknowledgeSelectedThreadRead("slack-dm")
    threads().setActiveThreadId("other")
    flush()
    resolveResponse({
      ok: true,
      json: async () => ({
        id: "slack-dm",
        provider: "slack",
        marked: true,
        readAt: "2026-09-13T20:00:00.000Z",
        unreadMessages: 0,
      }),
    })
    await mark
    flush()
    expect(
      threads()
        .sessions()
        .find((session) => session.id === "slack-dm")?.unread
    ).toBe(false)
    threads().setActiveThreadId("slack-dm")
    flush()
    expect(threads().selectedReadState()?.unread).toBe(false)

    // A metadata GET launched before the POST may still report the old unread
    // bit with the same token. The durable local frontier must win that race.
    threadMocks.fetchDittoAPIOrThrow.mockResolvedValue({
      item: unread,
      agents: [],
    })
    await threads().refreshSelectedThreadMetadata("slack-dm", "", "user-1")
    flush()
    expect(threads().selectedReadState()?.unread).toBe(false)
  })

  it("applies the authoritative mark-read item instead of blindly clearing unread", async () => {
    const unread = {
      ...makeSession("thread-1"),
      unread: true,
      unreadMessages: 1,
      readToken: "old-token",
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([unread])],
      pageParams: [""],
    })
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: true,
      json: async () => ({
        id: "thread-1",
        provider: "ditto",
        marked: true,
        readAt: "2026-09-13T20:00:00.000Z",
        unreadMessages: 4,
        item: {
          id: "thread-1",
          kgID: "",
          type: "chat",
          title: "Work",
          status: "active",
          pinned: false,
          metadata: null,
          createdAt: "2026-07-03T00:00:00.000Z",
          updatedAt: "2026-07-03T00:01:00.000Z",
          unread: true,
          unreadMessages: 4,
          readToken: "new-server-token",
        },
      }),
    })
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")
    flush()

    await threads().acknowledgeSelectedThreadRead("thread-1")

    const session = threads()
      .sessions()
      .find((candidate) => candidate.id === "thread-1")
    flush()
    expect(session?.unread).toBe(true)
    flush()
    expect(session?.unreadMessages).toBe(4)
    flush()
    expect(session?.readToken).toBe("new-server-token")
  })

  it("does not apply a stale authoritative item after cached token advances", async () => {
    const unread = {
      ...makeSession("thread-1"),
      unread: true,
      unreadMessages: 1,
      readToken: "old-token",
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([unread])],
      pageParams: [""],
    })
    let resolveResponse!: (value: unknown) => void
    threadMocks.fetchWithDittoHeaders.mockReturnValue(
      new Promise((resolve) => {
        resolveResponse = resolve
      })
    )
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")
    flush()
    const mark = threads().acknowledgeSelectedThreadRead(
      "thread-1",
      "old-token"
    )

    queryClient.setQueryData(recentKey(), {
      pages: [
        sidebarListResponse([
          { ...unread, unreadMessages: 3, readToken: "new-token" },
        ]),
      ],
      pageParams: [""],
    })
    await waitFor(() =>
      expect(
        threads()
          .sessions()
          .find((candidate) => candidate.id === "thread-1")?.readToken
      ).toBe("new-token")
    )
    resolveResponse({
      ok: true,
      json: async () => ({
        id: "thread-1",
        provider: "ditto",
        marked: true,
        readAt: "2026-09-13T20:00:00.000Z",
        item: {
          id: "thread-1",
          kgID: "",
          type: "chat",
          title: "Stale server item",
          status: "active",
          pinned: false,
          metadata: null,
          createdAt: "2026-07-03T00:00:00.000Z",
          updatedAt: "2026-07-03T00:01:00.000Z",
          unread: false,
          unreadMessages: 0,
          readToken: "old-token",
        },
      }),
    })
    await mark

    const session = threads()
      .sessions()
      .find((candidate) => candidate.id === "thread-1")
    flush()
    expect(session?.title).toBe("Work")
    flush()
    expect(session?.unread).toBe(true)
    flush()
    expect(session?.unreadMessages).toBe(3)
    flush()
    expect(session?.readToken).toBe("new-token")
  })

  it("leaves unread intact when selected mark-read fails", async () => {
    const unread = {
      ...makeSession("thread-1"),
      unread: true,
      unreadMessages: 1,
      readToken: "read-token-1",
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([unread])],
      pageParams: [""],
    })
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: false,
      json: async () => ({}),
    })
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")
    flush()

    await expect(
      threads().acknowledgeSelectedThreadRead("thread-1")
    ).rejects.toThrow("Failed to mark thread read")

    const session = threads()
      .sessions()
      .find((candidate) => candidate.id === "thread-1")
    flush()
    expect(session?.unread).toBe(true)
    flush()
    expect(session?.unreadMessages).toBe(1)
  })

  it("does not let an old graph mark-read response update the current scope cache", async () => {
    const unread = {
      ...makeSession("thread-1"),
      unread: true,
      unreadMessages: 1,
      readToken: "read-token-1",
    }
    threadMocks.activeKgID.mockReturnValue("org-a")
    queryClient.setQueryData(recentKey("org-a"), {
      pages: [sidebarListResponse([unread])],
      pageParams: [""],
    })
    let resolveResponse!: (value: unknown) => void
    threadMocks.fetchWithDittoHeaders.mockReturnValue(
      new Promise((resolve) => {
        resolveResponse = resolve
      })
    )
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")
    flush()
    const mark = threads().acknowledgeSelectedThreadRead("thread-1")

    threadMocks.activeKgID.mockReturnValue("org-b")
    queryClient.setQueryData(recentKey("org-b"), {
      pages: [sidebarListResponse([{ ...unread, readToken: "org-b-token" }])],
      pageParams: [""],
    })
    resolveResponse({
      ok: true,
      json: async () => ({
        id: "thread-1",
        provider: "",
        marked: true,
        readAt: "2026-09-13T20:00:00.000Z",
      }),
    })
    await mark

    const current = queryClient.getQueryData<{
      pages: ReturnType<typeof sidebarListResponse>[]
    }>(recentKey("org-b"))
    flush()
    expect(current?.pages[0]?.items[0]?.unread).toBe(true)
    flush()
    expect(current?.pages[0]?.items[0]?.readToken).toBe("org-b-token")
  })

  it("exposes already-cached directory identities without enabling Recents", async () => {
    const directoryKey = ["sessions", "", "user-1", "agent-directory", ""]
    const cached = {
      pages: [
        {
          ...sidebarListResponse(),
          agents: [
            {
              id: "research",
              mainThreadId: "research-main",
              name: "Research agent",
            },
          ],
        },
      ],
      pageParams: [""],
    }
    queryClient.setQueryData(directoryKey, cached)
    const threads = renderThreadProvider(() => true)
    flush()
    expect(
      threads()
        .sidebarAgents()
        .map((agent) => agent.name)
    ).toEqual(["Research agent"])
    flush()
    expect(threads().sessions()).toEqual([])
    queryClient.setQueryData(directoryKey, {
      ...cached,
      pages: [{ ...sidebarListResponse(), agents: [] }],
    })
    await waitFor(() => expect(threads().sidebarAgents()).toEqual([]))
    // The selected main chat metadata remains enabled; no list is fetched.
    flush()
    expect(threadMocks.fetchDittoAPIOrThrow).toHaveBeenCalledOnce()
    const request = threadMocks.fetchDittoAPIOrThrow.mock
      .calls[0][0] as () => string
    flush()
    expect(request()).toContain("/chat-sidebar/items/main")
  })

  it("debounces search and does not restart exhausted search lanes", async () => {
    const seenUrls: string[] = []
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (urlFactory: unknown) => {
        const url =
          typeof urlFactory === "function"
            ? String(urlFactory())
            : String(urlFactory)
        seenUrls.push(url)
        if (url.includes("pinnedCursor=pinned-final")) {
          return sidebarListResponse([], "", {
            pinnedNextCursor: "",
            agentNextCursor: "",
          })
        }
        if (url.includes("cursor=recent-next")) {
          return sidebarListResponse([], "", {
            pinnedNextCursor: "pinned-final",
            agentNextCursor: "",
          })
        }
        return sidebarListResponse([], "recent-next", {
          pinnedNextCursor: "pinned-next",
          agentNextCursor: "agent-next",
        })
      }
    )
    const [query, setQuery] = createSignal("")
    let search!: ReturnType<typeof useThreadSearch>
    const Harness = () => {
      search = useThreadSearch(query)
      return null
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    setQuery("Aaliyah")
    flush()
    flush()
    expect(seenUrls).toHaveLength(0)
    expect(search.settledQuery()).toBe("")
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS)
    vi.useRealTimers()
    expect(search.settledQuery()).toBe("Aaliyah")

    await waitFor(() => expect(search.hasNextPage()).toBe(true))
    await search.fetchNextPage()
    await waitFor(() => expect(search.hasNextPage()).toBe(true))
    await search.fetchNextPage()

    flush()
    expect(
      threadMocks.fetchDittoAPIOrThrow.mock.calls.map(
        ([, , options]) => options
      )
    ).toEqual(seenUrls.map(() => ({ expectedUserID: "user-1" })))
    expect(
      seenUrls.some(
        (url) =>
          url.includes("cursor=recent-next") &&
          url.includes("pinnedCursor=pinned-next") &&
          url.includes("agentCursor=agent-next")
      )
    ).toBe(true)
    const finalPage = seenUrls.find((url) =>
      url.includes("pinnedCursor=pinned-final")
    )
    flush()
    expect(finalPage).toBeDefined()
    const finalParams = new URL(finalPage!, "https://x.test").searchParams
    // Finished recent and agent lanes are neither restarted at full size nor
    // re-cursored: recent shrinks to one row, and the agent cursor is gone.
    flush()
    expect(finalParams.get("cursor")).toBeNull()
    flush()
    expect(finalParams.get("agentCursor")).toBeNull()
    flush()
    expect(finalParams.get("limit")).toBe("1")
    flush()
    expect(finalParams.get("pinnedLimit")).toBe("10")
  })

  it("browses and searches a bounded picker lane only while explicitly open, retaining rows through reset", async () => {
    const urls: string[] = []
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(async (factory) => {
      urls.push(String((factory as () => string)()))
      return sidebarListResponse([
        { ...makeSession("founder-ops"), title: "FounderOps" },
      ])
    })
    const [open, setOpen] = createSignal(false)
    const [query, setQuery] = createSignal("")
    let search!: ReturnType<typeof useThreadSearch>
    const Harness = () => {
      search = useThreadSearch(query, { enabled: open, includeEmpty: true })
      return (
        <span>
          {search
            .sessions()
            .map((session) => session.title)
            .join(",")}
        </span>
      )
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Loading fallback="Suspended">
          <Harness />
        </Loading>
      </QueryClientProvider>
    ))
    flush()
    expect(urls).toHaveLength(0)
    expect(search.isEnabled()).toBe(false)
    setOpen(true)
    flush()
    expect(search.isEnabled()).toBe(true)
    await screen.findByText("FounderOps")
    const params = new URL(urls[0], "https://example.test").searchParams
    flush()
    expect(params.get("limit")).toBe("50")
    flush()
    expect(params.get("pinnedLimit")).toBe("10")
    setQuery("Founder")
    flush()
    await waitFor(() =>
      expect(urls.some((url) => url.includes("q=founder"))).toBe(true)
    )
    await screen.findByText("FounderOps")
    let resolve!: (value: unknown) => void
    threadMocks.fetchDittoAPIOrThrow.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done
        })
    )
    const resetting = queryClient.resetQueries({
      queryKey: ["sessions", "", "user-1", "search", "founder"],
    })
    await waitFor(() => expect(resolve).toBeTypeOf("function"))
    flush()
    expect(screen.getByText("FounderOps")).toBeInTheDocument()
    flush()
    expect(screen.queryByText("Suspended")).not.toBeInTheDocument()
    resolve(sidebarListResponse())
    await resetting
    await waitFor(() =>
      expect(screen.queryByText("FounderOps")).not.toBeInTheDocument()
    )
    setOpen(false)
    flush()
    const count = urls.length
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    setQuery("another")
    flush()
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS)
    vi.useRealTimers()
    flush()
    expect(urls).toHaveLength(count)
  })

  it("still pages standalone agent search results when thread lanes are exhausted", async () => {
    const seenUrls: string[] = []
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (urlFactory: unknown) => {
        const url =
          typeof urlFactory === "function"
            ? String(urlFactory())
            : String(urlFactory)
        seenUrls.push(url)
        return sidebarListResponse([], "", {
          agentNextCursor: url.includes("agentCursor=agent-next")
            ? ""
            : "agent-next",
        })
      }
    )
    const [query, setQuery] = createSignal("")
    let search!: ReturnType<typeof useThreadSearch>
    const Harness = () => {
      search = useThreadSearch(query)
      return null
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    setQuery("agent")
    flush()
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS)
    vi.useRealTimers()

    await waitFor(() => expect(search.hasNextPage()).toBe(true))
    await search.fetchNextPage()
    await waitFor(() => expect(search.hasNextPage()).toBe(false))

    const agentPage = seenUrls.find((url) =>
      url.includes("agentCursor=agent-next")
    )
    flush()
    expect(agentPage).toBeDefined()
    const params = new URL(agentPage!, "https://x.test").searchParams
    flush()
    expect(params.get("cursor")).toBeNull()
    flush()
    expect(params.get("pinnedCursor")).toBeNull()
    flush()
    expect(params.get("limit")).toBe("1")
    flush()
    expect(params.get("pinnedLimit")).toBe("1")
    flush()
    expect(params.get("agentLimit")).toBeNull()
  })

  it("scopes agent mutations to the active company graph", async () => {
    const graphKgID = "app_omniaura-b6ea13_owner-1"
    threadMocks.activeKgID.mockReturnValue(graphKgID)
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: true,
      json: async () => makeSession("thread-1"),
    })
    const threads = renderThreadProvider()

    await threads().createThread({ title: "Marketing" })
    await threads().updateThread("thread-1", { title: "Growth" })
    await threads().deleteThread("thread-1")

    const expectedBase = "/api/v3/users/user-1/sessions"
    flush()
    expect(threadMocks.fetchWithDittoHeaders).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining(`${expectedBase}?kg=${graphKgID}`),
      expect.objectContaining({ method: "POST" })
    )
    flush()
    expect(threadMocks.fetchWithDittoHeaders).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining(`${expectedBase}/thread-1?kg=${graphKgID}`),
      expect.objectContaining({ method: "PATCH" })
    )
    flush()
    expect(threadMocks.fetchWithDittoHeaders).toHaveBeenNthCalledWith(
      3,
      expect.stringContaining(`${expectedBase}/thread-1?kg=${graphKgID}`),
      expect.objectContaining({ method: "DELETE" })
    )
  })

  it("reads a thread's stored metadata with keys the app doesn't know (DITTO-5182)", async () => {
    const metadata = { description: "Finds papers", manual_title: true }
    threadMocks.fetchWithDittoHeaders
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ...makeSession("thread-1"), metadata }),
      })
      .mockResolvedValueOnce({ ok: false, status: 503 })
    const threads = renderThreadProvider()

    expect(await threads().readThreadMetadata("thread-1")).toEqual(metadata)
    await expect(threads().readThreadMetadata("thread-1")).rejects.toThrow()
  })

  // Creating stores no description; it came back empty after a reload.
  it("saves a new agent's description after creating it, keeping its other metadata (DITTO-4168)", async () => {
    threadMocks.fetchWithDittoHeaders.mockImplementation(async () => ({
      ok: true,
      json: async () => ({
        ...makeSession("thread-1"),
        metadata: { thought_train_id: 7 },
      }),
    }))
    const threads = renderThreadProvider()

    const session = await threads().createThread({
      title: "Research",
      metadata: { description: "Finds papers" },
    })

    const [url, init] = threadMocks.fetchWithDittoHeaders.mock.calls[1]!
    expect(url).toContain("/api/v3/users/user-1/sessions/thread-1")
    expect(init.method).toBe("PATCH")
    expect(JSON.parse(init.body)).toEqual({
      metadata: { thought_train_id: 7, description: "Finds papers" },
    })
    expect(session.metadata?.description).toBe("Finds papers")
  })

  it("keeps the new agent and says so when its description can't be saved", async () => {
    const toastError = vi.spyOn(toast, "error").mockReturnValue("")
    threadMocks.fetchWithDittoHeaders
      .mockResolvedValueOnce({
        ok: true,
        json: async () => makeSession("thread-1"),
      })
      .mockRejectedValueOnce(new Error("offline"))
    const threads = renderThreadProvider()

    const session = await threads().createThread({
      title: "Research",
      metadata: { description: "Finds papers" },
    })
    expect(session.id).toBe("thread-1")
    expect(session.metadata?.description).toBeUndefined()
    expect(toastError).toHaveBeenCalledWith(
      "The description wasn't saved. Add it again from Edit agent."
    )
  })

  it("gives up on a creation that never answers and looks for the agent (DITTO-4373)", async () => {
    const deadline = new AbortController()
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(deadline.signal)
    try {
      threadMocks.fetchWithDittoHeaders.mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_, reject) => {
            // Some browsers drop the reason and reject with an AbortError.
            init.signal?.addEventListener("abort", () =>
              reject(new DOMException("aborted", "AbortError"))
            )
          })
      )
      const threads = renderThreadProvider()
      const invalidate = vi.spyOn(queryClient, "invalidateQueries")
      const creation = threads().createThread({ title: "Slowpoke" })
      deadline.abort(new DOMException("signal timed out", "TimeoutError"))

      await expect(creation).rejects.toMatchObject({ name: "TimeoutError" })
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: ["sessions", "", "user-1", "recent", ""],
        exact: true,
      })
    } finally {
      timeout.mockRestore()
    }
  })

  it("opens the agent it made when the answer is lost (DITTO-5034)", async () => {
    const requestID = "0b0f2f0e-6d0f-4c0e-9d53-5a1f6f2fba8a"
    threadMocks.fetchWithDittoHeaders.mockImplementation(
      async (url: string, init: RequestInit) => {
        if (init.method === "POST") throw new TypeError("network lost")
        if (init.method === "PATCH") return { ok: true }
        expect(url).toContain(`/sessions/created-${requestID}`)
        return {
          ok: true,
          json: async () => ({
            ...makeSession(`created-${requestID}`),
            metadata: { thought_train_id: 7 },
          }),
        }
      }
    )
    const threads = renderThreadProvider()

    const session = await threads().createThread({
      title: "Research",
      clientRequestID: requestID,
      metadata: { description: "Finds papers" },
    })

    expect(session.id).toBe(`created-${requestID}`)
    expect(session.metadata).toMatchObject({
      thought_train_id: 7,
      description: "Finds papers",
    })
  })

  it("keeps a new agent when its placeholder is unregistered (DITTO-5034)", () => {
    const requestID = "0b0f2f0e-6d0f-4c0e-9d53-5a1f6f2fba8a"
    const placeholderId = `optimistic-agent:${requestID}`
    const agent = (id: string) => ({
      id,
      kind: "chat" as const,
      name: "Slowpoke",
      mainThreadId: id,
      kgId: "",
      status: "active",
      pinned: false,
      threadCount: 1,
      lastActivityAt: new Date("2026-12-31T12:00:00Z"),
      metadata: {},
      connections: [],
      unreadChats: 0,
      unreadMessages: 0,
    })
    const realId = `created-${requestID}`
    const threads = renderThreadProvider()

    threads().registerThreadMetadata(makeSession(placeholderId), [
      agent(placeholderId),
    ])
    threads().registerThreadMetadata(makeSession(realId), [agent(realId)])
    threads().unregisterThreadMetadata(placeholderId, placeholderId)
    flush()

    expect(
      threads()
        .sessions()
        .map(({ id }) => id)
    ).toContain(realId)
    expect(
      threads()
        .sidebarAgents()
        .map(({ id }) => id)
    ).toContain(realId)
  })

  it("doesn't look for an agent the server refused to make (DITTO-5034)", async () => {
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: false,
      status: 403,
    })
    const threads = renderThreadProvider()

    await expect(
      threads().createThread({
        title: "Research",
        clientRequestID: "0b0f2f0e-6d0f-4c0e-9d53-5a1f6f2fba8a",
      })
    ).rejects.toThrow("Failed to create thread")
    expect(threadMocks.fetchWithDittoHeaders).toHaveBeenCalledOnce()
  })

  it("performs no Personal Main reads or writes for an unresolved alias", async () => {
    threadMocks.activeKgID.mockReturnValue(undefined)
    const threads = renderThreadProvider()

    await Promise.resolve()
    flush()
    expect(threadMocks.fetchDittoAPIOrThrow).not.toHaveBeenCalled()
    await expect(
      threads().createThread({ title: "Must not leak" })
    ).rejects.toThrow("Workspace scope is not resolved")
    flush()
    expect(threadMocks.fetchWithDittoHeaders).not.toHaveBeenCalled()
  })

  it("fetches selected item metadata and clears agent unread when opening a registered synthetic agent thread", async () => {
    const romaneeAgent = {
      id: "romanee",
      kind: "chat" as const,
      name: "Romanee",
      mainThreadId: "romanee-main",
      kgId: "",
      status: "active",
      pinned: false,
      threadCount: 1,
      lastActivityAt: new Date("2026-11-24T12:00:00Z"),
      metadata: {},
      connections: [],
      unreadChats: 1,
      unreadMessages: 1,
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([makeSession("telegram-recent-1")])],
      pageParams: [""],
    })
    queryClient.setQueryData(
      ["sessions", "", "user-1", "agent-directory", ""],
      {
        pages: [
          {
            ...sidebarListResponse(),
            agents: [romaneeAgent],
          },
        ],
        pageParams: [""],
      }
    )
    const serverItem: Session = {
      ...makeSession("romanee-main"),
      title: "Romanee",
      agentId: "romanee",
      threadKind: "main",
      unread: true,
      unreadMessages: 1,
      readToken: "romanee-read-token-1",
    }
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (urlFactory: unknown) => {
        const url =
          typeof urlFactory === "function"
            ? String(urlFactory())
            : String(urlFactory)
        if (url.includes("/items/romanee-main")) {
          return { item: serverItem, agents: [romaneeAgent] }
        }
        if (url.includes("/counts")) return sidebarCountsResponse()
        if (url.includes("/unread")) return sidebarUnreadResponse()
        return sidebarListResponse([makeSession("telegram-recent-1")])
      }
    )
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: true,
      json: async () => ({
        id: "romanee-main",
        provider: "ditto",
        marked: true,
        readAt: "2026-11-24T12:01:00.000Z",
        unreadMessages: 0,
        item: {
          ...makeSession("romanee-main"),
          title: "Romanee",
          agentId: "romanee",
          threadKind: "main",
        },
      }),
    })

    const threads = renderThreadProvider()
    // Matches StudioRail/BotSidebar openBot: register synthetic placeholder, then open.
    threads().registerThreadMetadata(synthesizeAgentMainThread(romaneeAgent), [
      romaneeAgent,
    ])
    threads().setActiveThreadId("romanee-main")
    flush()

    await waitFor(() =>
      expect(threads().selectedReadState()).toEqual({
        sessionId: "romanee-main",
        readToken: "romanee-read-token-1",
        unread: true,
        unreadMessages: 1,
      })
    )

    await threads().acknowledgeSelectedThreadRead(
      "romanee-main",
      "romanee-read-token-1"
    )

    expect(threadMocks.fetchWithDittoHeaders).toHaveBeenCalledWith(
      "https://preview-api.example/api/v3/users/user-1/chat-sidebar/items/romanee-main/read",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ readToken: "romanee-read-token-1" }),
      })
    )
    const dir = queryClient.getQueryData<{
      pages: Array<{
        agents: Array<{
          id: string
          unreadChats?: number
          unreadMessages?: number
        }>
      }>
    }>(["sessions", "", "user-1", "agent-directory", ""])
    expect(dir?.pages[0]?.agents[0]).toMatchObject({
      id: "romanee",
      unreadChats: 0,
      unreadMessages: 0,
    })
  })

  it("refreshes a stale loaded-lane thread when its agent directory entry reports unread messages", async () => {
    const alphaAgent = {
      id: "alpha",
      kind: "chat" as const,
      name: "Alpha Research",
      mainThreadId: "alpha-main",
      kgId: "",
      status: "active",
      pinned: false,
      threadCount: 1,
      lastActivityAt: new Date("2026-11-24T12:00:00Z"),
      metadata: {},
      connections: [],
      unreadChats: 1,
      unreadMessages: 1,
    }
    const staleLaneRow: Session = {
      ...makeSession("alpha-main"),
      title: "Alpha Research",
      agentId: "alpha",
      threadKind: "main",
      unread: false,
      unreadMessages: 0,
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([staleLaneRow])],
      pageParams: [""],
    })
    queryClient.setQueryData(
      ["sessions", "", "user-1", "agent-directory", ""],
      {
        pages: [{ ...sidebarListResponse(), agents: [alphaAgent] }],
        pageParams: [""],
      }
    )
    let itemFetches = 0
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (urlFactory: unknown) => {
        const url =
          typeof urlFactory === "function"
            ? String(urlFactory())
            : String(urlFactory)
        if (url.includes("/items/alpha-main")) {
          itemFetches += 1
          return {
            item: {
              ...staleLaneRow,
              unread: true,
              unreadMessages: 1,
              readToken: "alpha-fresh-token",
            },
            agents: [alphaAgent],
          }
        }
        if (url.includes("/counts")) return sidebarCountsResponse()
        if (url.includes("/unread")) return sidebarUnreadResponse()
        return sidebarListResponse([staleLaneRow])
      }
    )

    const threads = renderThreadProvider()
    threads().setActiveThreadId("alpha-main")
    flush()

    await waitFor(() =>
      expect(threads().selectedReadState()).toEqual({
        sessionId: "alpha-main",
        readToken: "alpha-fresh-token",
        unread: true,
        unreadMessages: 1,
      })
    )
    expect(itemFetches).toBe(1)
  })

  it("refreshes a cached loaded-lane thread on return after a background turn completed while away", async () => {
    const alphaRow: Session = {
      ...makeSession("alpha-main"),
      agentId: "alpha",
      unread: false,
      unreadMessages: 0,
    }
    const otherRow: Session = {
      ...makeSession("other"),
      readToken: "other-token",
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([alphaRow, otherRow])],
      pageParams: [""],
    })
    let alphaItemFetches = 0
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (urlFactory: unknown) => {
        const url =
          typeof urlFactory === "function"
            ? String(urlFactory())
            : String(urlFactory)
        if (url.includes("/items/alpha-main")) {
          alphaItemFetches += 1
          return {
            item: {
              ...alphaRow,
              unread: true,
              unreadMessages: 1,
              readToken: "alpha-bg-token",
            },
            agents: [],
          }
        }
        if (url.includes("/counts")) return sidebarCountsResponse()
        if (url.includes("/unread")) return sidebarUnreadResponse()
        return sidebarListResponse([alphaRow, otherRow])
      }
    )

    const threads = renderThreadProvider()
    threads().setActiveThreadId("other")
    flush()
    await waitFor(() =>
      expect(threads().selectedReadState()?.sessionId).toBe("other")
    )

    // Background completion lands while viewing another chat: no fetch yet.
    await threads().refreshSelectedThreadMetadata("alpha-main", "", "user-1")
    flush()
    expect(alphaItemFetches).toBe(0)

    // Returning to the thread refreshes its stale lane metadata.
    threads().setActiveThreadId("alpha-main")
    flush()
    await waitFor(() =>
      expect(threads().selectedReadState()).toEqual({
        sessionId: "alpha-main",
        readToken: "alpha-bg-token",
        unread: true,
        unreadMessages: 1,
      })
    )
    expect(alphaItemFetches).toBe(1)
  })

  it("checks once without looping or clearing sibling unread when the opened main thread is already read", async () => {
    const alphaAgent = {
      id: "alpha",
      kind: "chat" as const,
      name: "Alpha Research",
      mainThreadId: "alpha-main",
      kgId: "",
      status: "active",
      pinned: false,
      threadCount: 2,
      lastActivityAt: new Date("2026-11-24T12:00:00Z"),
      metadata: {},
      connections: [],
      unreadChats: 1,
      unreadMessages: 1,
    }
    const readMainRow: Session = {
      ...makeSession("alpha-main"),
      title: "Alpha Research",
      agentId: "alpha",
      threadKind: "main",
      unread: false,
      unreadMessages: 0,
      readToken: "alpha-read-tok",
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([readMainRow])],
      pageParams: [""],
    })
    queryClient.setQueryData(
      ["sessions", "", "user-1", "agent-directory", ""],
      {
        pages: [{ ...sidebarListResponse(), agents: [alphaAgent] }],
        pageParams: [""],
      }
    )
    let itemFetches = 0
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (urlFactory: unknown) => {
        const url =
          typeof urlFactory === "function"
            ? String(urlFactory())
            : String(urlFactory)
        if (url.includes("/items/alpha-main")) {
          itemFetches += 1
          return { item: readMainRow, agents: [alphaAgent] }
        }
        if (url.includes("/counts")) return sidebarCountsResponse()
        if (url.includes("/unread")) return sidebarUnreadResponse()
        return sidebarListResponse([readMainRow])
      }
    )

    const threads = renderThreadProvider()
    threads().setActiveThreadId("alpha-main")
    flush()

    await waitFor(() => expect(itemFetches).toBe(1))
    // Drain microtasks and Solid flushes to ensure no follow-up loop fires.
    await Promise.resolve()
    await Promise.resolve()
    flush()
    await Promise.resolve()
    flush()

    expect(itemFetches).toBe(1)
    expect(threadMocks.fetchWithDittoHeaders).not.toHaveBeenCalled()
    const dir = queryClient.getQueryData<{
      pages: Array<{
        agents: Array<{
          id: string
          unreadChats?: number
          unreadMessages?: number
        }>
      }>
    }>(["sessions", "", "user-1", "agent-directory", ""])
    expect(dir?.pages[0]?.agents[0]).toMatchObject({
      id: "alpha",
      unreadChats: 1,
      unreadMessages: 1,
    })
  })

  it("retains the stale-lane marker after a failed metadata refresh and retries on return", async () => {
    const alphaRow: Session = {
      ...makeSession("alpha-main"),
      agentId: "alpha",
      unread: false,
      unreadMessages: 0,
    }
    const otherRow: Session = {
      ...makeSession("other"),
      readToken: "other-token",
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([alphaRow, otherRow])],
      pageParams: [""],
    })
    let alphaItemFetches = 0
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (urlFactory: unknown) => {
        const url =
          typeof urlFactory === "function"
            ? String(urlFactory())
            : String(urlFactory)
        if (url.includes("/items/alpha-main")) {
          alphaItemFetches += 1
          if (alphaItemFetches === 1) {
            throw new Error("Transient network failure")
          }
          return {
            item: {
              ...alphaRow,
              unread: true,
              unreadMessages: 1,
              readToken: "alpha-retry-token",
            },
            agents: [],
          }
        }
        if (url.includes("/counts")) return sidebarCountsResponse()
        if (url.includes("/unread")) return sidebarUnreadResponse()
        return sidebarListResponse([alphaRow, otherRow])
      }
    )

    const threads = renderThreadProvider()
    threads().setActiveThreadId("other")
    flush()
    await waitFor(() =>
      expect(threads().selectedReadState()?.sessionId).toBe("other")
    )

    // Background completion marks alpha-main stale while away.
    await threads().refreshSelectedThreadMetadata("alpha-main", "", "user-1")
    flush()
    expect(alphaItemFetches).toBe(0)

    // First return fails transiently; must not hot-loop and must retain marker.
    threads().setActiveThreadId("alpha-main")
    flush()
    await waitFor(() => expect(alphaItemFetches).toBe(1))
    // Drain the promise rejection chain so the effect restores the stale marker.
    await new Promise((resolve) => setTimeout(resolve, 0))
    flush()
    expect(alphaItemFetches).toBe(1)
    expect(threads().selectedReadState()).toBeNull()

    // Switching away and returning retries and picks up the unread token.
    threads().setActiveThreadId("other")
    flush()
    threads().setActiveThreadId("alpha-main")
    flush()
    await waitFor(() =>
      expect(threads().selectedReadState()).toEqual({
        sessionId: "alpha-main",
        readToken: "alpha-retry-token",
        unread: true,
        unreadMessages: 1,
      })
    )
    expect(alphaItemFetches).toBe(2)
  })

  it("decrements agent directory unread even when the selected row has unread=true with unreadMessages=0", async () => {
    const betaAgent = {
      id: "beta",
      kind: "chat" as const,
      name: "Beta Agent",
      mainThreadId: "beta-main",
      kgId: "",
      status: "active",
      pinned: false,
      threadCount: 1,
      lastActivityAt: new Date("2026-11-24T12:00:00Z"),
      metadata: {},
      connections: [],
      unreadChats: 1,
      unreadMessages: 1,
    }
    const betaRow: Session = {
      ...makeSession("beta-main"),
      title: "Beta Agent",
      agentId: "beta",
      threadKind: "main",
      unread: true,
      unreadMessages: 0,
      readToken: "beta-flag-token",
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([betaRow])],
      pageParams: [""],
    })
    queryClient.setQueryData(
      ["sessions", "", "user-1", "agent-directory", ""],
      {
        pages: [{ ...sidebarListResponse(), agents: [betaAgent] }],
        pageParams: [""],
      }
    )
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: true,
      json: async () => ({
        id: "beta-main",
        provider: "ditto",
        marked: true,
        readAt: "2026-11-24T12:01:00.000Z",
        unreadMessages: 0,
        item: { ...betaRow, unread: false, unreadMessages: 0 },
      }),
    })

    const threads = renderThreadProvider()
    threads().setActiveThreadId("beta-main")
    flush()

    await threads().acknowledgeSelectedThreadRead(
      "beta-main",
      "beta-flag-token"
    )

    const dir = queryClient.getQueryData<{
      pages: Array<{
        agents: Array<{
          id: string
          unreadChats?: number
          unreadMessages?: number
        }>
      }>
    }>(["sessions", "", "user-1", "agent-directory", ""])
    expect(dir?.pages[0]?.agents[0]).toMatchObject({
      id: "beta",
      unreadChats: 0,
      unreadMessages: 0,
    })
  })

  it("does not suppress unread reconciliation after a refresh exhausts readToken races without patching", async () => {
    const gammaAgent = {
      id: "gamma",
      kind: "chat" as const,
      name: "Gamma Agent",
      mainThreadId: "gamma-main",
      kgId: "",
      status: "active",
      pinned: false,
      threadCount: 1,
      lastActivityAt: new Date("2026-11-24T12:00:00Z"),
      metadata: {},
      connections: [],
      unreadChats: 1,
      unreadMessages: 1,
    }
    const gammaRow: Session = {
      ...makeSession("gamma-main"),
      title: "Gamma Agent",
      agentId: "gamma",
      threadKind: "main",
      unread: false,
      unreadMessages: 0,
      readToken: "gamma-tok-0",
    }
    const otherRow: Session = {
      ...makeSession("other"),
      readToken: "other-token",
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([gammaRow, otherRow])],
      pageParams: [""],
    })
    queryClient.setQueryData(
      ["sessions", "", "user-1", "agent-directory", ""],
      {
        pages: [{ ...sidebarListResponse(), agents: [gammaAgent] }],
        pageParams: [""],
      }
    )
    let gammaFetches = 0
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (urlFactory: unknown) => {
        const url =
          typeof urlFactory === "function"
            ? String(urlFactory())
            : String(urlFactory)
        if (url.includes("/items/gamma-main")) {
          gammaFetches += 1
          if (gammaFetches <= 3) {
            // Mutate cached readToken mid-flight so all 3 bounded attempts skip patching.
            queryClient.setQueryData(recentKey(), {
              pages: [
                sidebarListResponse([
                  { ...gammaRow, readToken: `gamma-race-${gammaFetches}` },
                  otherRow,
                ]),
              ],
              pageParams: [""],
            })
            return {
              item: {
                ...gammaRow,
                unread: true,
                unreadMessages: 1,
                readToken: `gamma-stale-${gammaFetches}`,
              },
              agents: [gammaAgent],
            }
          }
          return {
            item: {
              ...gammaRow,
              unread: true,
              unreadMessages: 1,
              readToken: "gamma-final-token",
            },
            agents: [gammaAgent],
          }
        }
        if (url.includes("/counts")) return sidebarCountsResponse()
        if (url.includes("/unread")) return sidebarUnreadResponse()
        return sidebarListResponse([gammaRow, otherRow])
      }
    )

    const threads = renderThreadProvider()
    threads().setActiveThreadId("gamma-main")
    flush()

    // First visit exhausts 3 bounded attempts without patching and enters
    // backoff instead of looping immediately.
    await waitFor(() => expect(gammaFetches).toBe(3))
    await new Promise((resolve) => setTimeout(resolve, 0))
    flush()
    expect(gammaFetches).toBe(3)
    expect(threads().selectedReadState()?.unread).toBe(false)

    // Switching away and returning clears backoff and retries reconciliation.
    threads().setActiveThreadId("other")
    flush()
    threads().setActiveThreadId("gamma-main")
    flush()
    await waitFor(() =>
      expect(threads().selectedReadState()).toEqual({
        sessionId: "gamma-main",
        readToken: "gamma-final-token",
        unread: true,
        unreadMessages: 1,
      })
    )
    expect(gammaFetches).toBe(4)
  })

  it("reconciles stale-lane and unread-directory state in a single GET and preserves the marker across directory cache removal", async () => {
    const deltaAgent = {
      id: "delta",
      kind: "chat" as const,
      name: "Delta Agent",
      mainThreadId: "delta-main",
      kgId: "",
      status: "active",
      pinned: false,
      threadCount: 2,
      lastActivityAt: new Date("2026-11-24T12:00:00Z"),
      metadata: {},
      connections: [],
      unreadChats: 1,
      unreadMessages: 1,
    }
    const deltaRow: Session = {
      ...makeSession("delta-main"),
      title: "Delta Agent",
      agentId: "delta",
      threadKind: "main",
      unread: false,
      unreadMessages: 0,
      readToken: "delta-read-tok",
    }
    const otherRow: Session = {
      ...makeSession("other"),
      readToken: "other-token",
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([deltaRow, otherRow])],
      pageParams: [""],
    })
    // Populate only a search-keyed agent directory entry (not the "" key).
    const searchDirKey = ["sessions", "", "user-1", "agent-directory", "delta"]
    queryClient.setQueryData(searchDirKey, {
      pages: [{ ...sidebarListResponse(), agents: [deltaAgent] }],
      pageParams: [""],
    })
    let deltaFetches = 0
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (urlFactory: unknown) => {
        const url =
          typeof urlFactory === "function"
            ? String(urlFactory())
            : String(urlFactory)
        if (url.includes("/items/delta-main")) {
          deltaFetches += 1
          return { item: deltaRow, agents: [deltaAgent] }
        }
        if (url.includes("/counts")) return sidebarCountsResponse()
        if (url.includes("/unread")) return sidebarUnreadResponse()
        return sidebarListResponse([deltaRow, otherRow])
      }
    )

    const threads = renderThreadProvider()
    threads().setActiveThreadId("other")
    flush()
    await waitFor(() =>
      expect(threads().selectedReadState()?.sessionId).toBe("other")
    )

    // Mark delta-main stale while away, then return: both stale-lane and
    // search-keyed agent-directory unread must settle in ONE GET.
    await threads().refreshSelectedThreadMetadata("delta-main", "", "user-1")
    threads().setActiveThreadId("delta-main")
    flush()

    await waitFor(() => expect(deltaFetches).toBe(1))
    await new Promise((resolve) => setTimeout(resolve, 0))
    flush()
    expect(deltaFetches).toBe(1)

    // Temporarily removing the directory cache and repopulating with the same
    // unread signature (even while an unrelated search query remains cached, or
    // when only activity timestamps change) must not trigger a redundant GET.
    queryClient.setQueryData(
      ["sessions", "", "user-1", "agent-directory", "unrelated"],
      {
        pages: [{ ...sidebarListResponse(), agents: [] }],
        pageParams: [""],
      }
    )
    queryClient.removeQueries({ queryKey: searchDirKey })
    flush()
    queryClient.setQueryData(searchDirKey, {
      pages: [
        {
          ...sidebarListResponse(),
          agents: [
            {
              ...deltaAgent,
              lastActivityAt: new Date("2026-11-24T12:05:00Z"),
            },
          ],
        },
      ],
      pageParams: [""],
    })
    flush()
    await new Promise((resolve) => setTimeout(resolve, 0))
    flush()
    expect(deltaFetches).toBe(1)
  })

  it("defers metadata reconciliation while the document is hidden and runs when it becomes visible", async () => {
    let visibility: DocumentVisibilityState = "hidden"
    const visibilitySpy = vi
      .spyOn(document, "visibilityState", "get")
      .mockImplementation(() => visibility)
    try {
      const hiddenAgent = {
        id: "epsilon",
        kind: "chat" as const,
        name: "Epsilon Agent",
        mainThreadId: "epsilon-main",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 1,
        lastActivityAt: new Date("2026-11-24T12:00:00Z"),
        metadata: {},
        connections: [],
        unreadChats: 1,
        unreadMessages: 1,
      }
      const epsilonRow: Session = {
        ...makeSession("epsilon-main"),
        title: "Epsilon Agent",
        agentId: "epsilon",
        threadKind: "main",
        unread: false,
        unreadMessages: 0,
      }
      queryClient.setQueryData(recentKey(), {
        pages: [sidebarListResponse([epsilonRow])],
        pageParams: [""],
      })
      queryClient.setQueryData(
        ["sessions", "", "user-1", "agent-directory", ""],
        {
          pages: [{ ...sidebarListResponse(), agents: [hiddenAgent] }],
          pageParams: [""],
        }
      )
      let epsilonFetches = 0
      threadMocks.fetchDittoAPIOrThrow.mockImplementation(
        async (urlFactory: unknown) => {
          const url =
            typeof urlFactory === "function"
              ? String(urlFactory())
              : String(urlFactory)
          if (url.includes("/items/epsilon-main")) {
            epsilonFetches += 1
            return {
              item: {
                ...epsilonRow,
                unread: true,
                unreadMessages: 1,
                readToken: "epsilon-visible-token",
              },
              agents: [hiddenAgent],
            }
          }
          if (url.includes("/counts")) return sidebarCountsResponse()
          if (url.includes("/unread")) return sidebarUnreadResponse()
          return sidebarListResponse([epsilonRow])
        }
      )

      const threads = renderThreadProvider()
      threads().setActiveThreadId("epsilon-main")
      flush()
      await new Promise((resolve) => setTimeout(resolve, 0))
      flush()
      expect(epsilonFetches).toBe(0)

      visibility = "visible"
      document.dispatchEvent(new Event("visibilitychange"))
      flush()

      await waitFor(() =>
        expect(threads().selectedReadState()).toEqual({
          sessionId: "epsilon-main",
          readToken: "epsilon-visible-token",
          unread: true,
          unreadMessages: 1,
        })
      )
      expect(epsilonFetches).toBe(1)
    } finally {
      visibilitySpy.mockRestore()
    }
  })

  it("retries failed reconciliation while staying on the open thread after the backoff delay", async () => {
    vi.useFakeTimers()
    try {
      const zetaAgent = {
        id: "zeta",
        kind: "chat" as const,
        name: "Zeta Agent",
        mainThreadId: "zeta-main",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 1,
        lastActivityAt: new Date("2026-11-24T12:00:00Z"),
        metadata: {},
        connections: [],
        unreadChats: 1,
        unreadMessages: 1,
      }
      const zetaRow: Session = {
        ...makeSession("zeta-main"),
        title: "Zeta Agent",
        agentId: "zeta",
        threadKind: "main",
        unread: false,
        unreadMessages: 0,
      }
      queryClient.setQueryData(recentKey(), {
        pages: [sidebarListResponse([zetaRow])],
        pageParams: [""],
      })
      queryClient.setQueryData(
        ["sessions", "", "user-1", "agent-directory", ""],
        {
          pages: [{ ...sidebarListResponse(), agents: [zetaAgent] }],
          pageParams: [""],
        }
      )
      let zetaFetches = 0
      threadMocks.fetchDittoAPIOrThrow.mockImplementation(
        async (urlFactory: unknown) => {
          const url =
            typeof urlFactory === "function"
              ? String(urlFactory())
              : String(urlFactory)
          if (url.includes("/items/zeta-main")) {
            zetaFetches += 1
            if (zetaFetches === 1) {
              throw new Error("Offline")
            }
            return {
              item: {
                ...zetaRow,
                unread: true,
                unreadMessages: 1,
                readToken: "zeta-recovered-token",
              },
              agents: [zetaAgent],
            }
          }
          if (url.includes("/counts")) return sidebarCountsResponse()
          if (url.includes("/unread")) return sidebarUnreadResponse()
          return sidebarListResponse([zetaRow])
        }
      )

      const threads = renderThreadProvider()
      threads().setActiveThreadId("zeta-main")
      flush()
      await vi.advanceTimersByTimeAsync(0)
      flush()
      expect(zetaFetches).toBe(1)
      expect(threads().selectedReadState()).toBeNull()

      // Staying on the thread (even if re-selected): bounded retry fires after
      // the 3s backoff delay.
      threads().setActiveThreadId("zeta-main")
      flush()
      await vi.advanceTimersByTimeAsync(3000)
      flush()
      expect(zetaFetches).toBe(2)
      expect(threads().selectedReadState()).toEqual({
        sessionId: "zeta-main",
        readToken: "zeta-recovered-token",
        unread: true,
        unreadMessages: 1,
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it("stops retrying reconciliation after a permanent 404/403 or after the retry budget is exhausted", async () => {
    vi.useFakeTimers()
    try {
      const etaAgent = {
        id: "eta",
        kind: "chat" as const,
        name: "Eta Agent",
        mainThreadId: "eta-main",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 1,
        lastActivityAt: new Date("2026-11-24T12:00:00Z"),
        metadata: {},
        connections: [],
        unreadChats: 1,
        unreadMessages: 1,
      }
      const etaRow: Session = {
        ...makeSession("eta-main"),
        title: "Eta Agent",
        agentId: "eta",
        threadKind: "main",
        unread: false,
        unreadMessages: 0,
      }
      const thetaAgent = {
        ...etaAgent,
        id: "theta",
        name: "Theta Agent",
        mainThreadId: "theta-main",
      }
      const thetaRow: Session = {
        ...makeSession("theta-main"),
        title: "Theta Agent",
        agentId: "theta",
        threadKind: "main",
        unread: false,
        unreadMessages: 0,
      }
      queryClient.setQueryData(recentKey(), {
        pages: [sidebarListResponse([etaRow, thetaRow])],
        pageParams: [""],
      })
      queryClient.setQueryData(
        ["sessions", "", "user-1", "agent-directory", ""],
        {
          pages: [{ ...sidebarListResponse(), agents: [etaAgent, thetaAgent] }],
          pageParams: [""],
        }
      )
      let etaFetches = 0
      let thetaFetches = 0
      threadMocks.fetchDittoAPIOrThrow.mockImplementation(
        async (urlFactory: unknown) => {
          const url =
            typeof urlFactory === "function"
              ? String(urlFactory())
              : String(urlFactory)
          if (url.includes("/items/eta-main")) {
            etaFetches += 1
            throw new DittoHTTPError(404, "Not found")
          }
          if (url.includes("/items/theta-main")) {
            thetaFetches += 1
            if (thetaFetches <= 3) {
              throw new Error("Transient 503")
            }
            return {
              item: {
                ...thetaRow,
                unread: true,
                unreadMessages: 2,
                readToken: "theta-new-unread-token",
              },
              agents: [{ ...thetaAgent, unreadMessages: 2 }],
            }
          }
          if (url.includes("/counts")) return sidebarCountsResponse()
          if (url.includes("/unread")) return sidebarUnreadResponse()
          return sidebarListResponse([etaRow, thetaRow])
        }
      )

      const threads = renderThreadProvider()
      // 404 is permanent: single attempt, no scheduled retry or cache-tick retry.
      threads().setActiveThreadId("eta-main")
      flush()
      await vi.advanceTimersByTimeAsync(10000)
      flush()
      queryClient.setQueryData(recentKey(), {
        pages: [sidebarListResponse([etaRow, thetaRow])],
        pageParams: [""],
      })
      await vi.advanceTimersByTimeAsync(0)
      flush()
      expect(etaFetches).toBe(1)

      // Transient error stops after 1 initial + 2 retries even on later cache ticks.
      threads().setActiveThreadId("theta-main")
      flush()
      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(3000)
      await vi.advanceTimersByTimeAsync(3000)
      await vi.advanceTimersByTimeAsync(10000)
      flush()
      expect(thetaFetches).toBe(3)
      queryClient.setQueryData(recentKey(), {
        pages: [sidebarListResponse([etaRow, thetaRow])],
        pageParams: [""],
      })
      await vi.advanceTimersByTimeAsync(0)
      flush()
      expect(thetaFetches).toBe(3)

      // A later unread signature change for the same selected row resets the
      // exhausted retry budget and reconciles the new condition.
      queryClient.setQueryData(
        ["sessions", "", "user-1", "agent-directory", ""],
        {
          pages: [
            {
              ...sidebarListResponse(),
              agents: [etaAgent, { ...thetaAgent, unreadMessages: 2 }],
            },
          ],
          pageParams: [""],
        }
      )
      flush()
      await vi.advanceTimersByTimeAsync(0)
      flush()
      expect(thetaFetches).toBe(4)
      expect(threads().selectedReadState()).toEqual({
        sessionId: "theta-main",
        readToken: "theta-new-unread-token",
        unread: true,
        unreadMessages: 2,
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it("retains retry state when a stale-lane refresh recomputes while in flight and then fails", async () => {
    vi.useFakeTimers()
    try {
      const iotaAgent = {
        id: "iota",
        kind: "chat" as const,
        name: "Iota Agent",
        mainThreadId: "iota-main",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 1,
        lastActivityAt: new Date("2026-11-24T12:00:00Z"),
        metadata: {},
        connections: [],
        unreadChats: 0,
        unreadMessages: 0,
      }
      const iotaRow: Session = {
        ...makeSession("iota-main"),
        title: "Iota Agent",
        agentId: "iota",
        threadKind: "main",
        unread: false,
        unreadMessages: 0,
      }
      const otherRow: Session = makeSession("other-main")
      queryClient.setQueryData(recentKey(), {
        pages: [sidebarListResponse([iotaRow, otherRow])],
        pageParams: [""],
      })
      queryClient.setQueryData(
        ["sessions", "", "user-1", "agent-directory", ""],
        {
          pages: [{ ...sidebarListResponse(), agents: [iotaAgent] }],
          pageParams: [""],
        }
      )
      let iotaFetches = 0
      let rejectFirst!: (error: Error) => void
      threadMocks.fetchDittoAPIOrThrow.mockImplementation(
        async (urlFactory: unknown) => {
          const url =
            typeof urlFactory === "function"
              ? String(urlFactory())
              : String(urlFactory)
          if (url.includes("/items/iota-main")) {
            iotaFetches += 1
            if (iotaFetches === 1) {
              return new Promise((_, reject) => {
                rejectFirst = reject
              })
            }
            return {
              item: {
                ...iotaRow,
                unread: true,
                unreadMessages: 1,
                readToken: "iota-stale-retry-token",
              },
              agents: [{ ...iotaAgent, unreadChats: 1, unreadMessages: 1 }],
            }
          }
          if (url.includes("/counts")) return sidebarCountsResponse()
          if (url.includes("/unread")) return sidebarUnreadResponse()
          return sidebarListResponse([iotaRow, otherRow])
        }
      )

      const threads = renderThreadProvider()
      threads().setActiveThreadId("other-main")
      flush()
      await threads().refreshSelectedThreadMetadata("iota-main", "", "user-1")

      // Return to iota-main: starts stale-lane refresh (token deleted, request in flight).
      threads().setActiveThreadId("iota-main")
      flush()
      expect(iotaFetches).toBe(1)

      // Trigger a reactive recompute while the stale-lane refresh is still in flight
      // and the agent directory still has no unread signature.
      queryClient.setQueryData(recentKey(), {
        pages: [sidebarListResponse([iotaRow, otherRow])],
        pageParams: [""],
      })
      flush()

      // First stale-lane request now fails; retry must still be scheduled and recover.
      rejectFirst(new Error("Transient 503"))
      await vi.advanceTimersByTimeAsync(0)
      flush()
      await vi.advanceTimersByTimeAsync(3000)
      flush()
      expect(iotaFetches).toBe(2)
      expect(threads().selectedReadState()).toEqual({
        sessionId: "iota-main",
        readToken: "iota-stale-retry-token",
        unread: true,
        unreadMessages: 1,
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it("updates pinned state optimistically before PATCH returns and confirms on success (DITTO-3142)", async () => {
    let finishPatch!: (res: { ok: boolean }) => void
    threadMocks.fetchWithDittoHeaders.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishPatch = resolve
        })
    )
    const threads = renderThreadProvider(() => true)
    threads().registerThreadMetadata({
      ...makeSession("pin-ok"),
      pinned: false,
    })
    flush()

    const pending = threads().updateThread("pin-ok", { pinned: true })
    // Painted immediately before the PATCH resolves.
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "pin-ok")?.pinned
    ).toBe(true)
    expect(threads().pinErrorFor("pin-ok")).toBeUndefined()

    finishPatch({ ok: true })
    await pending
    flush()

    expect(
      threads()
        .sessions()
        .find((row) => row.id === "pin-ok")?.pinned
    ).toBe(true)
    expect(threads().pinErrorFor("pin-ok")).toBeUndefined()
  })

  it("rolls back pin state and reports an in-place error when PATCH fails (DITTO-3142)", async () => {
    let finishPatch!: (res: { ok: boolean }) => void
    threadMocks.fetchWithDittoHeaders.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishPatch = resolve
        })
    )
    const threads = renderThreadProvider(() => true)
    threads().registerThreadMetadata({
      ...makeSession("pin-fail"),
      pinned: false,
    })
    flush()

    const pending = threads().updateThread("pin-fail", { pinned: true })
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "pin-fail")?.pinned
    ).toBe(true)

    finishPatch({ ok: false })
    await expect(pending).rejects.toThrow("Failed to update thread")

    expect(
      threads()
        .sessions()
        .find((row) => row.id === "pin-fail")?.pinned
    ).toBe(false)
    expect(threads().pinErrorFor("pin-fail")).toBe(
      "Pin did not stick. Try again."
    )

    // Unpin failure rolls back to pinned=true and clears on next attempt.
    threads().registerThreadMetadata({
      ...makeSession("unpin-fail"),
      pinned: true,
    })
    flush()
    const pendingUnpin = threads().updateThread("unpin-fail", { pinned: false })
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "unpin-fail")?.pinned
    ).toBe(false)
    finishPatch({ ok: false })
    await expect(pendingUnpin).rejects.toThrow("Failed to update thread")
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "unpin-fail")?.pinned
    ).toBe(true)
    expect(threads().pinErrorFor("unpin-fail")).toBe(
      "Unpin did not stick. Try again."
    )

    // Retrying clears the stale error immediately.
    const retry = threads().updateThread("unpin-fail", { pinned: false })
    expect(threads().pinErrorFor("unpin-fail")).toBeUndefined()
    finishPatch({ ok: true })
    await retry
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "unpin-fail")?.pinned
    ).toBe(false)
  })

  it("does not roll back or show an error in another account or graph when scope switches mid-PATCH (DITTO-3142)", async () => {
    const resolves: Array<(res: { ok: boolean }) => void> = []
    threadMocks.fetchWithDittoHeaders.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolves.push(resolve)
        })
    )
    const threads = renderThreadProvider(() => true)
    const sharedRow = (pinned: boolean): Session => ({
      ...makeSession("external:shared-pin"),
      type: "external",
      metadata: { provider: "telegram" },
      pinned,
    })
    threads().registerThreadMetadata(sharedRow(false))
    flush()

    // Start pinning in account A.
    const accountAPin = threads().updateThread("external:shared-pin", {
      pinned: true,
    })
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "external:shared-pin")?.pinned
    ).toBe(true)

    // Switch to account B, where the same connector session is already pinned.
    setAccountScopedStateVersion(1)
    flush()
    threads().registerThreadMetadata(sharedRow(true))
    flush()

    // Account A's PATCH fails after the switch: B's pinned row and error state stay untouched.
    resolves.shift()!({ ok: false })
    await expect(accountAPin).rejects.toThrow("Failed to update thread")
    flush()
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "external:shared-pin")?.pinned
    ).toBe(true)
    expect(threads().pinErrorFor("external:shared-pin")).toBeUndefined()

    // Graph switch (including A -> B -> A reset) fences late failure too.
    const graphOnePin = threads().updateThread("external:shared-pin", {
      pinned: false,
    })
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "external:shared-pin")?.pinned
    ).toBe(false)
    threadMocks.activeKgID.mockReturnValue("graph-b")
    threadMocks.resetGraphState()
    threadMocks.activeKgID.mockReturnValue("")
    threads().registerThreadMetadata(sharedRow(false))
    flush()

    resolves.shift()!({ ok: false })
    await expect(graphOnePin).rejects.toThrow("Failed to update thread")
    flush()
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "external:shared-pin")?.pinned
    ).toBe(false)
    expect(threads().pinErrorFor("external:shared-pin")).toBeUndefined()
  })

  it("serializes rapid Pin then Unpin toggles and rolls back to the confirmed server state (DITTO-3142)", async () => {
    const resolves: Array<(res: { ok: boolean }) => void> = []
    threadMocks.fetchWithDittoHeaders.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolves.push(resolve)
        })
    )
    const threads = renderThreadProvider(() => true)
    threads().registerThreadMetadata({
      ...makeSession("rapid-pin"),
      pinned: false,
    })
    flush()

    const first = threads().updateThread("rapid-pin", { pinned: true })
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "rapid-pin")?.pinned
    ).toBe(true)

    // Second toggle starts before first PATCH finishes; wire PATCH waits for first.
    const second = threads().updateThread("rapid-pin", { pinned: false })
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "rapid-pin")?.pinned
    ).toBe(false)
    expect(resolves).toHaveLength(1)

    // First PATCH succeeds (server is now pinned=true), releasing the second PATCH.
    resolves.shift()!({ ok: true })
    await first
    await waitFor(() => expect(resolves).toHaveLength(1))

    // Second PATCH fails: must roll back to confirmed server state (pinned=true).
    resolves.shift()!({ ok: false })
    await expect(second).rejects.toThrow("Failed to update thread")
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "rapid-pin")?.pinned
    ).toBe(true)
    expect(threads().pinErrorFor("rapid-pin")).toBe(
      "Unpin did not stick. Try again."
    )
  })

  it("rolls back the captured scope cache when PATCH fails after a graph switch and switching back shows no stale pin (DITTO-3142)", async () => {
    let finishPatch!: (res: { ok: boolean }) => void
    threadMocks.fetchWithDittoHeaders.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishPatch = resolve
        })
    )
    const graphARow = { ...makeSession("lane-row"), pinned: false }
    queryClient.setQueryData(recentKey(""), {
      pages: [sidebarListResponse([graphARow])],
      pageParams: [""],
    })
    const threads = renderThreadProvider(() => false)
    flush()

    // Optimistic pin mutates graph A's recent lane cache to pinned=true.
    const pending = threads().updateThread("lane-row", { pinned: true })
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "lane-row")?.pinned
    ).toBe(true)

    // Switch to graph B before the PATCH fails.
    threadMocks.activeKgID.mockReturnValue("graph-b")
    threadMocks.resetGraphState()
    const graphBRow = { ...makeSession("lane-row"), pinned: true }
    queryClient.setQueryData(recentKey("graph-b"), {
      pages: [sidebarListResponse([graphBRow])],
      pageParams: [""],
    })
    flush()

    // PATCH fails while on graph B: B stays untouched and shows no error,
    // while graph A's cached lane rolls back to pinned=false.
    finishPatch({ ok: false })
    await expect(pending).rejects.toThrow("Failed to update thread")
    flush()
    expect(
      threads()
        .sessions()
        .find((row) => row.id === "lane-row")?.pinned
    ).toBe(true)
    expect(threads().pinErrorFor("lane-row")).toBeUndefined()

    // Switch back to graph A: cached lane must already be rolled back to false.
    threadMocks.activeKgID.mockReturnValue("")
    threadMocks.resetGraphState()
    flush()
    const cachedGraphA = queryClient.getQueryData<{
      pages: Array<{ items: Session[] }>
    }>(recentKey(""))
    expect(
      cachedGraphA?.pages[0]?.items.find((row) => row.id === "lane-row")?.pinned
    ).toBe(false)
  })

  it("restores the cached recent/pinned lane value when a failed pin PATCH targets a lane-only row (DITTO-3142)", async () => {
    let finishPatch!: (res: { ok: boolean }) => void
    threadMocks.fetchWithDittoHeaders.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishPatch = resolve
        })
    )
    const pinnedRow = { ...makeSession("pinned-lane-only"), pinned: true }
    const pinnedLaneKey = ["sessions", "", "user-1", "pinned", ""] as const
    queryClient.setQueryData(pinnedLaneKey, {
      pages: [sidebarListResponse([], "", { pinnedItems: [pinnedRow] })],
      pageParams: [""],
    })
    const threads = renderThreadProvider(() => true)
    flush()

    // Request a same-value pin write that fails; rollback must restore the
    // cached `true` from the pinned lane rather than inverting nextPinned.
    const pending = threads().updateThread("pinned-lane-only", { pinned: true })
    finishPatch({ ok: false })
    await expect(pending).rejects.toThrow("Failed to update thread")
    flush()

    const cachedPinned = queryClient.getQueryData<{
      pages: Array<{ pinned: { items: Session[] } }>
    }>(pinnedLaneKey)
    expect(
      cachedPinned?.pages[0]?.pinned.items.find(
        (row) => row.id === "pinned-lane-only"
      )?.pinned
    ).toBe(true)
  })
})

describe("ThreadProvider Agents home counts snapshot", () => {
  it("keeps persisted snapshot counts visible when the counts query errors offline", async () => {
    writeAgentsHomeCountsSnapshot("user-1", "", {
      total: 10,
      pinnedTotal: 1,
      unreadTotal: 4,
      unreadMessages: 9,
      agentsTotal: 3,
      providers: [
        {
          provider: "slack",
          total: 5,
          pinned: 0,
          unread: 2,
          unreadMessages: 4,
        },
      ],
      routers: [],
    })
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (urlFactory: unknown) => {
        const url =
          typeof urlFactory === "function"
            ? String(urlFactory())
            : String(urlFactory)
        if (url.includes("/counts")) throw new Error("Offline")
        if (url.includes("/unread")) return sidebarUnreadResponse()
        return sidebarListResponse()
      }
    )

    const threads = renderThreadProvider()
    flush()
    await waitFor(() =>
      expect(
        queryClient.getQueryState(["sessions", "", "user-1", "counts", ""])
          ?.status
      ).toBe("error")
    )

    expect(threads().sidebarCounts()?.unreadMessages).toBe(9)
    expect(threads().sidebarCounts()?.providers[0]?.provider).toBe("slack")
    // Live unread lane succeeded with 0 unread sessions, so unreadCount()
    // trusts the live unread lane over the stale snapshot total (4).
    expect(threads().unreadCount()).toBe(0)
  })

  it("does not let a stale counts fetch overwrite snapshot counts cleared by markAllSidebarRead", async () => {
    const initialCounts = {
      total: 6,
      pinnedTotal: 0,
      unreadTotal: 2,
      unreadMessages: 5,
      agentsTotal: 2,
      providers: [
        {
          provider: "slack",
          total: 4,
          pinned: 0,
          unread: 2,
          unreadMessages: 5,
        },
      ],
      routers: [],
    }
    let resolveCounts!: (value: unknown) => void
    let countsCall = 0
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (urlFactory: unknown) => {
        const url =
          typeof urlFactory === "function"
            ? String(urlFactory())
            : String(urlFactory)
        if (url.includes("/counts")) {
          countsCall += 1
          if (countsCall === 1) {
            return new Promise((resolve) => {
              resolveCounts = resolve
            })
          }
          return {
            ...initialCounts,
            unreadTotal: 0,
            unreadMessages: 0,
            providers: [
              {
                provider: "slack",
                total: 4,
                pinned: 0,
                unread: 0,
                unreadMessages: 0,
              },
            ],
          }
        }
        if (url.includes("/unread")) return sidebarUnreadResponse()
        return sidebarListResponse()
      }
    )
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: true,
      json: async () => ({
        scope: "all",
        markedChats: 2,
        markedMessages: 5,
      }),
    })

    queryClient.setQueryData(
      ["sessions", "", "user-1", "counts", ""],
      initialCounts
    )
    writeAgentsHomeCountsSnapshot("user-1", "", initialCounts)

    const threads = renderThreadProvider()
    flush()
    // Trigger an in-flight counts refetch while unread is still 5.
    void queryClient.refetchQueries({
      queryKey: ["sessions", "", "user-1", "counts", ""],
    })
    await waitFor(() => expect(resolveCounts).toBeTypeOf("function"))

    await threads().markAllSidebarRead({ scope: "all" })
    expect(readAgentsHomeSnapshot("user-1", "")?.counts?.unreadMessages).toBe(0)

    // The pre-mark-all counts fetch resolves late: must NOT resurrect 5.
    resolveCounts(initialCounts)
    await waitFor(() =>
      expect(
        queryClient.getQueryState(["sessions", "", "user-1", "counts", ""])
          ?.fetchStatus
      ).toBe("idle")
    )
    expect(readAgentsHomeSnapshot("user-1", "")?.counts?.unreadMessages).toBe(0)
  })

  it("persists decremented counts to the home snapshot when a single thread is marked read", async () => {
    const initialCounts = {
      total: 4,
      pinnedTotal: 0,
      unreadTotal: 2,
      unreadMessages: 7,
      agentsTotal: 2,
      providers: [
        {
          provider: "slack",
          total: 2,
          pinned: 0,
          unread: 2,
          unreadMessages: 7,
        },
      ],
      routers: [],
    }
    const unreadSession: Session = {
      ...makeSession("thread-unread"),
      unread: true,
      unreadMessages: 3,
      readToken: "tok-1",
      metadata: { provider: "slack" },
    }
    queryClient.setQueryData(
      ["sessions", "", "user-1", "counts", ""],
      initialCounts
    )
    queryClient.setQueryData(["sessions", "", "user-1", "recent", ""], {
      pages: [sidebarListResponse([unreadSession])],
      pageParams: [""],
    })
    writeAgentsHomeCountsSnapshot("user-1", "", initialCounts)

    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (urlFactory: unknown) => {
        const url =
          typeof urlFactory === "function"
            ? String(urlFactory())
            : String(urlFactory)
        if (url.includes("/counts")) {
          // Hold the follow-up counts refetch to prove immediate snapshot persistence.
          return new Promise(() => {})
        }
        if (url.includes("/unread")) return sidebarUnreadResponse()
        if (url.includes("/items/thread-unread")) {
          return { item: unreadSession, agents: [] }
        }
        return sidebarListResponse([unreadSession])
      }
    )
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: true,
      json: async () => ({
        id: "thread-unread",
        provider: "slack",
        marked: true,
        item: { ...unreadSession, unread: false, unreadMessages: 0 },
        unreadMessages: 0,
      }),
    })

    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-unread")
    flush()
    await threads().acknowledgeSelectedThreadRead("thread-unread", "tok-1")

    const snapshotCounts = readAgentsHomeSnapshot("user-1", "")?.counts
    expect(snapshotCounts?.unreadTotal).toBe(1)
    expect(snapshotCounts?.unreadMessages).toBe(4)
    expect(snapshotCounts?.providers[0]?.unread).toBe(1)
    expect(snapshotCounts?.providers[0]?.unreadMessages).toBe(4)
  })

  it("unregisterThreadMetadata removes registered shared session and agent metadata without deleting server rows", () => {
    const threads = renderThreadProvider()
    const sharedSession = makeSession("shared-main-1")
    const sharedAgent = {
      id: "shared-agent-1",
      kind: "chat" as const,
      name: "Shared Agent",
      mainThreadId: "shared-main-1",
      kgId: "",
      status: "active" as const,
      pinned: false,
      threadCount: 1,
      lastActivityAt: null,
      metadata: {},
      connections: [],
      createdAt: new Date("2026-10-01T00:00:00Z"),
      updatedAt: new Date("2026-10-01T00:00:00Z"),
    }
    threads().registerThreadMetadata(sharedSession, [sharedAgent])
    threads().setActiveThreadId("shared-main-1")
    flush()

    expect(
      threads()
        .sessions()
        .some((s) => s.id === "shared-main-1")
    ).toBe(true)
    expect(
      threads()
        .sidebarAgents()
        .some((a) => a.id === "shared-agent-1")
    ).toBe(true)
    expect(threads().activeThreadId()).toBe("shared-main-1")

    threads().unregisterThreadMetadata("shared-main-1", "shared-agent-1")
    flush()

    expect(
      threads()
        .sessions()
        .some((s) => s.id === "shared-main-1")
    ).toBe(false)
    expect(
      threads()
        .sidebarAgents()
        .some((a) => a.id === "shared-agent-1")
    ).toBe(false)
    expect(threads().activeThreadId()).toBeNull()
  })

  it("unregisterThreadMetadata preserves a synchronously promoted real agent id in Solid 2", () => {
    const threads = renderThreadProvider()
    const optimisticId = "optimistic-agent:test-1"
    const realId = "agent-real-1"
    const optimisticSession = makeSession(optimisticId)
    const realSession = makeSession(realId)
    const optimisticAgent = {
      id: optimisticId,
      kind: "chat" as const,
      name: "Legal Coach",
      mainThreadId: optimisticId,
      kgId: "",
      status: "active" as const,
      pinned: false,
      threadCount: 1,
      lastActivityAt: null,
      metadata: {},
      connections: [],
      createdAt: new Date("2026-10-01T00:00:00Z"),
      updatedAt: new Date("2026-10-01T00:00:00Z"),
    }
    const realAgent = { ...optimisticAgent, id: realId, mainThreadId: realId }

    threads().registerThreadMetadata(optimisticSession, [optimisticAgent])
    threads().setActiveThreadId(optimisticId)
    flush()
    expect(threads().activeThreadId()).toBe(optimisticId)

    // Mirrors NewThreadModal completion: promote activeThreadId to the real
    // agent id and unregister the optimistic placeholder in the same turn
    // before Solid 2 flushes the pending signal write.
    threads().registerThreadMetadata(realSession, [realAgent])
    threads().setActiveThreadId(realId)
    threads().unregisterThreadMetadata(optimisticId, optimisticId)
    flush()

    expect(threads().activeThreadId()).toBe(realId)
  })
})
