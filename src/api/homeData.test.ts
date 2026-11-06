import type { User } from "firebase/auth"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { HomeDataRequest } from "@/lib/homeDataRequests"
import { getHomeCalendarAccounts, requestHomeData } from "./homeData"

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  backend: "https://api.test",
}))
vi.mock("@/firebaseConfig", () => ({ getAPIBaseURL: () => mocks.backend }))
vi.mock("@/lib/fetch", () => ({ fetchWithDittoHeadersForUser: mocks.fetch }))
const user = { uid: "user-a" } as User
const from = "2026-10-06T00:00:00.000Z"
const to = "2026-11-05T00:00:00.000Z"
const fetchedAt = "2026-11-05T19:00:00.000Z"
const memory: HomeDataRequest = {
  id: "memory",
  kind: "memory_stats",
  from,
  to,
  timezone: "UTC",
  bucket: "day",
}
const calendar: HomeDataRequest = {
  id: "calendar",
  kind: "calendar",
  from,
  to,
  timezone: "UTC",
  q: "laser",
}
const envelope = { scope: "personal_account", status: "ready", fetchedAt }
const response = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200 })
const stats = () => ({
  kgID: "user_memories_user-a",
  timezone: "UTC",
  from,
  to,
  fetchedAt,
  bucket: "day",
  total: 2,
  buckets: [{ key: "2026-11-04", count: 2 }],
  measure: "recorded_memory_pairs",
  complete: true,
})
const accounts = () => ({
  ...envelope,
  accounts: [
    { id: "account-a", primary: true, selected: false },
    { id: "account-b", primary: false, selected: true },
  ],
})
const calendars = () => ({
  ...envelope,
  accountId: "account-b",
  calendars: [
    {
      id: "owned@example.test",
      title: "Primary",
      timezone: "America/Toronto",
      primary: true,
      accessRole: "owner",
    },
  ],
  truncated: false,
})
const events = () => ({
  ...envelope,
  accountId: "account-b",
  calendarId: "owned@example.test",
  timezone: "America/Toronto",
  from,
  to,
  truncated: false,
  events: [
    {
      id: "event-1",
      title: "Laser",
      start: { date: "2026-11-01" },
      end: { date: "2026-11-03" },
      status: "confirmed",
      sourceUrl: "https://calendar.google.com/event",
    },
  ],
})
const input = (request: HomeDataRequest = memory, graphId = "") => ({
  user,
  graphId,
  request,
  signal: new AbortController().signal,
})

beforeEach(() => {
  mocks.fetch.mockReset()
  mocks.backend = "https://api.test"
})

describe("fixed authenticated Home reads", () => {
  it("uses the same owned-account catalog for planning and Calendar reads", async () => {
    mocks.fetch.mockResolvedValueOnce(response(accounts()))
    const result = await getHomeCalendarAccounts({
      user,
      signal: new AbortController().signal,
    })
    expect(result).toEqual(accounts().accounts)
    expect(mocks.fetch.mock.calls[0][1]).toBe(
      "https://api.test/api/v5/home/calendar/accounts"
    )
  })
  it("captures the principal and validates the canonical graph, range, and authoritative counts", async () => {
    mocks.fetch.mockResolvedValueOnce(response(stats()))
    const result = await requestHomeData(input())
    expect(result).toMatchObject({
      status: "ready",
      kind: "memory_stats",
      total: 2,
    })
    if (result.status === "ready" && result.kind === "memory_stats") {
      expect(result.buckets).toHaveLength(30)
      expect(result.buckets[0]).toEqual({ key: "2026-10-06", count: 0 })
      expect(result.buckets.at(-1)).toEqual(stats().buckets[0])
    }
    expect(mocks.fetch.mock.calls[0][0]).toBe(user)
    const url = new URL(mocks.fetch.mock.calls[0][1])
    expect(url.origin + url.pathname).toBe(
      "https://api.test/api/v5/home/memory-stats"
    )
    expect(url.searchParams.get("from")).toBe(from)
    expect(url.searchParams.get("graph")).toBe("")
    expect(mocks.fetch.mock.calls[0][2].method).toBe("GET")
  })
  it.each([
    { kgID: "another-private-graph" },
    { to: "2026-11-06T00:00:00Z" },
    { bucket: "week" },
    { total: 999 },
    { buckets: [{ key: "2026-02-30", count: 2 }] },
  ])(
    "does not publish mismatched or inconsistent server data (%#)",
    async (overrides) => {
      mocks.fetch.mockResolvedValueOnce(response({ ...stats(), ...overrides }))
      expect(await requestHomeData(input())).toMatchObject({
        status: "unavailable",
        reason: "invalid_response",
      })
    }
  )
  it("resolves the configured owned account and calendar before reading events; preserves exclusive all-day dates", async () => {
    mocks.fetch
      .mockResolvedValueOnce(response(accounts()))
      .mockResolvedValueOnce(response(calendars()))
      .mockResolvedValueOnce(response(events()))
    const result = await requestHomeData(input(calendar))
    expect(result).toMatchObject({
      status: "ready",
      kind: "calendar",
      request: { accountId: "account-b", calendarId: "owned@example.test" },
      events: [{ startAt: "2026-11-01", endAt: "2026-11-03", allDay: true }],
    })
    const url = new URL(mocks.fetch.mock.calls[2][1])
    expect(url.searchParams.get("q")).toBe("laser")
    expect(url.searchParams.get("accountId")).toBe("account-b")
    expect(url.searchParams.get("calendarId")).toBe("owned@example.test")
    expect(url.searchParams.get("limit")).toBe("40")
  })
  it("refuses Calendar in shared graphs before fetching metadata or events", async () => {
    expect(await requestHomeData(input(calendar, "app_shared"))).toMatchObject({
      status: "unavailable",
      reason: "forbidden",
    })
    expect(mocks.fetch).not.toHaveBeenCalled()
  })
  it("does not silently rebind a saved recipe after account revocation", async () => {
    mocks.fetch.mockResolvedValueOnce(response(accounts()))
    expect(
      await requestHomeData(input({ ...calendar, accountId: "revoked" }))
    ).toMatchObject({ status: "unavailable", reason: "selection_required" })
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
  })
  it("requires account selection when the backend has no selected account", async () => {
    mocks.fetch.mockResolvedValueOnce(
      response({
        ...accounts(),
        accounts: accounts().accounts.map((account) => ({
          ...account,
          selected: false,
        })),
      })
    )
    expect(await requestHomeData(input(calendar))).toMatchObject({
      status: "unavailable",
      reason: "selection_required",
    })
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
  })
  it("resolves a named nonprimary calendar only when its trusted name is unique", async () => {
    const work = {
      ...calendars().calendars[0],
      id: "work@example.test",
      title: "Work",
      primary: false,
    }
    mocks.fetch
      .mockResolvedValueOnce(response(accounts()))
      .mockResolvedValueOnce(
        response({
          ...calendars(),
          calendars: [...calendars().calendars, work],
        })
      )
      .mockResolvedValueOnce(response({ ...events(), calendarId: work.id }))
    expect(
      await requestHomeData(input({ ...calendar, calendarName: "work" }))
    ).toMatchObject({
      status: "ready",
      calendarId: work.id,
      calendarLabel: "Work",
    })
    mocks.fetch
      .mockResolvedValueOnce(response(accounts()))
      .mockResolvedValueOnce(
        response({
          ...calendars(),
          calendars: [work, { ...work, id: "other@example.test" }],
        })
      )
    expect(
      await requestHomeData(input({ ...calendar, calendarName: "work" }))
    ).toMatchObject({ status: "unavailable", reason: "selection_required" })
    expect(mocks.fetch).toHaveBeenCalledTimes(5)
  })
  it("surfaces unavailable endpoints without parsing private upstream error bodies", async () => {
    const secret = "private provider account detail"
    const json = vi.fn()
    const text = vi.fn()
    mocks.fetch.mockResolvedValueOnce({
      ok: false,
      status: 404,
      body: { cancel: vi.fn().mockResolvedValue(undefined) },
      json,
      text,
    })
    const result = await requestHomeData(input())
    expect(result).toMatchObject({
      status: "unavailable",
      reason: "not_supported",
    })
    expect(JSON.stringify(result)).not.toContain(secret)
    expect(json).not.toHaveBeenCalled()
    expect(text).not.toHaveBeenCalled()
  })
  it("handles non-ready envelopes before requiring ready-only fields", async () => {
    mocks.fetch.mockResolvedValueOnce(
      response({ ...envelope, status: "reconnect_required", accounts: [] })
    )
    expect(await requestHomeData(input(calendar))).toMatchObject({
      status: "unavailable",
      reason: "reconnect_required",
      action: "connect_calendar",
    })
  })
  it("rejects results after cancellation or a backend switch", async () => {
    const controller = new AbortController()
    mocks.fetch.mockImplementationOnce(async () => {
      controller.abort()
      return response(stats())
    })
    await expect(
      requestHomeData({ ...input(), signal: controller.signal })
    ).rejects.toMatchObject({ name: "AbortError" })
    mocks.fetch.mockImplementationOnce(async () => {
      mocks.backend = "https://other.test"
      return response(stats())
    })
    await expect(requestHomeData(input())).rejects.toMatchObject({
      name: "AbortError",
    })
  })
})
