import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { createSignal, flush, Loading, NotReadyError, untrack } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ComputerActionRecord, ComputersList } from "@/api/computers"
import { queryData } from "@/lib/queryData"
import {
  computersQueryKey,
  useChatComputerActions,
  useSelectChatComputer,
} from "./useComputers"

const mocks = vi.hoisted(() => ({
  fetchDittoAPIOrThrow: vi.fn(),
  authUser: vi.fn(() => ({ uid: "user-1" })),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mocks.fetchDittoAPIOrThrow(...args),
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mocks.fetchDittoAPIOrThrow(...args),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mocks.authUser, loading: () => false }),
}))

function makeAction(id: string, threadId = "thread-1"): ComputerActionRecord {
  return {
    id,
    computerId: "host:11111111-1111-4111-8111-111111111111",
    computerName: "MacBook Pro",
    computerKind: "local",
    chatId: threadId,
    toolName: "click",
    actionClass: "act",
    summary: `Action ${id}`,
    decision: "granted",
    outcome: "succeeded",
    startedAt: "2026-12-06T12:00:00Z",
    createdAt: "2026-12-06T12:00:00Z",
  }
}

describe("useComputers (real QueryClientProvider)", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("preserves loaded older pages and displaced first-page rows across multiple first-page refetches", async () => {
    let firstPageCall = 0
    mocks.fetchDittoAPIOrThrow.mockImplementation((url: string) => {
      if (url.includes("threadId=thread-2")) {
        return Promise.resolve({
          actions: [makeAction("t2-a1", "thread-2")],
        })
      }
      if (url.includes("before=a3")) {
        return Promise.resolve({
          actions: [makeAction("a2"), makeAction("a1")],
        })
      }
      firstPageCall += 1
      if (firstPageCall === 1) {
        return Promise.resolve({
          actions: [makeAction("a4"), makeAction("a3")],
          nextBefore: "a3",
        })
      }
      if (firstPageCall === 2) {
        // Two newer actions arrived and pushed a4/a3 off the first page.
        return Promise.resolve({
          actions: [makeAction("a6"), makeAction("a5")],
          nextBefore: "a5",
        })
      }
      // Two more actions arrived and pushed a6/a5 off the first page.
      return Promise.resolve({
        actions: [makeAction("a8"), makeAction("a7")],
        nextBefore: "a7",
      })
    })

    const [threadId, setThreadId] = createSignal("thread-1")
    let api!: ReturnType<typeof useChatComputerActions>

    function Harness() {
      api = useChatComputerActions(threadId)
      return <div data-count={api.actions().length} />
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(api.actions().map((a) => a.id)).toEqual(["a4", "a3"])
    )
    expect(api.nextBefore()).toBe("a3")

    await api.loadOlder()
    await waitFor(() =>
      expect(api.actions().map((a) => a.id)).toEqual(["a4", "a3", "a2", "a1"])
    )
    expect(api.nextBefore()).toBeUndefined()

    // First-page refetch #1: a4 and a3 are displaced from page 1, yet neither
    // a4/a3 nor older page a2/a1 may be dropped, and nextBefore stays undefined.
    await api.query.refetch()
    await waitFor(() =>
      expect(api.actions().map((a) => a.id)).toEqual([
        "a6",
        "a5",
        "a4",
        "a3",
        "a2",
        "a1",
      ])
    )
    expect(api.nextBefore()).toBeUndefined()

    // First-page refetch #2: a6 and a5 are displaced too; all prior rows stay.
    await api.query.refetch()
    await waitFor(() =>
      expect(api.actions().map((a) => a.id)).toEqual([
        "a8",
        "a7",
        "a6",
        "a5",
        "a4",
        "a3",
        "a2",
        "a1",
      ])
    )

    // Switching threads drops retained rows from thread-1 without leaking them.
    setThreadId("thread-2")
    await waitFor(() =>
      expect(api.actions().map((a) => a.id)).toEqual(["t2-a1"])
    )
  })

  it("retains older pages when loadOlder resolves or starts while the thread query is mid-refetch", async () => {
    let firstPageCall = 0
    let resolveRefetch!: (value: {
      actions: ComputerActionRecord[]
      nextBefore?: string
    }) => void
    let resolveOlderPage1!: (value: {
      actions: ComputerActionRecord[]
      nextBefore?: string
    }) => void
    let resolveOlderPage2!: (value: {
      actions: ComputerActionRecord[]
      nextBefore?: string
    }) => void

    mocks.fetchDittoAPIOrThrow.mockImplementation((url: string) => {
      if (url.includes("before=a3")) {
        return new Promise((resolve) => {
          resolveOlderPage1 = resolve
        })
      }
      if (url.includes("before=a1")) {
        return new Promise((resolve) => {
          resolveOlderPage2 = resolve
        })
      }
      firstPageCall += 1
      if (firstPageCall === 1) {
        return Promise.resolve({
          actions: [makeAction("a4"), makeAction("a3")],
          nextBefore: "a3",
        })
      }
      return new Promise((resolve) => {
        resolveRefetch = resolve
      })
    })

    let api!: ReturnType<typeof useChatComputerActions>
    function Harness() {
      api = useChatComputerActions(() => "thread-1")
      return <div data-count={api.actions().length} />
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Loading fallback="loading">
          <Harness />
        </Loading>
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(api.actions().map((a) => a.id)).toEqual(["a4", "a3"])
    )
    expect(api.nextBefore()).toBe("a3")

    // Start loading older page 1, then invalidate the thread query so a
    // concurrent refetch is in flight while older page 1 resolves.
    const loadOlder1 = api.loadOlder()
    await waitFor(() => expect(resolveOlderPage1).toBeDefined())

    const refetchPromise = queryClient.invalidateQueries({
      queryKey: ["computerActions"],
    })
    await waitFor(() => expect(resolveRefetch).toBeDefined())

    resolveOlderPage1({
      actions: [makeAction("a2"), makeAction("a1")],
      nextBefore: "a1",
    })
    await expect(loadOlder1).resolves.toBeUndefined()

    // Finish the concurrent refetch and verify page 1 + older page 1 were retained.
    resolveRefetch({
      actions: [makeAction("a6"), makeAction("a5")],
      nextBefore: "a5",
    })
    await refetchPromise
    flush()

    await waitFor(() =>
      expect(api.actions().map((a) => a.id)).toEqual([
        "a6",
        "a5",
        "a4",
        "a3",
        "a2",
        "a1",
      ])
    )
    expect(api.nextBefore()).toBe("a1")

    // Load a second older page while another concurrent refetch is in flight.
    const loadOlder2 = api.loadOlder()
    await waitFor(() => expect(resolveOlderPage2).toBeDefined())
    const refetchPromise2 = queryClient.invalidateQueries({
      queryKey: ["computerActions"],
    })
    resolveOlderPage2({
      actions: [makeAction("a0")],
    })
    await expect(loadOlder2).resolves.toBeUndefined()
    resolveRefetch({
      actions: [makeAction("a8"), makeAction("a7")],
      nextBefore: "a7",
    })
    await refetchPromise2
    flush()

    await waitFor(() =>
      expect(api.actions().map((a) => a.id)).toEqual([
        "a8",
        "a7",
        "a6",
        "a5",
        "a4",
        "a3",
        "a2",
        "a1",
        "a0",
      ])
    )
    expect(api.nextBefore()).toBeUndefined()
  })

  it("retains fetched older pages when queryData throws NotReadyError during loadOlder", async () => {
    let firstPageCall = 0
    let resolveOlderPage1!: (value: {
      actions: ComputerActionRecord[]
      nextBefore?: string
    }) => void
    let resolveOlderPage2!: (value: {
      actions: ComputerActionRecord[]
      nextBefore?: string
    }) => void

    mocks.fetchDittoAPIOrThrow.mockImplementation((url: string) => {
      if (url.includes("before=a3")) {
        return new Promise((resolve) => {
          resolveOlderPage1 = resolve
        })
      }
      if (url.includes("before=a1")) {
        return new Promise((resolve) => {
          resolveOlderPage2 = resolve
        })
      }
      firstPageCall += 1
      if (firstPageCall === 1) {
        return Promise.resolve({
          actions: [
            makeAction("a4", "thread-pending"),
            makeAction("a3", "thread-pending"),
          ],
          nextBefore: "a3",
        })
      }
      return Promise.resolve({
        actions: [
          makeAction("a6", "thread-pending"),
          makeAction("a5", "thread-pending"),
        ],
        nextBefore: "a5",
      })
    })

    let api!: ReturnType<typeof useChatComputerActions>
    function Harness() {
      api = useChatComputerActions(() => "thread-pending")
      return (
        <Loading fallback="loading">
          <div data-count={api.actions().length} />
        </Loading>
      )
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(api.actions().map((a) => a.id)).toEqual(["a4", "a3"])
    )

    const loadOlder1 = api.loadOlder()
    await waitFor(() => expect(resolveOlderPage1).toBeDefined())

    // Simulate the thread query's reactive data getter throwing NotReadyError
    // while loadOlder is awaiting fetchAllComputerActions (post-fetch read)
    // and again when a second loadOlder starts (pre-fetch read).
    const origDataDesc = Object.getOwnPropertyDescriptor(api.query, "data")
    Object.defineProperty(api.query, "data", {
      configurable: true,
      get() {
        throw new NotReadyError(undefined)
      },
    })
    try {
      expect(() => untrack(() => queryData(api.query)?.actions)).toThrow(
        NotReadyError
      )

      resolveOlderPage1({
        actions: [
          makeAction("a2", "thread-pending"),
          makeAction("a1", "thread-pending"),
        ],
        nextBefore: "a1",
      })
      await expect(loadOlder1).resolves.toBeUndefined()
      expect(api.nextBefore()).toBe("a1")

      const loadOlder2 = api.loadOlder()
      await waitFor(() => expect(resolveOlderPage2).toBeDefined())
      resolveOlderPage2({
        actions: [makeAction("a0", "thread-pending")],
      })
      await expect(loadOlder2).resolves.toBeUndefined()
      expect(api.nextBefore()).toBeUndefined()
    } finally {
      if (origDataDesc) {
        Object.defineProperty(api.query, "data", origDataDesc)
      } else {
        delete (api.query as { data?: unknown }).data
      }
    }

    await api.query.refetch()
    await waitFor(() =>
      expect(api.actions().map((a) => a.id)).toEqual([
        "a6",
        "a5",
        "a4",
        "a3",
        "a2",
        "a1",
        "a0",
      ])
    )
  })

  it("normalizes cloud:<uuid> primaryComputerId to cached defaultComputerId in useSelectChatComputer", async () => {
    const threadCloudId = "cloud:bbbbbbbb-51be-4a62-9a14-27c68b11e301"
    const accountCloudId = "cloud:aaaaaaaa-51be-4a62-9a14-27c68b11e301"
    const macId = "host:11111111-1111-4111-8111-111111111111"

    const initialList: ComputersList = {
      threadId: "thread-beta",
      kgId: "",
      selectedComputerId: threadCloudId,
      primaryComputerId: threadCloudId,
      defaultComputerId: threadCloudId,
      computers: [
        {
          id: threadCloudId,
          kind: "cloud",
          name: "Cloud computer",
          displayName: "Cloud computer",
          platform: "linux",
          presence: "running",
          online: true,
          enabled: true,
          selected: true,
          isPrimary: true,
          capabilities: {
            screen: true,
            input: true,
            browserCdp: true,
            shell: true,
          },
        },
        {
          id: macId,
          hostId: "11111111-1111-4111-8111-111111111111",
          kind: "local",
          name: "MacBook Pro",
          displayName: "MacBook Pro",
          platform: "darwin",
          presence: "online",
          online: true,
          enabled: true,
          selected: false,
          isPrimary: false,
          capabilities: {
            screen: true,
            input: true,
            browserCdp: false,
            shell: false,
          },
        },
      ],
    }

    const cacheKey = [...computersQueryKey("thread-beta", ""), "user-1"]
    queryClient.setQueryData(cacheKey, initialList)

    mocks.fetchDittoAPIOrThrow.mockImplementation((url: string) => {
      if (url === "/api/v5/computers/selection") {
        return Promise.resolve({
          threadId: "thread-beta",
          kgId: "",
          selectedComputerId: macId,
          primaryComputerId: accountCloudId,
          defaultComputerId: threadCloudId,
        })
      }
      return Promise.reject(new Error(`Unexpected request: ${url}`))
    })

    let mutation!: ReturnType<typeof useSelectChatComputer>
    function Harness() {
      mutation = useSelectChatComputer(
        () => "thread-beta",
        () => ""
      )
      return null
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))

    // @tanstack/solid-query v6 `mutate` returns a Promise (no `mutateAsync`).
    await mutation.mutate(macId)

    const cached = queryClient.getQueryData<ComputersList>(cacheKey)
    expect(cached).toBeDefined()
    expect(cached?.selectedComputerId).toBe(macId)
    expect(cached?.primaryComputerId).toBe(threadCloudId)
    const cloudEntry = cached?.computers.find((c) => c.id === threadCloudId)
    const macEntry = cached?.computers.find((c) => c.id === macId)
    expect(cloudEntry?.isPrimary).toBe(true)
    expect(cloudEntry?.selected).toBe(false)
    expect(macEntry?.isPrimary).toBe(false)
    expect(macEntry?.selected).toBe(true)

    // When the server confirms a rotated defaultComputerId, prefer it over the
    // stale cached default for both defaultComputerId and cloud: primary
    // normalization.
    const rotatedCloudId = "cloud:cccccccc-51be-4a62-9a14-27c68b11e301"
    mocks.fetchDittoAPIOrThrow.mockImplementation((url: string) => {
      if (url === "/api/v5/computers/selection") {
        return Promise.resolve({
          threadId: "thread-beta",
          kgId: "",
          selectedComputerId: rotatedCloudId,
          primaryComputerId: accountCloudId,
          defaultComputerId: rotatedCloudId,
        })
      }
      return Promise.reject(new Error(`Unexpected request: ${url}`))
    })

    await mutation.mutate(rotatedCloudId)

    const updated = queryClient.getQueryData<ComputersList>(cacheKey)
    expect(updated?.defaultComputerId).toBe(rotatedCloudId)
    expect(updated?.primaryComputerId).toBe(rotatedCloudId)
    expect(updated?.selectedComputerId).toBe(rotatedCloudId)
  })
})
