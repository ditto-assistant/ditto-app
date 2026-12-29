/// <reference lib="dom" />
import { cleanup, render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  finishSharedAgentsLoading,
  getSharedAgentForThread,
  isSharedAgentsLoading,
  isSharedAgentsSettling,
  setSharedAgentsRegistry,
  setSharedAgentsSettling,
} from "@/api/agentShares"
import { getNotificationIds } from "@/components/notifications/notificationList"
import { DittoBackendError } from "@/types/errors"
import {
  SHARED_AGENTS_WAIT_MS,
  SharedAgentsSync,
  useSharedAgentsWithMe,
} from "./useAgentShares"
import { ThreadProvider, useThreads } from "./useThreads"

const mocks = vi.hoisted(() => ({
  kgID: "",
  flag: () => true as boolean,
  flagsPending: () => false as boolean,
  version: () => 0,
  fetch: vi.fn<(url: string) => Promise<unknown>>(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "guest" }),
    accountScopedStateVersion: mocks.version,
  }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => mocks.flag(),
  useFeatures: () => ({
    get isPending() {
      return mocks.flagsPending()
    },
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kgID,
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openThread: vi.fn() }),
}))
vi.mock("@/lib/firebase", () => ({
  getActiveAuth: () => ({ currentUser: { uid: "guest" } }),
}))
vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://preview-api.example",
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (url: unknown) =>
    mocks.fetch(String(typeof url === "function" ? url("guest") : url)),
}))

const agent = (ownerAccountAnswers = true) => ({
  id: "shared-agent",
  ownerUid: "owner",
  name: "Trip planner",
  mainThreadId: "shared-thread",
  shareId: "share",
  ownerAccountAnswers,
})
let refs = 0
const refusal = (status: number) =>
  new DittoBackendError({ status, message: "no", ref: `req-${++refs}` })

const directory = (url: string): Promise<unknown> => {
  if (url.includes("/items/")) return Promise.reject(refusal(404))
  if (url.includes("/counts"))
    return Promise.resolve({
      total: 0,
      pinnedTotal: 0,
      unreadTotal: 0,
      unreadMessages: 0,
      agentsTotal: 0,
      providers: [],
    })
  return Promise.resolve({
    items: [],
    nextCursor: "",
    agents: [],
    agentsTotal: 0,
    agentNextCursor: "",
    total: 0,
    unreadMessages: 0,
    pinned: {
      items: [],
      nextCursor: "",
      total: 0,
      returned: 0,
      hasMore: false,
    },
    warnings: [],
  })
}
const isList = (url: string) => url.includes("shared-with-me")
const lookups = () =>
  mocks.fetch.mock.calls.filter(([url]) => url.includes("/items/")).length

const answerList = (list: () => Promise<unknown>) =>
  mocks.fetch.mockImplementation((url) =>
    isList(url) ? list() : directory(url)
  )

let client: QueryClient
const tick = async (ms = 0) => {
  await vi.advanceTimersByTimeAsync(ms)
  flush()
}

/** The signed-in app on a phone: no sidebar is mounted. */
function mountApp(open: string) {
  let threads!: ReturnType<typeof useThreads>
  const Probe = () => {
    threads = useThreads()
    return null
  }
  render(() => (
    <QueryClientProvider client={client}>
      <SharedAgentsSync />
      <ThreadProvider>
        <Probe />
      </ThreadProvider>
    </QueryClientProvider>
  ))
  threads.setActiveThreadId(open)
  flush()
  return () => threads.activeThreadId()
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  mocks.kgID = ""
  mocks.flag = () => true
  mocks.flagsPending = () => false
  mocks.fetch.mockReset()
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
})
afterEach(() => {
  cleanup()
  client.clear()
  setSharedAgentsRegistry([])
  setSharedAgentsSettling(false)
  finishSharedAgentsLoading()
  vi.useRealTimers()
})

describe("SharedAgentsSync", () => {
  it("keeps a reloaded shared chat open where no sidebar is mounted", async () => {
    answerList(async () => ({ agents: [agent()] }))
    const active = mountApp("shared-thread")
    await tick(50)
    await tick(50)
    expect(active()).toBe("shared-thread")
    expect(getSharedAgentForThread("shared-thread")?.name).toBe("Trip planner")
    expect(lookups()).toBe(0)
  })

  it("holds the lookup while the feature flags are still loading", async () => {
    const [pending, setPending] = createSignal(true)
    mocks.flagsPending = pending
    mocks.flag = () => !pending()
    answerList(async () => ({ agents: [agent()] }))
    const active = mountApp("shared-thread")
    await tick(500)
    expect(lookups()).toBe(0)
    setPending(false)
    flush()
    await tick(50)
    await tick(50)
    expect(active()).toBe("shared-thread")
    expect(lookups()).toBe(0)
  })

  it("lets other chats load after a short wait for a slow list", async () => {
    answerList(() => new Promise(() => {}))
    mountApp("other-thread")
    await tick(SHARED_AGENTS_WAIT_MS - 100)
    expect(lookups()).toBe(0)
    await tick(200)
    expect(isSharedAgentsLoading()).toBe(false)
    expect(isSharedAgentsSettling()).toBe(false)
    await tick()
    expect(lookups()).toBeGreaterThan(0)
  })

  it("does not wait for the list in a shared Space", async () => {
    mocks.kgID = "space-1"
    answerList(() => new Promise(() => {}))
    mountApp("other-thread")
    await tick(50)
    expect(lookups()).toBeGreaterThan(0)
  })

  it("returns to the shared chat when a slow list arrives", async () => {
    const notice = "err:chat-unreadable-shared-thread"
    const list = Promise.withResolvers<unknown>()
    answerList(() => list.promise)
    const active = mountApp("shared-thread")
    await tick(SHARED_AGENTS_WAIT_MS + 100)
    await tick(50)
    expect(active()).toBeNull()
    expect(getNotificationIds()).toContain(notice)
    list.resolve({ agents: [agent()] })
    await tick(50)
    await tick(50)
    expect(active()).toBe("shared-thread")
    expect(getNotificationIds()).not.toContain(notice)
    await tick(500)
    expect(active()).toBe("shared-thread")
  })

  it("asks again every minute, so an open chat learns of a change", async () => {
    let answers = false
    answerList(async () => ({ agents: [agent(answers)] }))
    mountApp("shared-thread")
    await tick(50)
    const answer = () =>
      getSharedAgentForThread("shared-thread")?.ownerAccountAnswers
    expect(answer()).toBe(false)
    answers = true
    await tick(61_000)
    await tick()
    expect(answer()).toBe(true)
  })

  it.each([401, 403])("empties the list on %i", async (status) => {
    let refused = false
    answerList(async () => {
      if (refused) throw refusal(status)
      return { agents: [agent()] }
    })
    mountApp("main")
    await tick(50)
    expect(getSharedAgentForThread("shared-thread")).toBeDefined()
    refused = true
    await tick(61_000)
    await tick()
    expect(getSharedAgentForThread("shared-thread")).toBeUndefined()
  })

  it("keeps the list through a server error", async () => {
    let down = false
    answerList(async () => {
      if (down) throw refusal(503)
      return { agents: [agent()] }
    })
    mountApp("main")
    await tick(50)
    down = true
    await tick(61_000)
    await tick()
    expect(getSharedAgentForThread("shared-thread")).toBeDefined()
  })

  it("keeps the registry when a sidebar that reads the list unmounts", async () => {
    answerList(async () => ({ agents: [agent()] }))
    const [open, setOpen] = createSignal(true)
    const Sidebar = () => {
      useSharedAgentsWithMe()
      return null
    }
    render(() => (
      <QueryClientProvider client={client}>
        <SharedAgentsSync />
        <Show when={open()}>
          <Sidebar />
        </Show>
      </QueryClientProvider>
    ))
    await tick(50)
    setOpen(false)
    flush()
    await tick(50)
    expect(getSharedAgentForThread("shared-thread")).toBeDefined()
  })
})
