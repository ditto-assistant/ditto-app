import { describe, expect, it } from "vitest"
import type { Memory } from "@/api/memories"
import {
  nextConversationPageParam,
  oldestLoadedConversation,
  reachesConversationBoundary,
} from "./conversationRefresh"
const at = "2026-10-23T12:00:00.000Z"
const pair = (id: string, timestamp = at) =>
  ({ id, timestamp: new Date(timestamp) }) as Memory

describe("conversation refresh boundary", () => {
  it("does not skip an anchor inside a shared millisecond", () => {
    const through = { id: "z", timestamp: at }
    expect(
      reachesConversationBoundary(
        { items: [pair("a")], nextCursor: "more" },
        through
      )
    ).toBe(false)
    expect(
      reachesConversationBoundary(
        { items: [pair("z")], nextCursor: "more" },
        through
      )
    ).toBe(true)
    expect(
      reachesConversationBoundary(
        { items: [pair("a", "2026-10-23T11:59:59.999Z")], nextCursor: "more" },
        through
      )
    ).toBe(true)
  })
  it("extends the final refresh page and leaves normal pagination alone", () => {
    const last = { items: [pair("old")], nextCursor: "older" }
    const previous = {
      pages: [{ items: [pair("new")], nextCursor: "cursor" }, last],
      pageParams: ["", "cursor"],
    }
    expect(nextConversationPageParam(last, [last], previous)).toEqual({
      cursor: "older",
      through: { id: "old", timestamp: at },
    })
    expect(nextConversationPageParam(last, previous.pages, previous)).toBe(
      "older"
    )
    expect(
      nextConversationPageParam({ ...last, nextCursor: "" }, [last], previous)
    ).toBeUndefined()
  })
  it("asks again for as many rows as a cached page holds", () => {
    const first = { items: [pair("new")], nextCursor: "cursor" }
    const sizeOf = (count: number, nextCursor: string) => {
      const cached = {
        items: Array.from({ length: count }, (_, i) => pair(`old-${i}`)),
        nextCursor,
      }
      const param = nextConversationPageParam(first, [first], {
        pages: [first, cached],
        pageParams: ["", "cursor"],
      })
      return typeof param === "object" ? param.refreshSize : "plain"
    }
    expect(sizeOf(3, "more")).toBe(3)
    expect(sizeOf(5, "more")).toBeUndefined()
    // A jump reads 20 at a time. In fives, a refresh would take four trips.
    expect(sizeOf(20, "more")).toBe(20)
    expect(sizeOf(17, "")).toBe(17)
    // The start of the chat: nothing older to shift.
    expect(sizeOf(3, "")).toBeUndefined()
    // More than the server returns at once.
    expect(sizeOf(21, "more")).toBeUndefined()
  })
  it("reads the last nonempty cached page including persisted date strings", () => {
    expect(
      oldestLoadedConversation({
        pages: [
          {
            items: [{ id: "old", timestamp: at } as unknown as Memory],
            nextCursor: "",
          },
          { items: [], nextCursor: "" },
        ],
        pageParams: ["", "x"],
      })
    ).toEqual({ id: "old", timestamp: at })
  })
})
