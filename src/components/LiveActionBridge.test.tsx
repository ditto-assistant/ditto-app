import { render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import LiveActionBridge, {
  HISTORY_STEP_TIMEOUT_MS,
} from "@/components/LiveActionBridge"
import {
  type LiveActionDriver,
  liveActionDriver,
} from "@/lib/liveClientActions"
import type { Memory } from "@/types/memory"

const mocks = vi.hoisted(() => ({
  kgID: vi.fn((): string | undefined => ""),
  isSessionStreaming: vi.fn((_session: string, _graph?: string) => false),
  navigate: vi.fn(),
  activeThreadId: vi.fn((): string | null => null),
}))

vi.mock("@solidjs/router", () => ({
  useLocation: () => ({
    get pathname() {
      return window.location.pathname
    },
    get key() {
      return ""
    },
  }),
  useNavigate: () => mocks.navigate,
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    surface: () => "chat",
    settingsTab: () => "general",
    memoriesTab: () => "map",
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadId(),
    sessions: () => [],
    sidebarAgents: () => [],
    registerThreadMetadata: vi.fn(),
  }),
}))
vi.mock("@/hooks/useChatAgents", () => ({
  CHAT_AGENTS_QUERY_KEY: "chatAgents",
  useChatAgents: () => ({ isSuccess: false, data: undefined }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kgID(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/contexts/ChatSocketContext", () => ({
  useChatSocket: () => ({ client: () => null }),
}))
vi.mock("@/hooks/useConversationHistory", () => ({
  UNRESOLVED_GRAPH_SCOPE: "__unresolved_graph_scope__",
  useConversationHistory: () => ({
    isSessionStreaming: (session: string, graph?: string) =>
      mocks.isSessionStreaming(session, graph),
    messages: () => [],
  }),
}))

let queryClient: QueryClient

function mountBridge(): LiveActionDriver {
  render(() => (
    <QueryClientProvider client={queryClient}>
      <LiveActionBridge />
    </QueryClientProvider>
  ))
  const driver = liveActionDriver()
  if (!driver) throw new Error("bridge did not register")
  return driver
}

const pair = (prompt: string, reply: string): Memory => ({
  id: prompt,
  timestamp: new Date("2026-10-23T10:00:00Z"),
  input: [{ type: "text", content: prompt }],
  output: [{ type: "text", content: reply }],
})

beforeEach(() => {
  queryClient = new QueryClient()
  mocks.navigate.mockReset()
  mocks.activeThreadId.mockReturnValue(null)
  mocks.kgID.mockReturnValue("")
  mocks.isSessionStreaming.mockReset()
  mocks.isSessionStreaming.mockReturnValue(false)
  history.replaceState({ _depth: 0 }, "", "/")
})

afterEach(() => {
  queryClient.clear()
})

describe("LiveActionBridge reply reading", () => {
  it("reads the finished reply from the thread it was sent to after the user moved on", async () => {
    const driver = mountBridge()
    mocks.activeThreadId.mockReturnValue("thread-ops")
    const watcher = driver.watchReply({
      threadId: "thread-ops",
      text: "Summarize the plan",
    })
    queryClient.setQueryData(["conversations", "user-1", "", "thread-ops"], {
      pages: [{ items: [pair("Summarize the plan", "The plan is ready.")] }],
      pageParams: [""],
    })
    // The user switched to another thread before the reply finished.
    mocks.activeThreadId.mockReturnValue("thread-other")
    await expect(
      watcher.wait({ status: "completed" }, 75_000)
    ).resolves.toEqual({ text: "The plan is ready.", status: "completed" })
  })
})

describe("LiveActionBridge reply reading while the graph is unresolved", () => {
  it("reads the feed under the store's unresolved scope", async () => {
    mocks.kgID.mockReturnValue(undefined)
    const driver = mountBridge()
    const watcher = driver.watchReply({ threadId: "thread-1", text: "hello" })
    queryClient.setQueryData(
      ["conversations", "user-1", "__unresolved_graph_scope__", "thread-1"],
      { pages: [{ items: [pair("hello", "Hi there.")] }], pageParams: [""] }
    )
    await expect(
      watcher.wait({ status: "completed" }, 75_000)
    ).resolves.toEqual({ text: "Hi there.", status: "completed" })
  })
})

describe("LiveActionBridge streaming fallback", () => {
  afterEach(() => vi.useRealTimers())

  it("checks streaming in the graph the send landed in after the user switches graphs", async () => {
    vi.useFakeTimers()
    mocks.kgID.mockReturnValue("graph-a")
    const driver = mountBridge()
    const watcher = driver.watchReply({ threadId: "thread-1", text: "hi" })
    const wait = watcher.wait({ status: "started" }, 75_000)
    // The user moves to another graph while the reply streams.
    mocks.kgID.mockReturnValue("graph-b")
    mocks.isSessionStreaming.mockImplementation(
      (_session, graph) => graph === "graph-a"
    )
    await vi.advanceTimersByTimeAsync(1000)
    mocks.isSessionStreaming.mockReturnValue(false)
    await vi.advanceTimersByTimeAsync(1000)
    await expect(wait).resolves.toMatchObject({ status: "completed" })
    expect(mocks.isSessionStreaming).toHaveBeenCalledWith("thread-1", "graph-a")
  })
})

describe("LiveActionBridge history steps", () => {
  afterEach(() => vi.useRealTimers())

  function atDepth(depth: number, path: string) {
    history.pushState({ _depth: depth }, "", path)
  }

  it("reports a step that landed even though popstate never arrived", async () => {
    vi.useFakeTimers()
    const driver = mountBridge()
    atDepth(1, "/friends")
    // The traversal happens, but its popstate is lost or delayed.
    mocks.navigate.mockImplementation(() =>
      history.replaceState({ _depth: 0 }, "", "/")
    )
    const step = driver.history("back")
    await vi.advanceTimersByTimeAsync(HISTORY_STEP_TIMEOUT_MS + 200)
    await expect(step).resolves.not.toBeNull()
    expect(mocks.navigate).toHaveBeenCalledWith(-1)
  })

  it("reports no step when the entry never changed", async () => {
    vi.useFakeTimers()
    const driver = mountBridge()
    atDepth(1, "/friends")
    const step = driver.history("back")
    await vi.advanceTimersByTimeAsync(HISTORY_STEP_TIMEOUT_MS + 200)
    await expect(step).resolves.toBeNull()
  })

  it("never steps past the first entry this document loaded", async () => {
    const driver = mountBridge()
    await expect(driver.history("back")).resolves.toBeNull()
    expect(mocks.navigate).not.toHaveBeenCalled()
  })
})
