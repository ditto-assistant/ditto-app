import { describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import {
  groupStudioChatsByRecency,
  sortStudioChats,
  studioChatActivityTime,
} from "./v2StudioChatOrder"

const session = (id: string, patch: Partial<Session> = {}): Session => ({
  id,
  type: "chat",
  title: id,
  status: "active",
  pinned: false,
  metadata: null,
  createdAt: "2026-09-01T12:00:00.000Z",
  updatedAt: "2026-09-01T12:00:00.000Z",
  ...patch,
})

const sort = (
  sessions: readonly Session[],
  sort: "priority" | "updated" | "manual" = "updated",
  options: {
    activityAt?: (id: string) => string | undefined
    unread?: readonly string[]
    manualOrder?: readonly string[]
  } = {}
) =>
  sortStudioChats(sessions, {
    sort,
    activityAt: options.activityAt,
    isUnread: (row) => options.unread?.includes(row.id) ?? false,
    manualOrder: options.manualOrder,
  })

describe("sortStudioChats", () => {
  it("filters inactive and search-card rows and keeps the first canonical duplicate", () => {
    const canonical = session("same", { title: "canonical" })
    const duplicate = session("same", {
      title: "duplicate",
      updatedAt: "2026-09-22T12:00:00.000Z",
    })
    const staleAfterArchive = session("archived-duplicate", {
      title: "stale active copy",
      updatedAt: "2026-09-22T12:00:00.000Z",
    })
    const archivedCanonical = session("archived-duplicate", {
      title: "archived canonical",
      status: "archived",
    })
    const searchCard = session("search", {
      metadata: { searchCard: { version: 1, state: "active" } },
    })
    const staleSearchCardCopy = session("search", { title: "stale copy" })
    const rows = [
      canonical,
      session("archived", { status: "archived" }),
      session("deleted", { status: "deleted" }),
      searchCard,
      staleSearchCardCopy,
      archivedCanonical,
      staleAfterArchive,
      duplicate,
    ]

    const result = sort(rows)

    expect(result).toEqual([canonical])
    expect(result[0].title).toBe("canonical")
  })

  it("prefers valid activity metadata, then last activity, update, and creation", () => {
    const rows = [
      session("activity", {
        updatedAt: "2026-09-01T12:00:00.000Z",
        lastActivityAt: "2026-09-02T12:00:00.000Z",
      }),
      session("last", {
        lastActivityAt: "2026-09-03T12:00:00.000Z",
        updatedAt: "2026-09-02T12:00:00.000Z",
      }),
      session("updated", {
        lastActivityAt: "bad-date",
        updatedAt: "2026-09-04T12:00:00.000Z",
      }),
      session("created", {
        lastActivityAt: "",
        updatedAt: "bad-date",
        createdAt: "2026-09-05T12:00:00.000Z",
      }),
    ]

    expect(
      sort(rows, "updated", {
        activityAt: (id) =>
          id === "activity" ? "2026-09-06T12:00:00.000Z" : "invalid",
      }).map((row) => row.id)
    ).toEqual(["activity", "created", "updated", "last"])
    expect(studioChatActivityTime(rows[0], () => "invalid")).toBe(
      Date.parse("2026-09-02T12:00:00.000Z")
    )
  })

  it("sorts unread rows first in priority mode without forcing pins", () => {
    const oldUnreadPinned = session("pinned-unread", {
      pinned: true,
      updatedAt: "2026-09-01T12:00:00.000Z",
    })
    const newRead = session("read", {
      updatedAt: "2026-09-22T12:00:00.000Z",
    })
    const oldReadPinned = session("pinned-read", {
      pinned: true,
      updatedAt: "2026-09-02T12:00:00.000Z",
    })

    const result = sort([oldUnreadPinned, newRead, oldReadPinned], "priority", {
      unread: ["pinned-unread"],
    })

    expect(result.map((row) => row.id)).toEqual([
      "pinned-unread",
      "read",
      "pinned-read",
    ])
    expect(result[0].pinned).toBe(true)
    expect(result[1].pinned).toBe(false)
    expect(
      [oldUnreadPinned, newRead, oldReadPinned].map((row) => row.id)
    ).toEqual(["pinned-unread", "read", "pinned-read"])
  })

  it("uses a deterministic id tie-break for equal activity", () => {
    const rows = [session("z"), session("a"), session("m")]
    expect(sort(rows).map((row) => row.id)).toEqual(["a", "m", "z"])
  })

  it("applies saved manual ids first and preserves input order for remaining ids", () => {
    const rows = [
      session("unlisted-z"),
      session("b"),
      session("unlisted-a"),
      session("a"),
    ]
    expect(
      sort(rows, "manual", { manualOrder: ["a", "b", "missing"] }).map(
        (row) => row.id
      )
    ).toEqual(["a", "b", "unlisted-z", "unlisted-a"])
    expect(sort(rows, "manual").map((row) => row.id)).toEqual(
      rows.map((row) => row.id)
    )
  })

  it("does not mutate the source array", () => {
    const rows = [session("z"), session("a")]
    const original = [...rows]
    sort(rows)
    expect(rows).toEqual(original)
  })
})

describe("groupStudioChatsByRecency", () => {
  it("uses local midnight boundaries and includes exactly the seven-day cutoff", () => {
    const now = new Date(2026, 8, 22, 12, 0, 0)
    const at = (day: number, hour = 12) =>
      new Date(2026, 8, day, hour).toISOString()
    const rows = [
      session("today-start", { lastActivityAt: at(22, 0) }),
      session("yesterday-end", { lastActivityAt: at(21, 23) }),
      session("previous-seven-start", { lastActivityAt: at(15, 0) }),
      session("older", { lastActivityAt: at(14, 23) }),
      session("unknown", {
        lastActivityAt: "bad-date",
        updatedAt: "bad-date",
        createdAt: "bad-date",
      }),
    ]

    const groups = groupStudioChatsByRecency(rows, { now })

    expect(
      groups.map(({ id, sessions: grouped }) => [
        id,
        grouped.map((row) => row.id),
      ])
    ).toEqual([
      ["today", ["today-start"]],
      ["yesterday", ["yesterday-end"]],
      ["previous-7-days", ["previous-seven-start"]],
      ["older", ["older", "unknown"]],
    ])
  })

  it("resolves group dates with the same activity precedence and keeps stable empty groups", () => {
    const rows = [session("from-lookup"), session("old")]
    const spy = vi.fn((id: string) =>
      id === "from-lookup" ? "2026-09-22T08:00:00.000Z" : undefined
    )

    const groups = groupStudioChatsByRecency(rows, {
      now: new Date("2026-09-22T12:00:00.000Z"),
      activityAt: spy,
    })

    expect(groups.map((group) => group.id)).toEqual([
      "today",
      "yesterday",
      "previous-7-days",
      "older",
    ])
    expect(groups[0].sessions.map((row) => row.id)).toEqual(["from-lookup"])
    expect(groups[3].sessions.map((row) => row.id)).toEqual(["old"])
    expect(spy).toHaveBeenCalledWith("from-lookup")
  })
})
