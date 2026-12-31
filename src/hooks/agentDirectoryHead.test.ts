import {
  type InfiniteData,
  InfiniteQueryObserver,
  QueryClient,
} from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type ChatSidebarList, ChatSidebarListSchema } from "@/api/chatSidebar"
import {
  clearAllAgentsHomeSnapshots,
  patchAgentInHomeSnapshot,
  readAgentsHomeSnapshot,
  writeAgentsHomeDirectorySnapshot,
} from "@/lib/agentsHomeSnapshot"
import { dispatchMemoryUpdated } from "@/lib/memoryEvents"
import {
  markAgentDirectoryChatRead,
  mergeAgentDirectoryHead,
  refreshAgentDirectoryAfterDeletes,
  refreshAgentDirectoryHeads,
  refreshSessionsKeepingDirectoryPages,
} from "./useChatAgentDirectory"

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (
    url: () => string,
    _schema: unknown,
    options: unknown
  ) => mocks.fetch(url(), options),
}))

type AgentSeed =
  | string
  | {
      id: string
      unreadChats?: number
      unreadMessages?: number
      lastActivityAt?: string
      lastMessage?: { at: string; text: string }
    }
const page = (agents: AgentSeed[], cursor = ""): ChatSidebarList =>
  ChatSidebarListSchema.parse({
    agents: agents.map((agent) =>
      typeof agent === "string"
        ? { id: agent, name: agent }
        : { name: agent.id, ...agent }
    ),
    agentNextCursor: cursor,
  })
const data = (...pages: ChatSidebarList[]): InfiniteData<ChatSidebarList> => ({
  pages,
  pageParams: pages.map((_, i) => (i === 0 ? "" : `c${i}`)),
})
const ids = (value: InfiniteData<ChatSidebarList> | undefined) =>
  value?.pages.map((p) => p.agents.map((agent) => agent.id))

const directoryKey = ["sessions", "", "user", "agent-directory", ""] as const
/** The pane: an observer that keeps the directory active without fetching. */
const observeDirectory = () =>
  new InfiniteQueryObserver(client, {
    queryKey: directoryKey,
    queryFn: () => Promise.resolve(page([])),
    initialPageParam: "",
    getNextPageParam: () => undefined,
    enabled: false,
  }).subscribe(() => {})
let client: QueryClient
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  mocks.fetch.mockReset()
})
afterEach(() => client.clear())

describe("mergeAgentDirectoryHead", () => {
  it("puts new agents first, keeps pushed-off ones on the first page and its cursor, and dedupes later pages", () => {
    const old = data(
      page(["a", "b", "c"], "after-c"),
      page(["d", "e"], "after-e")
    )
    // "new" is created and "e" became active: both sort to the top.
    const merged = mergeAgentDirectoryHead(
      old,
      page(["new", "e", "a"], "after-a")
    )
    expect(ids(merged)).toEqual([["new", "e", "a", "b", "c"], ["d"]])
    // The old cursor still continues after "c", so "b" and "c" are not lost.
    expect(merged.pages[0].agentNextCursor).toBe("after-c")
    expect(merged.pageParams).toEqual(old.pageParams)
  })

  it("replaces a lone first page, cursor and all", () => {
    const merged = mergeAgentDirectoryHead(
      data(page(["a", "b"], "")),
      page(["new", "a"], "after-a")
    )
    expect(ids(merged)).toEqual([["new", "a"]])
    expect(merged.pages[0].agentNextCursor).toBe("after-a")
  })
})

describe("refreshAgentDirectoryHeads", () => {
  it("reads only the first page of a loaded directory", async () => {
    client.setQueryData(
      directoryKey,
      data(page(["a"], "c1"), page(["b"], "c2"), page(["c"]))
    )
    observeDirectory()
    mocks.fetch.mockResolvedValue(page(["new", "a"], "x"))
    await refreshAgentDirectoryHeads(client)
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
    expect(mocks.fetch.mock.calls[0][0]).toContain("view=agents")
    expect(mocks.fetch.mock.calls[0][0]).toContain("excludeConnectors=1")
    expect(mocks.fetch.mock.calls[0][0]).not.toContain("provider=")
    expect(mocks.fetch.mock.calls[0][1]).toEqual({ expectedUserID: "user" })
    expect(mocks.fetch.mock.calls[0][0]).toContain("agentLimit=50")
    expect(mocks.fetch.mock.calls[0][0]).not.toContain("agentCursor")
    expect(ids(client.getQueryData(directoryKey))).toEqual([
      ["new", "a"],
      ["b"],
      ["c"],
    ])
  })

  it("invalidates the other sessions lanes but not the loaded directory pages", async () => {
    const recentKey = ["sessions", "", "user", "recent", ""]
    client.setQueryData(recentKey, { pages: [], pageParams: [] })
    client.setQueryData(directoryKey, data(page(["a"], "c1"), page(["b"])))
    observeDirectory()
    // Hold the head read open so the directory's state is observed before
    // the merge writes it (a write would clear the invalidated flag).
    let release!: (value: ChatSidebarList) => void
    mocks.fetch.mockReturnValue(new Promise((resolve) => (release = resolve)))
    const done = refreshSessionsKeepingDirectoryPages(client)
    await vi.waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1))
    expect(client.getQueryState(recentKey)?.isInvalidated).toBe(true)
    expect(client.getQueryState(directoryKey)?.isInvalidated).toBe(false)
    release(page(["a"], "c1"))
    await done
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
  })
})

describe("refreshAgentDirectoryHeads while the directory is being read", () => {
  it("waits for an in-flight page read and merges on top, without re-reading every page", async () => {
    // The pane is paging in the rest of the directory when the socket acks.
    client.setQueryData(directoryKey, data(page(["a", "b"], "c1")))
    observeDirectory()
    const query = client.getQueryCache().find({ queryKey: directoryKey })!
    query.setState({ fetchStatus: "fetching" })
    mocks.fetch.mockResolvedValue(page(["new", "a"], "after-a"))
    const done = refreshAgentDirectoryHeads(client)
    await vi.waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1))
    // The continuation lands with the older pages it was reading.
    client.setQueryData(directoryKey, data(page(["a", "b"], "c1"), page(["c"])))
    query.setState({ fetchStatus: "idle" })
    await done
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
    expect(client.getQueryState(directoryKey)?.isInvalidated).toBe(false)
    expect(ids(client.getQueryData(directoryKey))).toEqual([
      ["new", "a", "b"],
      ["c"],
    ])
  })

  it("only marks an unobserved directory stale", async () => {
    client.setQueryData(directoryKey, data(page(["a"], "c1"), page(["b"])))
    await refreshAgentDirectoryHeads(client)
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(client.getQueryState(directoryKey)?.isInvalidated).toBe(true)
  })

  it("re-reads in full when the head read fails", async () => {
    client.setQueryData(directoryKey, data(page(["a"], "c1"), page(["b"])))
    observeDirectory()
    mocks.fetch.mockRejectedValue(new Error("offline"))
    await refreshAgentDirectoryHeads(client)
    expect(client.getQueryState(directoryKey)?.isInvalidated).toBe(true)
  })
})

describe("markAgentDirectoryChatRead", () => {
  it("takes one chat and its messages off the agent's count", () => {
    client.setQueryData(
      directoryKey,
      data(page([{ id: "helper", unreadChats: 2, unreadMessages: 5 }, "other"]))
    )
    markAgentDirectoryChatRead(client, { kgID: "", uid: "user" }, "helper", 3)
    const helper =
      client.getQueryData<InfiniteData<ChatSidebarList>>(directoryKey)?.pages[0]
        .agents[0]
    expect(helper?.unreadChats).toBe(1)
    expect(helper?.unreadMessages).toBe(2)
    // A chat that carried no unread messages changes nothing.
    markAgentDirectoryChatRead(client, { kgID: "", uid: "user" }, "helper", 0)
    const unchanged =
      client.getQueryData<InfiniteData<ChatSidebarList>>(directoryKey)?.pages[0]
        .agents[0]
    expect(unchanged?.unreadChats).toBe(1)
    expect(unchanged?.unreadMessages).toBe(2)
    markAgentDirectoryChatRead(client, { kgID: "", uid: "user" }, "helper", 9)
    const cleared =
      client.getQueryData<InfiniteData<ChatSidebarList>>(directoryKey)?.pages[0]
        .agents[0]
    expect(cleared?.unreadChats).toBe(0)
    expect(cleared?.unreadMessages).toBe(0)
    // Messages left without a chat count are still taken off.
    client.setQueryData(
      directoryKey,
      data(page([{ id: "helper", unreadChats: 0, unreadMessages: 3 }]))
    )
    markAgentDirectoryChatRead(client, { kgID: "", uid: "user" }, "helper", 2)
    expect(
      client.getQueryData<InfiniteData<ChatSidebarList>>(directoryKey)?.pages[0]
        .agents[0].unreadMessages
    ).toBe(1)
  })
})

describe("a head requested before a chat was marked read", () => {
  it("does not put the read chat's count back", async () => {
    client.setQueryData(
      directoryKey,
      data(page([{ id: "helper", unreadChats: 1, unreadMessages: 4 }], ""))
    )
    observeDirectory()
    let release!: (value: ChatSidebarList) => void
    mocks.fetch.mockReturnValue(new Promise((resolve) => (release = resolve)))
    const done = refreshAgentDirectoryHeads(client)
    await vi.waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1))
    // The read lands while the head is in flight...
    markAgentDirectoryChatRead(client, { kgID: "", uid: "user" }, "helper", 4)
    // ...and the head, read before it, still has the old count.
    release(page([{ id: "helper", unreadChats: 1, unreadMessages: 4 }], ""))
    await done
    const helper =
      client.getQueryData<InfiniteData<ChatSidebarList>>(directoryKey)?.pages[0]
        .agents[0]
    expect(helper?.unreadChats).toBe(0)
    expect(helper?.unreadMessages).toBe(0)
  })

  it("keeps a head's counts when it saw messages that arrived after the read", async () => {
    client.setQueryData(
      directoryKey,
      data(page([{ id: "helper", unreadChats: 1, unreadMessages: 4 }], ""))
    )
    observeDirectory()
    let release!: (value: ChatSidebarList) => void
    mocks.fetch.mockReturnValue(new Promise((resolve) => (release = resolve)))
    const done = refreshAgentDirectoryHeads(client)
    await vi.waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1))
    markAgentDirectoryChatRead(client, { kgID: "", uid: "user" }, "helper", 4)
    // The head differs from the counts before the read: a new message came.
    release(page([{ id: "helper", unreadChats: 1, unreadMessages: 1 }], ""))
    await done
    const helper =
      client.getQueryData<InfiniteData<ChatSidebarList>>(directoryKey)?.pages[0]
        .agents[0]
    expect(helper?.unreadChats).toBe(1)
    expect(helper?.unreadMessages).toBe(1)
  })

  it("keeps a head's counts when new activity happens to leave the totals unchanged", async () => {
    const before = {
      id: "helper",
      unreadChats: 2,
      unreadMessages: 4,
      lastActivityAt: "2026-10-31T10:00:00Z",
      lastMessage: { at: "2026-10-31T10:00:00Z", text: "old" },
    }
    client.setQueryData(directoryKey, data(page([before], "")))
    observeDirectory()
    let release!: (value: ChatSidebarList) => void
    mocks.fetch.mockReturnValue(new Promise((resolve) => (release = resolve)))
    const done = refreshAgentDirectoryHeads(client)
    await vi.waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1))
    // One chat (2 messages) is read; another chat gets 2 new messages, so
    // the head's totals equal the counts from before the read.
    markAgentDirectoryChatRead(client, { kgID: "", uid: "user" }, "helper", 2)
    release(
      page(
        [
          {
            ...before,
            lastActivityAt: "2026-10-31T10:05:00Z",
            lastMessage: { at: "2026-10-31T10:05:00Z", text: "new" },
          },
        ],
        ""
      )
    )
    await done
    const helper =
      client.getQueryData<InfiniteData<ChatSidebarList>>(directoryKey)?.pages[0]
        .agents[0]
    expect(helper?.unreadChats).toBe(2)
    expect(helper?.unreadMessages).toBe(4)
  })

  it("keeps both reads when an agent's chats are read one after another", async () => {
    client.setQueryData(
      directoryKey,
      data(page([{ id: "helper", unreadChats: 2, unreadMessages: 4 }], ""))
    )
    observeDirectory()
    let release!: (value: ChatSidebarList) => void
    mocks.fetch.mockReturnValue(new Promise((resolve) => (release = resolve)))
    const done = refreshAgentDirectoryHeads(client)
    await vi.waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1))
    markAgentDirectoryChatRead(client, { kgID: "", uid: "user" }, "helper", 2)
    markAgentDirectoryChatRead(client, { kgID: "", uid: "user" }, "helper", 2)
    // The head was requested before both reads.
    release(page([{ id: "helper", unreadChats: 2, unreadMessages: 4 }], ""))
    await done
    const helper =
      client.getQueryData<InfiniteData<ChatSidebarList>>(directoryKey)?.pages[0]
        .agents[0]
    expect(helper?.unreadChats).toBe(0)
    expect(helper?.unreadMessages).toBe(0)
  })

  it("keeps a later read when an overlapping head already reflects an earlier one", async () => {
    client.setQueryData(
      directoryKey,
      data(page([{ id: "helper", unreadChats: 2, unreadMessages: 4 }], ""))
    )
    observeDirectory()
    const releases: Array<(value: ChatSidebarList) => void> = []
    mocks.fetch.mockImplementation(
      () => new Promise((resolve) => releases.push(resolve))
    )
    const first = refreshAgentDirectoryHeads(client)
    await vi.waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1))
    markAgentDirectoryChatRead(client, { kgID: "", uid: "user" }, "helper", 2)
    // A second refresh starts after the first read; its head reflects it.
    const second = refreshAgentDirectoryHeads(client)
    await vi.waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2))
    markAgentDirectoryChatRead(client, { kgID: "", uid: "user" }, "helper", 2)
    releases[1](page([{ id: "helper", unreadChats: 1, unreadMessages: 2 }], ""))
    releases[0](page([{ id: "helper", unreadChats: 2, unreadMessages: 4 }], ""))
    await Promise.all([first, second])
    const helper =
      client.getQueryData<InfiniteData<ChatSidebarList>>(directoryKey)?.pages[0]
        .agents[0]
    expect(helper?.unreadChats).toBe(0)
    expect(helper?.unreadMessages).toBe(0)
  })

  it("merges again when a page read starts right after the merge is written", async () => {
    client.setQueryData(directoryKey, data(page(["a"], "c1"), page(["b"])))
    observeDirectory()
    const query = client.getQueryCache().find({ queryKey: directoryKey })!
    mocks.fetch.mockResolvedValue(page(["new", "a"], "c1"))
    // The pane starts paging the moment the first merge is written, from the
    // pages it held before it, and that read lands those older pages.
    const write = client.setQueryData.bind(client)
    let writes = 0
    vi.spyOn(client, "setQueryData").mockImplementation(((
      ...args: Parameters<typeof write>
    ) => {
      const result = write(...args)
      writes += 1
      if (writes === 1) {
        query.setState({ fetchStatus: "fetching" })
        queueMicrotask(() => {
          write(directoryKey, data(page(["a"], "c1"), page(["b"])))
          query.setState({ fetchStatus: "idle" })
        })
      }
      return result
    }) as typeof client.setQueryData)
    await refreshAgentDirectoryHeads(client)
    expect(writes).toBe(2)
    expect(ids(client.getQueryData(directoryKey))).toEqual([
      ["new", "a"],
      ["b"],
    ])
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
  })

  it("does not overwrite a local agent rename that lands while a head refresh is in flight", async () => {
    localStorage.clear()
    clearAllAgentsHomeSnapshots()
    const initial = page(["main", "a"], "c1")
    initial.agents[0] = { ...initial.agents[0]!, kind: "main", name: "Ditto" }
    client.setQueryData(directoryKey, data(initial))
    observeDirectory()
    writeAgentsHomeDirectorySnapshot("user", "", initial)

    const renamed = { ...initial.agents[0]!, name: "Jarvis" }
    const afterRename: ChatSidebarList = {
      ...initial,
      agents: [renamed, initial.agents[1]!],
    }

    let resolveHead!: (result: ChatSidebarList) => void
    mocks.fetch
      .mockImplementationOnce(
        () =>
          new Promise<ChatSidebarList>((resolve) => {
            resolveHead = resolve
          })
      )
      .mockResolvedValue(afterRename)
    const done = refreshAgentDirectoryHeads(client)
    await vi.waitFor(() => expect(resolveHead).toBeTypeOf("function"))

    // Local rename lands while the head request is still in flight.
    client.setQueryData(directoryKey, {
      pages: [afterRename],
      pageParams: [""],
    })
    patchAgentInHomeSnapshot("user", renamed)

    // Pre-rename head page resolves: must not overwrite cache or snapshot.
    resolveHead(initial)
    await done

    const cached =
      client.getQueryData<InfiniteData<ChatSidebarList>>(directoryKey)
    expect(cached?.pages[0]?.agents[0]?.name).toBe("Jarvis")
    expect(readAgentsHomeSnapshot("user", "")?.agents?.[0]?.name).toBe("Jarvis")
  })
})

describe("refreshAgentDirectoryAfterDeletes", () => {
  const withLast = (text?: string) =>
    page([
      {
        id: "main",
        ...(text
          ? { lastMessage: { at: "2026-12-31T03:00:00.000Z", text } }
          : {}),
      },
    ])
  const shownText = () =>
    client.getQueryData<InfiniteData<ChatSidebarList>>(directoryKey)?.pages[0]
      ?.agents[0]?.lastMessage?.text
  let stop: () => void
  beforeEach(() => {
    vi.useFakeTimers()
    client.setQueryData(directoryKey, data(withLast("OK")))
    observeDirectory()
    stop = refreshAgentDirectoryAfterDeletes(client)
  })
  afterEach(() => {
    stop()
    vi.useRealTimers()
  })

  it("replaces a deleted reply, also when the server removes it late", async () => {
    // The first read still finds the message the server is about to remove.
    mocks.fetch.mockResolvedValueOnce(withLast("OK"))
    mocks.fetch.mockResolvedValue(withLast("Earlier reply"))
    dispatchMemoryUpdated({ memoryId: "p1", action: "deleted" })
    expect(mocks.fetch).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(shownText()).toBe("OK")
    await vi.advanceTimersByTimeAsync(3_000)
    expect(shownText()).toBe("Earlier reply")
  })

  it("clears the line when no message is left", async () => {
    mocks.fetch.mockResolvedValue(withLast())
    dispatchMemoryUpdated({ memoryId: "p1", action: "deleted" })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(shownText()).toBeUndefined()
  })

  it("shares the reads between a run of deletes and then stops", async () => {
    mocks.fetch.mockResolvedValue(withLast("Earlier reply"))
    dispatchMemoryUpdated({ memoryId: "p1", action: "deleted" })
    await vi.advanceTimersByTimeAsync(500)
    dispatchMemoryUpdated({ memoryId: "p2", action: "deleted" })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.fetch).toHaveBeenCalledTimes(3)
  })

  it("ignores other memory events, and everything after cleanup", async () => {
    dispatchMemoryUpdated({ memoryId: "p1", action: "updated" })
    await vi.advanceTimersByTimeAsync(60_000)
    dispatchMemoryUpdated({ memoryId: "p1", action: "deleted" })
    stop()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.fetch).not.toHaveBeenCalled()
  })
})
