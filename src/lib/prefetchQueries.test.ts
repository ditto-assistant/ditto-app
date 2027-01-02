import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { prefetchQueries } from "./prefetchQueries"
import { getConversationCount } from "@/api/userContent"
import { queryClient } from "./queryClient"
import {
  clearAllAgentsHomeSnapshots,
  readAgentsHomeSnapshot,
  writeAgentsHomeCountsSnapshot,
  writeAgentsHomeDirectorySnapshot,
} from "./agentsHomeSnapshot"
import {
  clearAllMainFeedSnapshots,
  readMainFeedSnapshot,
} from "./mainFeedSnapshot"

const mocks = vi.hoisted(() => ({
  currentUid: "user-1" as string | null,
  fetchConversationHistoryPage: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
  getUser: vi.fn(),
  prefetchAccountMentionSources: vi.fn(),
  prefetchMentionSources: vi.fn(),
}))

vi.mock("@/lib/firebase", () => ({
  getActiveAuth: () => ({
    currentUser: mocks.currentUid ? { uid: mocks.currentUid } : null,
  }),
}))

vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "http://localhost:3400",
}))

vi.mock("@/api/conversationFeed", () => ({
  fetchConversationHistoryPage: mocks.fetchConversationHistoryPage,
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: mocks.fetchDittoAPIOrThrow,
}))

vi.mock("@/api/getUser", () => ({
  getUser: mocks.getUser,
}))

vi.mock("@/api/services", () => ({
  getPromptModels: vi.fn(async () => ({ ok: { models: [] } })),
}))

vi.mock("@/api/userContent", () => ({
  getConversationCount: vi.fn(async () => 0),
}))

vi.mock("@/lib/prefetchMentionSources", () => ({
  prefetchAccountMentionSources: mocks.prefetchAccountMentionSources,
  prefetchMentionSources: mocks.prefetchMentionSources,
}))

vi.mock(
  "@/components/modals/PersonalityAssessments/hooks/usePersonalityAssessments",
  () => ({
    fetchAssessmentsFromAPI: vi.fn(async () => []),
    personalityKeys: { assessments: (uid: string) => ["personality", uid] },
  })
)

describe("prefetchQueries", () => {
  let scheduledIdle: IdleRequestCallback | null = null
  const originalRequestIdleCallback = window.requestIdleCallback

  beforeEach(() => {
    localStorage.clear()
    clearAllMainFeedSnapshots()
    clearAllAgentsHomeSnapshots()
    queryClient.clear()
    mocks.currentUid = "user-1"
    mocks.fetchConversationHistoryPage.mockReset()
    mocks.fetchDittoAPIOrThrow.mockReset()
    mocks.getUser.mockReset()
    mocks.prefetchAccountMentionSources.mockReset()
    mocks.prefetchMentionSources.mockReset()
    window.history.replaceState(null, "", "/")
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({ has_accepted: true })
    mocks.getUser.mockResolvedValue({ ok: { uid: "user-1" } })
    scheduledIdle = null
    window.requestIdleCallback = ((cb: IdleRequestCallback) => {
      scheduledIdle = cb
      return 1
    }) as typeof window.requestIdleCallback
  })

  afterEach(() => {
    window.requestIdleCallback = originalRequestIdleCallback
  })

  it("encodes reserved characters in uid when prefetching ToS status", async () => {
    mocks.currentUid = "user/with?reserved#chars"
    mocks.fetchConversationHistoryPage.mockResolvedValue({
      items: [],
      nextCursor: "",
    })
    const tosPath = Promise.withResolvers<string>()
    mocks.fetchDittoAPIOrThrow.mockImplementation(async (path: string) => {
      if (path.endsWith("/tos-status")) tosPath.resolve(path)
      return { has_accepted: true }
    })

    prefetchQueries("ignored")
    expect(await tosPath.promise).toBe(
      "/api/v2/users/user%2Fwith%3Freserved%23chars/tos-status"
    )
  })

  it("does not cache or snapshot feed data if the active account changes mid-fetch", async () => {
    const fetchStarted = Promise.withResolvers<void>()
    const fetchResult = Promise.withResolvers<{
      items: Array<{
        id: string
        timestamp: Date
        input: Array<{ type: "text"; content: string }>
        output: Array<{ type: "text"; content: string }>
      }>
      nextCursor: string
    }>()
    mocks.fetchConversationHistoryPage.mockImplementation(() => {
      fetchStarted.resolve()
      return fetchResult.promise
    })

    const feedSettled = Promise.withResolvers<string>()
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      const key = event.query.queryKey
      if (
        key[0] === "conversations" &&
        key[1] === "user-1" &&
        event.query.state.status === "error"
      ) {
        feedSettled.resolve(event.query.state.status)
      }
    })

    try {
      prefetchQueries("user-1")
      await fetchStarted.promise

      // Switch active account while the in-flight request is still pending.
      mocks.currentUid = "user-2"
      fetchResult.resolve({
        items: [
          {
            id: "pair-from-user-2",
            timestamp: new Date(1_700_000_000_000),
            input: [{ type: "text", content: "Private" }],
            output: [{ type: "text", content: "Reply" }],
          },
        ],
        nextCursor: "",
      })

      expect(await feedSettled.promise).toBe("error")
      expect(
        queryClient.getQueryData(["conversations", "user-1", "", "main"])
      ).toBeUndefined()
      expect(readMainFeedSnapshot("user-1", 1_700_000_000_000)).toBeNull()
      expect(readMainFeedSnapshot("user-2", 1_700_000_000_000)).toBeNull()
    } finally {
      unsubscribe()
    }
  })

  it("repeats critical prefetches for a new active UID that switches in before idle", async () => {
    mocks.currentUid = "user-1"
    const user2TosPath = Promise.withResolvers<string>()
    const user2Feed = Promise.withResolvers<string>()
    mocks.fetchConversationHistoryPage.mockImplementation(
      async ({ uid }: { uid: string }) => {
        if (uid === "user-2") user2Feed.resolve(uid)
        return { items: [], nextCursor: "" }
      }
    )
    mocks.fetchDittoAPIOrThrow.mockImplementation(async (path: string) => {
      if (path === "/api/v2/users/user-2/tos-status") user2TosPath.resolve(path)
      return { has_accepted: true }
    })

    prefetchQueries("user-1")
    expect(scheduledIdle).not.toBeNull()

    // Switch accounts before the idle callback fires.
    mocks.currentUid = "user-2"
    scheduledIdle!({
      didTimeout: false,
      timeRemaining: () => 50,
    })

    expect(await user2Feed.promise).toBe("user-2")
    expect(await user2TosPath.promise).toBe("/api/v2/users/user-2/tos-status")
  })

  it("synchronously seeds agent directory and chat app counts from the local home snapshot and refreshes in the background", async () => {
    writeAgentsHomeDirectorySnapshot("user-1", "", {
      agents: [
        {
          id: "main",
          kind: "main",
          name: "Custom Ditto",
          mainThreadId: "main",
          kgId: "",
          status: "active",
          pinned: false,
          threadCount: 1,
          lastActivityAt: new Date("2026-11-28T10:00:00Z"),
          metadata: {},
          connections: [],
        },
      ],
      agentsTotal: 1,
      agentNextCursor: "",
    })
    writeAgentsHomeCountsSnapshot("user-1", "", {
      total: 10,
      pinnedTotal: 0,
      unreadTotal: 2,
      unreadMessages: 5,
      providers: [
        {
          provider: "telegram",
          total: 5,
          pinned: 0,
          unread: 2,
          unreadMessages: 5,
        },
      ],
      routers: [],
    })

    const directoryFetched = Promise.withResolvers<string>()
    const countsFetched = Promise.withResolvers<void>()
    mocks.fetchConversationHistoryPage.mockResolvedValue({
      items: [],
      nextCursor: "",
    })
    mocks.fetchDittoAPIOrThrow.mockImplementation(
      async (pathOrFn: string | (() => string)) => {
        const path = typeof pathOrFn === "function" ? pathOrFn() : pathOrFn
        if (path.includes("view=agents")) {
          directoryFetched.resolve(path)
          return {
            items: [],
            nextCursor: "",
            agents: [
              {
                id: "main",
                kind: "main",
                name: "Refreshed Ditto",
                mainThreadId: "main",
                kgId: "",
                status: "active",
                pinned: false,
                threadCount: 1,
                lastActivityAt: new Date("2026-11-28T10:05:00Z"),
                metadata: {},
                connections: [],
              },
            ],
            agentsTotal: 1,
            agentNextCursor: "",
            pinned: {
              items: [],
              nextCursor: "",
              total: 0,
              returned: 0,
              hasMore: false,
            },
            warnings: [],
          }
        }
        if (path.includes("/counts")) {
          countsFetched.resolve()
          return {
            total: 12,
            pinnedTotal: 0,
            unreadTotal: 3,
            unreadMessages: 8,
            providers: [
              {
                provider: "telegram",
                total: 6,
                pinned: 0,
                unread: 3,
                unreadMessages: 8,
              },
            ],
            routers: [],
          }
        }
        return { has_accepted: true }
      }
    )

    prefetchQueries("user-1")

    // Seeded synchronously before any network request settles.
    const seededDir = queryClient.getQueryData<{
      pages: Array<{ agents: Array<{ name: string }> }>
    }>(["sessions", "", "user-1", "agent-directory", ""])
    expect(seededDir?.pages[0]?.agents[0]?.name).toBe("Custom Ditto")

    const seededCounts = queryClient.getQueryData<{
      providers: Array<{ provider: string; unread?: number }>
    }>(["sessions", "", "user-1", "counts", ""])
    expect(seededCounts?.providers[0]?.provider).toBe("telegram")
    expect(seededCounts?.providers[0]?.unread).toBe(2)

    const [directoryPath] = await Promise.all([
      directoryFetched.promise,
      countsFetched.promise,
    ])
    expect(directoryPath).toContain("excludeConnectors=1")
    expect(directoryPath).not.toContain("provider=")
    await vi.waitFor(() => {
      const updated = readAgentsHomeSnapshot("user-1", "")
      expect(updated?.agents?.[0]?.name).toBe("Refreshed Ditto")
      expect(updated?.counts?.providers[0]?.unread).toBe(3)
    })
  })

  it("ignores legacy unscoped agent directory snapshots while keeping chat app counts on cold boot", async () => {
    const legacyKey = `ditto:agents-home:v1:${encodeURIComponent("http://localhost:3400")}:user-1:`
    localStorage.setItem(
      legacyKey,
      JSON.stringify({
        version: 1,
        savedAt: Date.now(),
        agents: [
          {
            id: "external:discord-1",
            kind: "connector",
            name: "Discord DM",
            mainThreadId: "external:discord-1",
            kgId: "",
            status: "active",
            pinned: false,
            threadCount: 1,
            lastActivityAt: "2026-11-28T10:00:00Z",
            metadata: { provider: "discord" },
            connections: [],
          },
        ],
        agentsTotal: 900,
        agentNextCursor: "legacy-unscoped-cursor",
        counts: {
          total: 10,
          pinnedTotal: 0,
          unreadTotal: 1,
          unreadMessages: 2,
          providers: [
            {
              provider: "discord",
              total: 10,
              pinned: 0,
              unread: 1,
              unreadMessages: 2,
            },
          ],
          routers: [],
        },
      })
    )

    const directoryFetched = Promise.withResolvers<string>()
    mocks.fetchConversationHistoryPage.mockResolvedValue({
      items: [],
      nextCursor: "",
    })
    mocks.fetchDittoAPIOrThrow.mockImplementation(
      async (pathOrFn: string | (() => string)) => {
        const path = typeof pathOrFn === "function" ? pathOrFn() : pathOrFn
        if (path.includes("view=agents")) {
          directoryFetched.resolve(path)
          return {
            items: [],
            nextCursor: "",
            agents: [
              {
                id: "agent-personal",
                kind: "chat",
                name: "Research Assistant",
                mainThreadId: "agent-personal-main",
                kgId: "",
                status: "active",
                pinned: false,
                threadCount: 1,
                lastActivityAt: new Date("2026-11-28T10:05:00Z"),
                metadata: {},
                connections: [],
              },
            ],
            agentsTotal: 1,
            agentNextCursor: "",
            pinned: {
              items: [],
              nextCursor: "",
              total: 0,
              returned: 0,
              hasMore: false,
            },
            warnings: [],
          }
        }
        return { has_accepted: true }
      }
    )

    prefetchQueries("user-1")

    // Legacy connector-only directory snapshot must not seed the excludeConnectors lane.
    expect(
      queryClient.getQueryData([
        "sessions",
        "",
        "user-1",
        "agent-directory",
        "",
      ])
    ).toBeUndefined()
    // Chat-app counts from the same snapshot still seed synchronously.
    expect(
      queryClient.getQueryData<{
        providers: Array<{ provider: string }>
      }>(["sessions", "", "user-1", "counts", ""])?.providers[0]?.provider
    ).toBe("discord")

    const path = await directoryFetched.promise
    expect(path).toContain("excludeConnectors=1")
    expect(path).not.toContain("provider=")
    await vi.waitFor(() => {
      expect(readAgentsHomeSnapshot("user-1", "")?.agents?.[0]?.name).toBe(
        "Research Assistant"
      )
    })
  })

  it("defers @ mention source warming to browser idle time rather than critical boot", () => {
    mocks.fetchConversationHistoryPage.mockResolvedValue({
      items: [],
      nextCursor: "",
    })

    prefetchQueries("user-1")

    // Must not block critical boot work synchronously.
    expect(mocks.prefetchMentionSources).not.toHaveBeenCalled()
    expect(scheduledIdle).not.toBeNull()

    scheduledIdle!({
      didTimeout: false,
      timeRemaining: () => 50,
    })

    // Refused for anyone else, should the account change before a retry.
    expect(mocks.getUser).toHaveBeenCalledWith("user-1")
    expect(getConversationCount).toHaveBeenCalledWith("user-1")
    // Warmed under the account's own key, which is the one the screen reads.
    expect(
      queryClient
        .getQueryCache()
        .findAll({ queryKey: ["memory-count"] })
        .map((query) => query.queryKey)
    ).toEqual([["memory-count", "", "user-1"]])
    expect(mocks.prefetchMentionSources).toHaveBeenCalledTimes(1)
    expect(mocks.prefetchMentionSources).toHaveBeenCalledWith({
      uid: "user-1",
      kgID: "",
      threadId: null,
      canWrite: true,
      includeWorkflows: true,
      includeFiles: true,
    })
  })

  it("warms only account mention sources during auth idle when a non-main ?graph= route is open", () => {
    window.history.replaceState(null, "", "/?graph=company-space")
    mocks.fetchConversationHistoryPage.mockResolvedValue({
      items: [],
      nextCursor: "",
    })

    prefetchQueries("user-1")
    scheduledIdle!({
      didTimeout: false,
      timeRemaining: () => 50,
    })

    expect(mocks.prefetchAccountMentionSources).toHaveBeenCalledTimes(1)
    expect(mocks.prefetchAccountMentionSources).toHaveBeenCalledWith("user-1")
    expect(mocks.prefetchMentionSources).not.toHaveBeenCalled()
  })

  it("prefetches the onboarding profile alongside ToS during critical boot", async () => {
    mocks.fetchConversationHistoryPage.mockResolvedValue({
      items: [],
      nextCursor: "",
    })
    const profileRequested = Promise.withResolvers<string>()
    mocks.fetchDittoAPIOrThrow.mockImplementation(async (path: string) => {
      if (path === "/api/v5/onboarding/profile") {
        profileRequested.resolve(path)
        return {
          exists: false,
          role: "",
          roleDetail: "",
          acquisition: {},
          lastTouch: {},
          steps: {},
          startedAt: null,
          completedAt: null,
          dismissedAt: null,
          revision: 0,
          credits: null,
        }
      }
      return { has_accepted: true }
    })

    prefetchQueries("user-1")
    expect(await profileRequested.promise).toBe("/api/v5/onboarding/profile")
  })
})
