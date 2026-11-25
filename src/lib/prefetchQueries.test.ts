import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { prefetchQueries } from "./prefetchQueries"
import { queryClient } from "./queryClient"
import {
  clearAllMainFeedSnapshots,
  readMainFeedSnapshot,
} from "./mainFeedSnapshot"

const mocks = vi.hoisted(() => ({
  currentUid: "user-1" as string | null,
  fetchConversationHistoryPage: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
  getUser: vi.fn(),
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
    queryClient.clear()
    mocks.currentUid = "user-1"
    mocks.fetchConversationHistoryPage.mockReset()
    mocks.fetchDittoAPIOrThrow.mockReset()
    mocks.getUser.mockReset()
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
})
