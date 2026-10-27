import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  getV2Notification,
  isV2NotificationPending,
  isV2NotificationUnread,
  resetV2NotificationsForTest,
  upsertV2Notification,
} from "@/components/v2/v2Notifications"
import { V2NotificationList } from "./V2NotificationsPanel"

// A gated tool call is answered IN the notification row.
//
// The person who can allow a destructive call made through an inference
// endpoint is usually not at the machine that made it — the caller is a coding
// agent on a laptop, the approver is wherever they are. A queue you have to
// navigate to is a queue that does not get cleared, so the two buttons live on
// the row.

const mocks = vi.hoisted(() => ({
  requestAgentTask: vi.fn(),
  requestAgentTasks: vi.fn(),
  requestThread: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
}))

vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTask: mocks.requestAgentTask,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestAgentTasks: mocks.requestAgentTasks,
  requestFileSuggestionReview: vi.fn(),
  requestThread: mocks.requestThread,
}))

vi.mock("@/hooks/useWorkspaceDirectory", () => ({
  useWorkspaceDirectory: () => ({
    activeWorkspace: () => undefined,
    isPending: () => false,
    workspaces: () => [],
    selectWorkspace: vi.fn(),
  }),
}))

vi.mock("@/hooks/toolApprovalDecisions", () => ({
  allowToolApproval: mocks.approve,
  declineToolApproval: mocks.reject,
}))

const seedApproval = (overrides: Record<string, unknown> = {}): void => {
  upsertV2Notification({
    id: "srv:notification-1",
    serverId: "notification-1",
    serverKind: "tool_approval_requested",
    kind: "tool_approval",
    title: "Approval needed: Delete page",
    body: "notion__delete_page was called through one of your endpoints.",
    severity: "warning",
    approvalId: "approval-1",
    approvalTool: "notion__delete_page",
    timestamp: Date.now(),
    ...overrides,
  })
}

describe("V2 notification tool approvals", () => {
  afterEach(() => {
    resetV2NotificationsForTest()
    flush()
    vi.clearAllMocks()
  })

  it("offers allow and decline on the row itself", () => {
    seedApproval()
    flush()
    render(() => <V2NotificationList />)

    expect(
      screen.getByRole("button", { name: /allow notion__delete_page/i })
    ).toBeTruthy()
    expect(
      screen.getByRole("button", { name: /don't run notion__delete_page/i })
    ).toBeTruthy()
  })

  it("allows the call through the approval id, not the notification id", async () => {
    mocks.approve.mockResolvedValue({ id: "approval-1", status: "applied" })
    seedApproval()
    flush()
    render(() => <V2NotificationList />)

    fireEvent.click(
      screen.getByRole("button", { name: /allow notion__delete_page/i })
    )
    flush()
    await waitFor(() =>
      expect(mocks.approve).toHaveBeenCalledWith("approval-1")
    )
    expect(mocks.reject).not.toHaveBeenCalled()
  })

  it("declines without running the tool", async () => {
    mocks.reject.mockResolvedValue({ id: "approval-1", status: "rejected" })
    seedApproval()
    flush()
    render(() => <V2NotificationList />)

    fireEvent.click(
      screen.getByRole("button", { name: /don't run notion__delete_page/i })
    )
    flush()
    await waitFor(() => expect(mocks.reject).toHaveBeenCalledWith("approval-1"))
    expect(mocks.approve).not.toHaveBeenCalled()
  })

  // Two clicks must not become two deletes. The server also refuses the second
  // (it claims the row before executing), but a UI that fires twice and relies
  // on a 409 to save it is a UI that shows the user an error for doing nothing
  // wrong.
  it("does not fire twice while a decision is in flight", async () => {
    let settle: (value: unknown) => void = () => {}
    mocks.approve.mockReturnValue(
      new Promise((resolve) => {
        settle = resolve
      })
    )
    seedApproval()
    flush()
    render(() => <V2NotificationList />)

    const allow = screen.getByRole("button", {
      name: /allow notion__delete_page/i,
    })
    fireEvent.click(allow)
    flush()
    fireEvent.click(allow)
    flush()
    await waitFor(() => expect(mocks.approve).toHaveBeenCalledTimes(1))
    expect(allow.hasAttribute("disabled")).toBe(true)

    settle({ id: "approval-1", status: "applied" })
    await waitFor(() => {
      expect(getV2Notification("srv:notification-1")).toMatchObject({
        done: true,
        approvalId: undefined,
      })
      expect(isV2NotificationPending("srv:notification-1")).toBe(false)
    })
    expect(allow.isConnected).toBe(false)
    expect(
      screen.queryByRole("button", { name: /allow notion__delete_page/i })
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: /don't run notion__delete_page/i })
    ).toBeNull()
    expect(mocks.approve).toHaveBeenCalledTimes(1)
  })

  // Answering a question is reading it. Leaving the row unread would leave a
  // badge for something the user already settled.
  it("marks the row read when a decision is made", async () => {
    mocks.approve.mockResolvedValue({ id: "approval-1", status: "applied" })
    seedApproval()
    flush()
    render(() => <V2NotificationList />)
    expect(isV2NotificationUnread("srv:notification-1")).toBe(true)

    fireEvent.click(
      screen.getByRole("button", { name: /allow notion__delete_page/i })
    )
    flush()
    await waitFor(() =>
      expect(isV2NotificationUnread("srv:notification-1")).toBe(false)
    )
  })

  // Only an approval row is answerable. Every other kind would render two
  // buttons that mean nothing.
  it("does not offer decisions on ordinary notifications", () => {
    upsertV2Notification({
      id: "srv:notification-2",
      serverId: "notification-2",
      kind: "system",
      title: "Report ready",
      body: "Your weekly report is available.",
      timestamp: Date.now(),
    })
    render(() => <V2NotificationList />)
    expect(screen.queryByRole("button", { name: /^allow/i })).toBeNull()
    expect(screen.queryByRole("button", { name: /don't run/i })).toBeNull()
  })
})
