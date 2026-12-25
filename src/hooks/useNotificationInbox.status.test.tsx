import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { InboxRowSchema } from "@/api/notifications"
import {
  canDismissNotification,
  getNotification,
  ingestSocketNotification,
  markAllNotificationsSeen,
  needsYouList,
  notificationList,
  replaceServerNotifications,
  resetNotificationsForTest,
  setNotificationScope,
  unreadNotificationCount,
} from "@/components/notifications/notificationList"
import { queryClient } from "@/lib/queryClient"
import {
  decidableApprovalsKey,
  dismissInboxNotification,
  forgetOlderNotifications,
  hasOlderNotifications,
  inboxStatus,
  loadOlderNotifications,
  notificationInboxKey,
  olderNotificationsStatus,
  refreshNotificationInbox,
  useNotificationInbox,
} from "./useNotificationInbox"

const api = vi.hoisted(() => ({
  inbox: vi.fn(),
  approvals: vi.fn(),
  dismiss: vi.fn(),
  unread: vi.fn(),
  readAll: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "reader" }) }),
}))
vi.mock("@/api/notifications", async (original) => ({
  ...(await original<typeof import("@/api/notifications")>()),
  listNotifications: api.inbox,
  dismissNotification: api.dismiss,
  getUnreadNotificationCount: api.unread,
  markAllRead: api.readAll,
}))
vi.mock("@/api/toolApprovals", async (original) => ({
  ...(await original<typeof import("@/api/toolApprovals")>()),
  listDecidableToolApprovals: api.approvals,
}))

afterEach(() => {
  cleanup()
  forgetOlderNotifications()
  queryClient.clear()
  resetNotificationsForTest()
  flush()
  vi.clearAllMocks()
})

it("waits for both queues and reconciles a socket question on refresh", async () => {
  setNotificationScope("reader")
  queryClient.setQueryDefaults([...decidableApprovalsKey, "reader"], {
    retry: false,
  })
  let fail!: () => void
  api.approvals
    .mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = () => reject(new Error("offline"))
      })
    )
    .mockResolvedValue([])
  api.inbox.mockResolvedValue({ items: [] })
  const Harness = () => {
    useNotificationInbox()
    return null
  }
  render(() => (
    <QueryClientProvider client={queryClient}>
      <Harness />
    </QueryClientProvider>
  ))
  await waitFor(() => {
    expect(api.approvals).toHaveBeenCalledOnce()
    expect(inboxStatus()).toBe("pending")
  })
  fail()
  await waitFor(() => expect(inboxStatus()).toBe("error"))

  const row = InboxRowSchema.parse({
    id: "alert",
    title: "Weekly report",
    type: "workflow_needs_you",
    resourceType: "recipe_run",
    resourceId: "run",
    metadata: { recipeId: "weekly" },
  })
  const socket = {
    type: "notification",
    data: { ...row, notificationId: row.id },
  }
  ingestSocketNotification(socket)
  flush()
  expect(canDismissNotification(notificationList()[0])).toBe(false)
  expect(needsYouList()).toHaveLength(0)
  api.inbox.mockResolvedValue({
    items: [{ ...row, actionable: true, stepRunId: "ask" }],
  })
  refreshNotificationInbox()
  await waitFor(() => {
    expect(inboxStatus()).toBe("ready")
    expect(needsYouList()[0]?.workflowQuestion?.stepRunId).toBe("ask")
  })
  api.inbox.mockResolvedValue({ items: [row] })
  refreshNotificationInbox()
  await waitFor(() => expect(needsYouList()).toHaveLength(0))
  ingestSocketNotification(socket)
  flush()
  expect(needsYouList()).toHaveLength(0)
  expect(notificationList()[0].actionable).toBe(false)
})

it("honors a dismiss after a page refresh unless the row now needs a decision", () => {
  setNotificationScope("reader")
  api.dismiss.mockResolvedValue({ ok: true })
  const row = {
    id: "srv:alert",
    serverId: "alert",
    kind: "system" as const,
    title: "Report",
    body: "",
    timestamp: 1,
  }
  replaceServerNotifications([{ ...row, actionable: true }])
  dismissInboxNotification(row)
  replaceServerNotifications([])
  dismissInboxNotification({
    ...row,
    id: "srv:pending:ask",
    serverId: "pending:ask",
  })
  expect(api.dismiss).not.toHaveBeenCalled()
  dismissInboxNotification(row)
  expect(api.dismiss).toHaveBeenCalledExactlyOnceWith("alert")
})

describe("history past the first page (DITTO-4110)", () => {
  /** A server with 60 unread rows, newest first, paged like the real one. */
  const serve = () => {
    let rows = Array.from({ length: 60 }, (_, index) =>
      InboxRowSchema.parse({
        id: `n${index}`,
        type: "system",
        title: `Row ${index}`,
        createdAt: new Date(Date.UTC(2026, 0, 1) - index * 1000).toISOString(),
      })
    )
    api.approvals.mockResolvedValue([])
    api.inbox.mockImplementation(async (limit: number, before = "") => {
      const older = rows.filter((row) => !before || row.createdAt < before)
      const items = older.slice(0, limit)
      return {
        items,
        nextBefore: items.length === limit ? items.at(-1)!.createdAt : "",
      }
    })
    api.unread.mockImplementation(async () => ({
      count: rows.filter((row) => !row.read).length,
    }))
    api.dismiss.mockImplementation(async (id: string) => {
      rows = rows.filter((row) => row.id !== id)
      return { ok: true }
    })
    api.readAll.mockImplementation(async () => {
      rows = rows.map((row) => ({ ...row, read: true }))
      return { ok: true }
    })
    setNotificationScope("reader")
    const Harness = () => {
      useNotificationInbox()
      return null
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
  }

  it("counts unread rows it has not loaded, so a dismiss stays counted", async () => {
    serve()
    await waitFor(() => expect(unreadNotificationCount()).toBe(60))
    expect(notificationList()).toHaveLength(50)

    dismissInboxNotification(getNotification("srv:n0")!)
    flush()
    expect(unreadNotificationCount()).toBe(59)

    // The refetch pulls row 50 into the page; the badge must not go back up.
    await waitFor(() => expect(getNotification("srv:n50")).toBeTruthy())
    flush()
    expect(notificationList()).toHaveLength(50)
    expect(unreadNotificationCount()).toBe(59)
  })

  it("loads older rows, keeps them across a poll and reports a failure", async () => {
    serve()
    await waitFor(() => expect(notificationList()).toHaveLength(50))
    expect(hasOlderNotifications()).toBe(true)

    queryClient.setQueryDefaults([...notificationInboxKey, "reader"], {
      retry: false,
    })
    const working = api.inbox.getMockImplementation()!
    api.inbox.mockImplementation(async (limit: number, before = "") => {
      if (before) throw new Error("offline")
      return working(limit, before)
    })
    await loadOlderNotifications()
    flush()
    expect(olderNotificationsStatus()).toBe("error")
    expect(notificationList()).toHaveLength(50)

    api.inbox.mockImplementation(working)
    await loadOlderNotifications()
    await waitFor(() => expect(notificationList()).toHaveLength(60))
    expect(hasOlderNotifications()).toBe(false)
    expect(olderNotificationsStatus()).toBe("idle")
    expect(unreadNotificationCount()).toBe(60)

    const before = api.inbox.mock.calls.length
    refreshNotificationInbox()
    await waitFor(() => expect(api.inbox.mock.calls.length).toBe(before + 2))
    flush()
    expect(notificationList()).toHaveLength(60)
  })

  it("marks the rows it has not loaded read too", async () => {
    serve()
    await waitFor(() => expect(unreadNotificationCount()).toBe(60))
    markAllNotificationsSeen()
    await waitFor(() => expect(api.readAll).toHaveBeenCalledOnce())
    await waitFor(() => expect(unreadNotificationCount()).toBe(0))
  })
})
