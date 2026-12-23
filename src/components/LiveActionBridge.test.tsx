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
import {
  deferSurfaceLeave,
  registerSurfaceLeaveGuard,
} from "@/lib/surfaceLeaveGuard"
import { surfaceNavigationRequests } from "@/lib/surfaceNavigation"
import type { ConversationFeedScope } from "@/hooks/useConversationHistory"

const mocks = vi.hoisted(() => ({
  kgID: vi.fn((): string | undefined => ""),
  isSessionStreaming: vi.fn((_session: string, _graph?: string) => false),
  navigate: vi.fn(),
  applyView: vi.fn(),
  activeThreadId: vi.fn((): string | null => null),
  uid: vi.fn(() => "user-1"),
  accountVersion: vi.fn(() => 0),
  privateFeeds: new Set<string>(),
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
    applyView: mocks.applyView,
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
  useAuth: () => ({
    user: () => ({ uid: mocks.uid() }),
    accountScopedStateVersion: () => mocks.accountVersion(),
  }),
}))
vi.mock("@/contexts/ChatSocketContext", () => ({
  useChatSocket: () => ({ client: () => null }),
}))
vi.mock("@/contexts/LiveModeContext", () => ({
  useOptionalLiveMode: () => undefined,
}))
vi.mock("@/hooks/useConversationHistory", () => ({
  UNRESOLVED_GRAPH_SCOPE: "__unresolved_graph_scope__",
  useConversationHistory: () => ({
    resolveConversationFeedKey: (scope: ConversationFeedScope) => {
      if (
        scope.uid !== mocks.uid() ||
        scope.accountVersion !== mocks.accountVersion()
      )
        return null
      const key = ["conversations", scope.uid, scope.graphID, scope.sessionID]
      return mocks.privateFeeds.has(JSON.stringify(key))
        ? [...key, "connector-private"]
        : key
    },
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
  mocks.applyView.mockReset()
  mocks.activeThreadId.mockReturnValue(null)
  mocks.kgID.mockReturnValue("")
  mocks.isSessionStreaming.mockReset()
  mocks.isSessionStreaming.mockReturnValue(false)
  mocks.uid.mockReturnValue("user-1")
  mocks.accountVersion.mockReturnValue(0)
  mocks.privateFeeds.clear()
  history.replaceState({ _depth: 0 }, "", "/")
})

afterEach(() => {
  queryClient.clear()
})

describe("LiveActionBridge reply reading", () => {
  it.each([false, true])(
    "reads the native connector private reply from its captured scope (ordinary cache present: %s)",
    async (ordinaryCachePresent) => {
      mocks.kgID.mockReturnValue("graph-native")
      const driver = mountBridge()
      const threadId = "external:groupme-account-conversation"
      mocks.activeThreadId.mockReturnValue(threadId)
      const watcher = driver.watchReply({
        threadId,
        text: "Summarize this chat",
      })
      // Classification can finish after the watcher is created. Read the
      // provider's current decision for the captured target when completing.
      mocks.privateFeeds.add(
        JSON.stringify(["conversations", "user-1", "graph-native", threadId])
      )
      queryClient.setQueryData(
        [
          "conversations",
          "user-1",
          "graph-native",
          threadId,
          "connector-private",
        ],
        {
          pages: [
            { items: [pair("Summarize this chat", "The private summary.")] },
          ],
          pageParams: [""],
        }
      )
      // The ordinary cache can retain an older imported projection. It must
      // not replace the private reply, even after the person changes scope.
      if (ordinaryCachePresent)
        queryClient.setQueryData(
          ["conversations", "user-1", "graph-native", threadId],
          {
            pages: [
              { items: [pair("Summarize this chat", "Old ordinary reply.")] },
            ],
            pageParams: [""],
          }
        )
      mocks.activeThreadId.mockReturnValue("another-thread")
      mocks.kgID.mockReturnValue("another-graph")
      await expect(
        watcher.wait({ status: "completed" }, 75_000)
      ).resolves.toEqual({ text: "The private summary.", status: "completed" })
    }
  )

  it("reads the ordinary reply after private classification is disabled, retaining its old cache", async () => {
    const driver = mountBridge()
    const key = ["conversations", "user-1", "", "thread-1"]
    mocks.privateFeeds.add(JSON.stringify(key))
    const watcher = driver.watchReply({
      threadId: "thread-1",
      text: "new prompt",
    })
    queryClient.setQueryData(
      ["conversations", "user-1", "", "thread-1", "connector-private"],
      {
        pages: [{ items: [pair("new prompt", "Old private reply.")] }],
        pageParams: [""],
      }
    )
    queryClient.setQueryData(["conversations", "user-1", "", "thread-1"], {
      pages: [{ items: [pair("new prompt", "The ordinary reply.")] }],
      pageParams: [""],
    })
    mocks.privateFeeds.delete(JSON.stringify(key))
    await expect(
      watcher.wait({ status: "completed" }, 75_000)
    ).resolves.toEqual({ text: "The ordinary reply.", status: "completed" })
  })

  it.each(["uid", "accountVersion"] as const)(
    "does not read a captured account feed after %s changes",
    async (changed) => {
      const driver = mountBridge()
      const watcher = driver.watchReply({
        threadId: "thread-1",
        text: "old prompt",
      })
      queryClient.setQueryData(["conversations", "user-1", "", "thread-1"], {
        pages: [{ items: [pair("old prompt", "Old account reply.")] }],
        pageParams: [""],
      })
      if (changed === "uid") mocks.uid.mockReturnValue("user-2")
      else mocks.accountVersion.mockReturnValue(1)
      await expect(
        watcher.wait({ status: "completed" }, 75_000)
      ).resolves.toEqual({ text: "", status: "completed" })
    }
  )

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

describe("LiveActionBridge navigation announcements (DITTO-3169)", () => {
  it.each([true, false])(
    "announces a guarded Live Mode route only once it is approved (approved: %s)",
    async (allowed) => {
      // The router's leave guard runs inside navigate(), as useBeforeLeave does.
      let landed = 0
      mocks.navigate.mockImplementation(() => {
        if (deferSurfaceLeave(() => (landed += 1))) return
        landed += 1
      })
      let resolve!: (value: boolean) => void
      const pending = new Promise<boolean>((done) => {
        resolve = done
      })
      const unregister = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave: () => pending,
      })
      try {
        const driver = mountBridge()
        const before = surfaceNavigationRequests()
        const moved = driver.navigate({
          key: "settings",
          label: "Settings",
          description: "",
          aliases: [],
          target: { kind: "route", path: "/settings" },
        })
        expect(surfaceNavigationRequests()).toBe(before)
        resolve(allowed)
        await pending
        await Promise.resolve()
        expect(landed).toBe(allowed ? 1 : 0)
        expect(surfaceNavigationRequests()).toBe(before + (allowed ? 1 : 0))
        await moved
      } finally {
        unregister()
      }
    }
  )

  it("does not parse app-detail or messaging-app routes when FLAG_APP_PAGE_URLS is off", async () => {
    history.replaceState({ _depth: 0 }, "", "/chat")
    const driver = mountBridge()
    await driver.navigate({
      key: "apps-detail",
      label: "Apps",
      description: "",
      aliases: [],
      target: {
        kind: "view",
        path: "/settings/apps/slack?sidebar=closed",
      },
    })
    expect(mocks.applyView).toHaveBeenCalledWith(
      {
        surface: "settings",
        threadId: null,
        settingsTab: "apps",
        memoriesTab: null,
      },
      { announce: true }
    )

    mocks.applyView.mockReset()
    await driver.navigate({
      key: "apps-alias",
      label: "Apps",
      description: "",
      aliases: [],
      target: { kind: "view", path: "/apps/slack" },
    })
    expect(mocks.applyView).toHaveBeenCalledWith(
      {
        surface: "chat",
        threadId: null,
        settingsTab: null,
        memoriesTab: null,
      },
      { announce: true }
    )
  })
})
