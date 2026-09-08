/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, type Setter, Suspense } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import { ThreadProvider, useThreads } from "./useThreads"

const authMocks = vi.hoisted(() => ({
  user: () => ({ uid: "user-1" }),
  accountScopedStateVersion: () => 0 as number,
}))

const threadMocks = vi.hoisted(() => ({
  activeKgID: vi.fn<() => string | undefined>(() => ""),
  fetchWithDittoHeaders: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(async () => ({ items: [], nextCursor: "" })),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: authMocks.user,
    accountScopedStateVersion: authMocks.accountScopedStateVersion,
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => threadMocks.activeKgID,
}))

vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: (...args: unknown[]) =>
    threadMocks.fetchWithDittoHeaders(...args),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: threadMocks.fetchDittoAPIOrThrow,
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

function renderThreadProvider() {
  let threads!: ThreadsContext

  const Harness = () => {
    threads = useThreads()
    return null
  }

  render(() => (
    <QueryClientProvider client={queryClient}>
      <ThreadProvider>
        <Harness />
      </ThreadProvider>
    </QueryClientProvider>
  ))

  return () => threads
}

beforeEach(() => {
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
  threadMocks.fetchDittoAPIOrThrow.mockClear()
})

afterEach(() => {
  cleanup()
  queryClient.clear()
})

describe("ThreadProvider", () => {
  it("projects session titles from the scoped query cache", async () => {
    const first = makeSession("thread-1")
    queryClient.setQueryData(["sessions", "", "user-1"], {
      pages: [{ items: [first], nextCursor: "" }],
      pageParams: [""],
    })
    const threads = renderThreadProvider()

    await waitFor(() => expect(threads().sessions()[0]?.title).toBe("Work"))

    queryClient.setQueryData(["sessions", "", "user-1"], {
      pages: [{ items: [{ ...first, title: "Growth" }], nextCursor: "" }],
      pageParams: [""],
    })
    await waitFor(() => expect(threads().sessions()[0]?.title).toBe("Growth"))
  })

  it("does not suspend a parent when the successful sessions query resets", async () => {
    const session = makeSession("thread-1")
    queryClient.setQueryData(["sessions", "", "user-1"], {
      pages: [{ items: [session], nextCursor: "" }],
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
        <Suspense fallback={<p>Suspended</p>}>
          <ThreadProvider>
            <Harness />
          </ThreadProvider>
        </Suspense>
      </QueryClientProvider>
    ))

    expect(screen.getByText("Work")).toBeInTheDocument()
    void queryClient.resetQueries({ queryKey: ["sessions", "", "user-1"] })

    await waitFor(() => {
      expect(screen.queryByText("Suspended")).toBeNull()
      expect(screen.getByText("No session")).toBeInTheDocument()
    })
  })

  it("clears selected and edited thread state when account-scoped state resets", async () => {
    const threads = renderThreadProvider()

    threads().setActiveThreadId("thread-1")
    threads().setEditingSession(makeSession("thread-1"))

    expect(threads().activeThreadId()).toBe("thread-1")
    expect(threads().editingSession()?.id).toBe("thread-1")

    setAccountScopedStateVersion(1)

    await waitFor(() => {
      expect(threads().activeThreadId()).toBeNull()
      expect(threads().editingSession()).toBeNull()
    })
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
    expect(threadMocks.fetchWithDittoHeaders).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining(`${expectedBase}?kg=${graphKgID}`),
      expect.objectContaining({ method: "POST" })
    )
    expect(threadMocks.fetchWithDittoHeaders).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining(`${expectedBase}/thread-1?kg=${graphKgID}`),
      expect.objectContaining({ method: "PATCH" })
    )
    expect(threadMocks.fetchWithDittoHeaders).toHaveBeenNthCalledWith(
      3,
      expect.stringContaining(`${expectedBase}/thread-1?kg=${graphKgID}`),
      expect.objectContaining({ method: "DELETE" })
    )
  })

  it("performs no Personal Main reads or writes for an unresolved alias", async () => {
    threadMocks.activeKgID.mockReturnValue(undefined)
    const threads = renderThreadProvider()

    await Promise.resolve()
    expect(threadMocks.fetchDittoAPIOrThrow).not.toHaveBeenCalled()
    await expect(
      threads().createThread({ title: "Must not leak" })
    ).rejects.toThrow("Workspace scope is not resolved")
    expect(threadMocks.fetchWithDittoHeaders).not.toHaveBeenCalled()
  })
})
