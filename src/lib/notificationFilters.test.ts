import { afterEach, describe, expect, it } from "vitest"
import type { V2Notification } from "@/components/v2/v2Notifications"
import {
  emptyHintForFilter,
  isNotificationFilter,
  matchesNotificationFilter,
  NOTIFICATION_FILTERS,
  notificationFilterStorageKey,
  readNotificationFilter,
  serverQueryForFilter,
  writeNotificationFilter,
} from "./notificationFilters"

const entry = (overrides: Partial<V2Notification> = {}): V2Notification => ({
  id: "srv:n1",
  serverId: "n1",
  serverKind: "agent_job_completed",
  kind: "agent_job",
  title: "Task finished",
  body: "",
  timestamp: 1,
  ...overrides,
})

const noneUnread = () => false
const allUnread = () => true

afterEach(() => {
  try {
    localStorage.clear()
  } catch {
    /* jsdom without storage */
  }
})

describe("matchesNotificationFilter", () => {
  it("shows everything under All", () => {
    for (const kind of ["agent_job", "friend", "error", "gen_ui"] as const) {
      expect(
        matchesNotificationFilter(entry({ kind }), "all", noneUnread)
      ).toBe(true)
    }
  })

  it("defers Unread to the store's own rule", () => {
    expect(matchesNotificationFilter(entry(), "unread", allUnread)).toBe(true)
    expect(matchesNotificationFilter(entry(), "unread", noneUnread)).toBe(false)
  })

  it("treats an answerable approval as waiting even once read", () => {
    const approval = entry({
      kind: "tool_approval",
      serverKind: "tool_approval_requested",
      approvalId: "appr-1",
      done: true,
    })
    expect(matchesNotificationFilter(approval, "waiting", noneUnread)).toBe(
      true
    )
  })

  it("drops a handled request from Waiting on you", () => {
    const request = entry({
      kind: "friend",
      serverKind: "friend_request",
    })
    expect(matchesNotificationFilter(request, "waiting", noneUnread)).toBe(true)
    expect(
      matchesNotificationFilter(
        { ...request, done: true },
        "waiting",
        noneUnread
      )
    ).toBe(false)
  })

  it("does not count a finished task as waiting", () => {
    expect(matchesNotificationFilter(entry(), "waiting", allUnread)).toBe(false)
  })

  it("groups agents with workflows, and friends with shares", () => {
    expect(
      matchesNotificationFilter(
        entry({ kind: "workflow" }),
        "tasks",
        noneUnread
      )
    ).toBe(true)
    expect(
      matchesNotificationFilter(entry({ kind: "share" }), "people", noneUnread)
    ).toBe(true)
    expect(
      matchesNotificationFilter(entry({ kind: "share" }), "tasks", noneUnread)
    ).toBe(false)
  })

  it("files a failed task under Problems by its severity", () => {
    const failed = entry({
      serverKind: "agent_job_failed",
      severity: "warning",
    })
    expect(matchesNotificationFilter(failed, "problems", noneUnread)).toBe(true)
    expect(matchesNotificationFilter(entry(), "problems", noneUnread)).toBe(
      false
    )
  })
})

describe("serverQueryForFilter", () => {
  it("asks the server to narrow only for Unread", () => {
    for (const option of NOTIFICATION_FILTERS) {
      expect(serverQueryForFilter(option.id).unreadOnly).toBe(
        option.id === "unread"
      )
    }
  })
})

describe("remembered filter", () => {
  it("is kept per account", () => {
    writeNotificationFilter("user-a", "problems")
    expect(readNotificationFilter("user-a")).toBe("problems")
    expect(readNotificationFilter("user-b")).toBe("all")
  })

  it("forgets the key when set back to All", () => {
    writeNotificationFilter("user-a", "unread")
    writeNotificationFilter("user-a", "all")
    expect(localStorage.getItem(notificationFilterStorageKey("user-a"))).toBe(
      null
    )
  })

  it("ignores a value it does not recognise", () => {
    localStorage.setItem(notificationFilterStorageKey("user-a"), "everything")
    expect(readNotificationFilter("user-a")).toBe("all")
    expect(isNotificationFilter("everything")).toBe(false)
  })

  it("does nothing without an account", () => {
    writeNotificationFilter("", "unread")
    expect(readNotificationFilter("")).toBe("all")
  })
})

describe("emptyHintForFilter", () => {
  it("has its own copy for every filter", () => {
    const hints = new Set(
      NOTIFICATION_FILTERS.map((option) => emptyHintForFilter(option.id))
    )
    expect(hints.size).toBe(NOTIFICATION_FILTERS.length)
  })
})
