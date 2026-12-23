import { describe, expect, it } from "vitest"
import type { ConversationInfiniteData } from "@/lib/conversationCacheUpdates"
import type { Memory } from "@/types/memory"
import type { Session } from "@/api/sessions"
import {
  conversationCacheFor,
  mergeCachedConversation,
  movedFromOrigin,
  splitCachedConversation,
} from "./conversationMove"

const pair = (id: string, minute: number, start = false): Memory => ({
  id,
  timestamp: new Date(Date.UTC(2026, 8, 30, 12, minute)),
  ...(start ? { metadata: { conversationStart: "home" } } : {}),
})

// Pages hold newest first, as the feed endpoint returns them.
const feed = (): ConversationInfiniteData => ({
  pages: [
    {
      items: [
        pair("hotel-1", 20, true),
        pair("weather-2", 11),
        pair("weather-1", 10, true),
      ],
      nextCursor: "c1",
    },
    { items: [pair("trip-2", 1), pair("trip-1", 0)], nextCursor: "" },
  ],
  pageParams: ["", "c1"],
})

const ids = (data: ConversationInfiniteData) =>
  data.pages.map((page) => page.items.map((item) => item.id))

describe("splitCachedConversation", () => {
  it("takes the conversation up to where the next one starts, and leaves the rest in place", () => {
    const split = splitCachedConversation(feed(), "weather-1")

    expect(split?.moved.map((item) => item.id)).toEqual([
      "weather-1",
      "weather-2",
    ])
    expect(ids(split!.remaining)).toEqual([["hotel-1"], ["trip-2", "trip-1"]])
    // Paging state is untouched: the source feed is still the same feed.
    expect(split!.remaining.pageParams).toEqual(["", "c1"])
    expect(split!.remaining.pages[0].nextCursor).toBe("c1")
  })

  it("takes everything after the pair when no later conversation started", () => {
    const split = splitCachedConversation(feed(), "hotel-1")

    expect(split?.moved.map((item) => item.id)).toEqual(["hotel-1"])
    expect(ids(split!.remaining)).toEqual([
      ["weather-2", "weather-1"],
      ["trip-2", "trip-1"],
    ])
  })

  it("splits a feed restored from the saved cache, whose times are strings", () => {
    // The persisted cache is JSON, so a restored pair's timestamp is a string.
    const restored = JSON.parse(
      JSON.stringify(feed())
    ) as ConversationInfiniteData

    const split = splitCachedConversation(restored, "weather-1")

    expect(split?.moved.map((item) => item.id)).toEqual([
      "weather-1",
      "weather-2",
    ])
    expect(
      ids(mergeCachedConversation(split!.remaining, split!.moved)!)
    ).toEqual([
      ["hotel-1", "weather-2", "weather-1"],
      ["trip-2", "trip-1"],
    ])
  })

  it("shows nothing early when a pair's time cannot be read", () => {
    // Guessing where such a pair belongs could sweep it into, or out of, the
    // conversation being moved. The refetch shows the server's answer.
    const data = feed()
    data.pages[0].items[1] = {
      ...data.pages[0].items[1],
      timestamp: new Date("not a date"),
    }

    expect(splitCachedConversation(data, "weather-1")).toBeNull()
    expect(mergeCachedConversation(data, [pair("late-1", 30)])).toBeNull()
    expect(
      mergeCachedConversation(feed(), [
        { ...pair("late-1", 30), timestamp: new Date("not a date") },
      ])
    ).toBeNull()
  })

  it("has nothing to show early for a pair the cache does not hold", () => {
    expect(splitCachedConversation(feed(), "unknown")).toBeNull()
    expect(splitCachedConversation(undefined, "weather-1")).toBeNull()
  })
})

describe("conversationCacheFor", () => {
  it("seeds the new chat's feed with the conversation, newest first", () => {
    const split = splitCachedConversation(feed(), "weather-1")!

    expect(ids(conversationCacheFor(split.moved))).toEqual([
      ["weather-2", "weather-1"],
    ])
  })
})

describe("mergeCachedConversation", () => {
  it("returns pairs to a window the move emptied, even with older pages unloaded", () => {
    const emptied = {
      pages: [{ items: [], nextCursor: "c1" }],
      pageParams: [""],
    } as unknown as ReturnType<typeof feed>

    const merged = mergeCachedConversation(emptied, [pair("weather-1", 10)])

    expect(ids(merged!)).toEqual([["weather-1"]])
  })

  it("puts a split conversation back exactly where it was", () => {
    const split = splitCachedConversation(feed(), "weather-1")!

    const merged = mergeCachedConversation(split.remaining, split.moved)

    // Same pairs as before the move. They sit in the newest page, which the
    // timeline orders by time, and paging state is untouched.
    expect(ids(merged!)).toEqual([
      ["hotel-1", "weather-2", "weather-1"],
      ["trip-2", "trip-1"],
    ])
    expect(merged!.pageParams).toEqual(["", "c1"])
    expect(merged!.pages[0].nextCursor).toBe("c1")
  })

  it("brings along what was said after the move, and repeats nothing", () => {
    const split = splitCachedConversation(feed(), "weather-1")!

    const merged = mergeCachedConversation(split.remaining, [
      ...split.moved,
      pair("weather-3", 15),
      pair("hotel-1", 20),
    ])

    expect(ids(merged!)[0]).toEqual([
      "hotel-1",
      "weather-3",
      "weather-2",
      "weather-1",
    ])
  })

  it("leaves out pairs older than a window that still has older pages", () => {
    const loaded: ConversationInfiniteData = {
      pages: [{ items: [pair("late-1", 30)], nextCursor: "more" }],
      pageParams: [""],
    }

    const merged = mergeCachedConversation(loaded, [
      pair("early-1", 5),
      pair("late-2", 40),
    ])

    // early-1 belongs above the loaded window and arrives with it.
    expect(ids(merged!)).toEqual([["late-2", "late-1"]])
  })

  it("has nothing to merge into when the chat it came from is not cached", () => {
    expect(mergeCachedConversation(undefined, [pair("weather-1", 10)])).toBe(
      null
    )
  })
})

describe("movedFromOrigin", () => {
  const session = (id: string, extra: Partial<Session> = {}): Session =>
    ({
      id,
      type: "chat",
      title: id,
      status: "active",
      pinned: false,
      createdAt: "2026-09-30T12:00:00Z",
      updatedAt: "2026-09-30T12:00:00Z",
      ...extra,
    }) as Session
  const movedFrom = (threadID: string) => ({
    metadata: { movedFrom: { threadID } },
  })

  it("names the chat a moved conversation came from", () => {
    const sessions = [
      session("trip", { title: "Lisbon trip" }),
      session("weather", movedFrom("trip")),
    ]

    expect(movedFromOrigin("weather", sessions)).toEqual({
      threadId: "trip",
      title: "Lisbon trip",
    })
  })

  it("is undefined for an ordinary chat, for Main, and for an unknown chat", () => {
    const sessions = [session("trip")]

    expect(movedFromOrigin("trip", sessions)).toBeUndefined()
    expect(movedFromOrigin(null, sessions)).toBeUndefined()
    expect(movedFromOrigin("elsewhere", sessions)).toBeUndefined()
  })

  it("calls Main by its name, whether or not Main has a row", () => {
    expect(
      movedFromOrigin("weather", [session("weather", movedFrom("main"))])
    ).toEqual({ threadId: "main", title: "Main Ditto" })
    expect(
      movedFromOrigin("weather", [
        session("main:space", { threadKind: "main", title: "Main Agent" }),
        session("weather", movedFrom("main:space")),
      ])
    ).toEqual({ threadId: "main:space", title: "Main Ditto" })
  })

  it("calls Main what the rest of the app calls it, not by its thread's stored title", () => {
    const sessions = [
      session("main-thread", { threadKind: "main", title: "Founder Ops" }),
      session("weather", movedFrom("main-thread")),
    ]

    expect(
      movedFromOrigin("weather", sessions, {
        mainThreadId: "main-thread",
        name: "Main Ditto",
      })
    ).toEqual({ threadId: "main-thread", title: "Main Ditto" })
  })

  it("still knows it was moved when the origin is not among the loaded chats", () => {
    expect(
      movedFromOrigin("weather", [session("weather", movedFrom("gone"))])
    ).toEqual({ threadId: "gone" })
  })
})
