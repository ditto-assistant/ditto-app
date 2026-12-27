import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  fetchConversationHistoryPage,
  resetConversationFeedAvailability,
} from "./conversationFeed"

const state = vi.hoisted(() => ({
  base: "https://first-api.test",
  fetch: vi.fn(),
}))
vi.mock("@/lib/apiBase", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/apiBase")>()),
  getAPIBaseURL: () => state.base,
}))
vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => state.base,
  BASE_URL: "https://first-api.test",
}))
vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: (
    url: string | ((uid: string) => string),
    init: RequestInit
  ) =>
    state.fetch(
      typeof url === "function" ? state.base + url("test-user") : url,
      init
    ),
  fetchWithDittoHeadersForUser: (...args: unknown[]) => state.fetch(...args),
  waitForAuthReady: vi.fn(),
}))

const options = {
  uid: "test-user",
  graphID: "graph-a",
  sessionID: "thread-a",
  cursor: "older",
  excludeConnectorBatches: true,
}
const legacyPage = () =>
  new Response(
    JSON.stringify({
      items: [
        {
          id: "saved-pair",
          timestamp: "2026-11-19T00:00:00Z",
          input: [],
          output: [],
        },
      ],
      nextCursor: "next",
    }),
    { headers: { "Content-Type": "application/json" } }
  )

beforeEach(() => {
  state.fetch.mockReset()
  state.base = "https://first-api.test"
  resetConversationFeedAvailability()
})

describe("conversation feed availability", () => {
  it.each(["text/html", "Text/HTML; charset=utf-8"])(
    "falls back on a successful non-JSON %s response and tries v5 again",
    async (contentType) => {
      state.fetch
        .mockResolvedValueOnce(
          new Response("<!doctype html><html>App shell</html>", {
            headers: { "Content-Type": contentType },
          })
        )
        .mockResolvedValueOnce(legacyPage())
      const signal = new AbortController().signal
      const result = await fetchConversationHistoryPage({ ...options, signal })
      expect(result.items.map((item) => item.id)).toEqual(["saved-pair"])
      expect(result.nextCursor).toBe("next")
      const [v5, v2] = state.fetch.mock.calls.map(([url]) => new URL(url))
      expect(v5.pathname).toBe("/api/v5/users/test-user/conversations")
      expect(v2.pathname).toBe("/api/v2/users/test-user/conversations")
      expect(Object.fromEntries(v2.searchParams)).toEqual({
        limit: "5",
        cursor: "older",
        session_id: "thread-a",
        excludeConnectorBatches: "true",
        kg: "graph-a",
      })
      expect(state.fetch.mock.calls[1][1].signal).toBe(signal)
      state.fetch.mockResolvedValueOnce(
        new Response('{"items":[]}', {
          headers: { "Content-Type": "application/json" },
        })
      )
      await fetchConversationHistoryPage({ ...options, refreshSize: 12 })
      const retry = new URL(state.fetch.mock.calls[2][0])
      expect(retry.pathname).toContain("/api/v5/")
      expect(retry.searchParams.get("limit")).toBe("12")
      expect(state.fetch).toHaveBeenCalledTimes(3)
    }
  )

  it.each([
    [200, "application/json", "not JSON"],
    [200, "text/plain", "not JSON"],
    [200, "text/html", '{"items":"wrong shape"}'],
    [500, "text/html", "<html>Server error</html>"],
    [401, "text/html", "<html>Sign in</html>"],
    [
      404,
      "application/json",
      '{"status":404,"code":"conversation_missing","message":"Missing pair"}',
    ],
  ])(
    "does not downgrade a real failure (%s %s)",
    async (status, contentType, body) => {
      state.fetch.mockResolvedValueOnce(
        new Response(body, {
          status,
          headers: { "Content-Type": contentType },
        })
      )
      await expect(
        fetchConversationHistoryPage(options)
      ).rejects.toBeInstanceOf(Error)
      expect(state.fetch).toHaveBeenCalledTimes(1)
    }
  )

  it("remembers the router's plain 404 for that backend only", async () => {
    state.fetch
      .mockResolvedValueOnce(
        new Response("404 page not found", { status: 404 })
      )
      .mockResolvedValueOnce(legacyPage())
    expect((await fetchConversationHistoryPage(options)).items[0].id).toBe(
      "saved-pair"
    )
    state.fetch.mockResolvedValueOnce(legacyPage())
    await fetchConversationHistoryPage(options)
    expect(new URL(state.fetch.mock.calls[2][0]).pathname).toContain("/api/v2/")
    state.base = "https://second-api.test"
    state.fetch.mockResolvedValueOnce(
      new Response('{"items":[]}', {
        headers: { "Content-Type": "application/json" },
      })
    )
    await fetchConversationHistoryPage(options)
    expect(state.fetch.mock.calls[3][0]).toContain(
      "https://second-api.test/api/v5/"
    )
  })
})
