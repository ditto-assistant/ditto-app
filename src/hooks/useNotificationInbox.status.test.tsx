import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import { InboxRowSchema } from "@/api/notifications"
import {
  canDismissNotification,
  ingestSocketNotification,
  needsYouList,
  notificationList,
  replaceServerNotifications,
  resetNotificationsForTest,
  setNotificationScope,
} from "@/components/notifications/notificationList"
import { queryClient } from "@/lib/queryClient"
import {
  decidableApprovalsKey,
  dismissInboxNotification,
  inboxStatus,
  refreshNotificationInbox,
  useNotificationInbox,
} from "./useNotificationInbox"

const api = vi.hoisted(() => ({
  inbox: vi.fn(),
  approvals: vi.fn(),
  dismiss: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "reader" }) }),
}))
vi.mock("@/api/notifications", async (original) => ({
  ...(await original<typeof import("@/api/notifications")>()),
  listNotifications: api.inbox,
  dismissNotification: api.dismiss,
}))
vi.mock("@/api/toolApprovals", async (original) => ({
  ...(await original<typeof import("@/api/toolApprovals")>()),
  listDecidableToolApprovals: api.approvals,
}))

afterEach(() => {
  cleanup()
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
