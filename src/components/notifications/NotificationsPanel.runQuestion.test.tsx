import { flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import {
  isNotificationUnread,
  needsYouList,
  type Notification,
  replaceServerNotifications,
  resetNotificationsForTest,
  upsertNotification,
} from "@/components/notifications/notificationList"

// A workflow's question is answered IN the notification row, like a tool
// approval, so answering it there has to count as reading the row.

const mocks = vi.hoisted(() => ({
  answer: vi.fn(),
  open: vi.fn(),
  selectWorkspace: vi.fn(),
  available: true,
  toast: vi.fn(),
}))

vi.mock("@/components/workflows/workflowQuestionNavigation", () => ({
  requestWorkflowQuestion: mocks.open,
}))
vi.mock("@/lib/toast", async (original) => ({
  ...(await original<typeof import("@/lib/toast")>()),
  toast: { info: mocks.toast },
}))

vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string, vars?: Record<string, unknown>) =>
    text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => String(vars?.[key])),
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
  Plural: () => null,
}))
vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTask: vi.fn(),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestAgentTasks: vi.fn(),
  requestFileSuggestionReview: vi.fn(),
  requestThread: vi.fn(),
}))
vi.mock("@/hooks/useWorkspaceDirectory", () => ({
  useWorkspaceDirectory: () => ({
    activeWorkspace: () => undefined,
    isPending: () => false,
    workspaces: () =>
      mocks.available ? [{ kgID: "space-a", isMain: false }] : [],
    selectWorkspace: mocks.selectWorkspace,
  }),
}))
vi.mock("@/hooks/toolApprovalDecisions", () => ({
  allowToolApproval: vi.fn(),
  declineToolApproval: vi.fn(),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useAnswerRecipeRun: () => ({ isPending: false, mutate: mocks.answer }),
  useRecipeRunDetail: () => ({
    isSuccess: true,
    data: {
      id: "run-1",
      recipeId: "r1",
      status: "awaiting_input",
      stepRuns: [
        {
          id: "s1",
          kind: "ask",
          status: "awaiting_input",
          input: {
            prompt: "Which tone?",
            questions: [
              {
                name: "tone",
                label: "Tone",
                type: "string",
                kind: "radio",
                options: [{ value: "warm", label: "Warm" }],
                required: true,
              },
            ],
          },
        },
      ],
    },
  }),
}))

import { NotificationList, NotificationsSurface } from "./NotificationsPanel"
import type { JSX } from "@solidjs/web"

describe("V2 notification workflow questions", () => {
  afterEach(() => {
    resetNotificationsForTest()
    flush()
    mocks.available = true
    vi.clearAllMocks()
  })

  const question = (): Notification => ({
    id: "srv:notification-9",
    serverId: "notification-9",
    serverKind: "workflow_needs_you",
    kind: "workflow",
    actionable: true,
    workflowQuestion: {
      runId: "run-1",
      recipeId: "r1",
      stepRunId: "s1",
      pairId: "p1",
    },
    title: "Weekly brief needs you",
    body: "Which tone?",
    href: "/ai/workflows?r=r1&run=run-1",
    timestamp: Date.now(),
  })
  const seed = () => upsertNotification(question())
  const sendAnswer = () => {
    fireEvent.click(screen.getByRole("radio", { name: "Warm" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }))
    flush()
  }

  // The form loads with the first question; later ones render at once.
  beforeAll(async () => {
    seed()
    flush()
    render(() => <NotificationList />)
    expect(screen.getByRole("status", { name: "Loading…" })).toBeVisible()
    expect(await screen.findByRole("radio", { name: "Warm" })).toBeVisible()
    cleanup()
    resetNotificationsForTest()
    flush()
  })

  it("separates past and current requests for the same workflow", () => {
    const current = {
      ...question(),
      title: "Weekly brief",
      body: "Waiting for your answer",
      timestamp: new Date(2026, 11, 16, 9, 30, 47).getTime(),
    }
    replaceServerNotifications([
      current,
      {
        ...current,
        title: "Workflow has a question for you",
        body: '"Weekly brief" has a question for you (Tone). It will not continue until you answer.',
        id: "srv:old",
        serverId: "old",
        actionable: false,
        workflowQuestion: undefined,
        href: "/ai/workflows?r=r1&run=old",
        timestamp: new Date(2026, 11, 15, 9, 30).getTime(),
      },
    ])
    flush()
    render(() => <NotificationList />)
    expect(screen.queryByText(/will not continue/)).toBeNull()
    expect(screen.queryByText("Workflow has a question for you")).toBeNull()
    expect(screen.getAllByText(current.title)).toHaveLength(2)
    expect(screen.getAllByRole("button", { name: "Send answer" })).toHaveLength(
      1
    )
    expect(screen.getByTitle(/12\/15\/2026.*9:30/)).toBeVisible()
    expect(screen.getByTitle(/12\/16\/2026.*9:30:47/)).toBeVisible()
  })

  it("does not reopen an accepted answer on stale inbox replay", async () => {
    mocks.answer.mockResolvedValue(undefined)
    upsertNotification({
      ...question(),
      title: "Weekly brief",
      body: "Waiting for your answer",
    })
    flush()
    render(() => <NotificationList />)
    sendAnswer()
    await Promise.resolve()
    flush()
    replaceServerNotifications([question()])
    flush()
    expect(needsYouList()).toHaveLength(0)
    expect(screen.queryByRole("button", { name: "Send answer" })).toBeNull()
    replaceServerNotifications([
      { ...question(), actionable: false, workflowQuestion: undefined },
    ])
    flush()
    replaceServerNotifications([question()])
    flush()
    expect(needsYouList()).toHaveLength(0)
    expect(screen.getByText("Weekly brief")).toBeVisible()
    expect(screen.queryByText("Waiting for your answer")).toBeNull()
    const next = question()
    replaceServerNotifications([
      {
        ...next,
        workflowQuestion: { ...next.workflowQuestion!, stepRunId: "s2" },
      },
    ])
    flush()
    expect(needsYouList()).toHaveLength(1)
  })

  it("marks the row read once its question is answered there", async () => {
    mocks.answer.mockResolvedValue(undefined)
    seed()
    flush()
    render(() => <NotificationList />)
    expect(isNotificationUnread("srv:notification-9")).toBe(true)
    // The form gets the full-width row an approval's buttons get.
    expect(
      screen
        .getByRole("button", { name: "Send answer" })
        .closest(".notification-item")
        ?.classList.contains("has-actions")
    ).toBe(true)

    sendAnswer()
    await Promise.resolve()
    flush()

    expect(mocks.answer.mock.calls[0][0]).toEqual({
      runId: "run-1",
      recipeId: "r1",
      stepRunId: "s1",
      answers: { tone: "warm" },
    })
    expect(isNotificationUnread("srv:notification-9")).toBe(false)
    expect(needsYouList()).toHaveLength(0)
  })

  // The question is still open, so its row is not settled.
  it("leaves the row unread when the answer is refused", async () => {
    mocks.answer.mockRejectedValue(new Error("refused"))
    seed()
    flush()
    render(() => <NotificationList />)

    sendAnswer()
    await Promise.resolve()
    flush()

    expect(mocks.answer).toHaveBeenCalledTimes(1)
    expect(isNotificationUnread("srv:notification-9")).toBe(true)
    expect(needsYouList()).toHaveLength(1)
  })

  it("keeps the decision and draft through reads, inbox refresh and tab switches", async () => {
    mocks.answer.mockResolvedValue(undefined)
    const update: Notification = {
      id: "srv:done",
      serverId: "done",
      kind: "agent_job",
      title: "File ready",
      body: "",
      timestamp: 1,
    }
    replaceServerNotifications([question(), update])
    flush()
    render(() => <NotificationsSurface />)
    const all = screen.getByRole("tab", { name: "All" })
    expect(all).toHaveAttribute("aria-selected", "true")
    expect(screen.getByText("File ready")).toBeVisible()
    expect(screen.queryByRole("button", { name: /Dismiss: Weekly/ })).toBeNull()
    const warm = screen.getByRole("radio", { name: "Warm" })
    fireEvent.click(warm)
    fireEvent.click(screen.getByRole("button", { name: "Mark all read" }))
    flush()
    expect(isNotificationUnread("srv:notification-9")).toBe(false)
    replaceServerNotifications([
      { ...question(), read: true },
      { ...update, read: true },
    ])
    flush()
    fireEvent.keyDown(all, { key: "ArrowLeft" })
    flush()
    expect(
      screen.getByRole("tab", { name: "Needs you, 1 waiting" })
    ).toHaveFocus()
    expect(screen.queryByText("File ready")).toBeNull()
    expect(screen.getByRole("radio", { name: "Warm" })).toBe(warm)
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }))
    await Promise.resolve()
    flush()
    expect(mocks.answer).toHaveBeenCalledTimes(1)
    expect(
      screen.getByRole("tab", { name: "Needs you, 0 waiting" })
    ).toHaveAttribute("aria-selected", "true")
    expect(screen.getByText("You're all caught up")).toBeVisible()
    fireEvent.click(all)
    flush()
    expect(screen.getByText("File ready")).toBeVisible()
    expect(screen.getByText("Workflow run")).toBeVisible()
    expect(screen.queryByRole("button", { name: "Send answer" })).toBeNull()
  })

  it("offers an inbox answer even when no chat can be opened", () => {
    seed()
    flush()
    render(() => <NotificationList compact />)
    expect(screen.queryByRole("button", { name: "Open chat" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Send answer" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Answer here" }))
    flush()
    expect(screen.getByRole("radio", { name: "Warm" })).toBeVisible()
  })

  it("ignores held Enter when opening and closing a compact question", () => {
    seed()
    flush()
    render(() => <NotificationList compact />)
    for (const name of ["Answer here", "Hide question"]) {
      const toggle = screen.getByRole("button", { name })
      expect(fireEvent.keyDown(toggle, { key: "Enter", repeat: true })).toBe(
        false
      )
      for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
        expect(
          fireEvent.keyDown(toggle, { key: "Enter", repeat: true, ...ime })
        ).toBe(true)
      }
      expect(fireEvent.keyDown(toggle, { key: "Enter" })).toBe(true)
      expect(fireEvent.keyDown(toggle, { key: " " })).toBe(true)
      fireEvent.click(toggle)
      flush()
    }
    expect(screen.getByRole("button", { name: "Answer here" })).toHaveAttribute(
      "aria-expanded",
      "false"
    )
  })

  it("routes only to the approved Space, conversation and step", () => {
    const thread = { graphId: "space-a", sessionId: "author" }
    upsertNotification({ ...question(), thread })
    flush()
    render(() => <NotificationList compact />)
    mocks.available = false
    fireEvent.click(screen.getByRole("button", { name: "Open chat" }))
    flush()
    expect(mocks.open).not.toHaveBeenCalled()
    expect(mocks.toast).toHaveBeenCalledOnce()
    expect(needsYouList()).toHaveLength(1)
    mocks.available = true
    fireEvent.click(screen.getByRole("button", { name: "Open chat" }))
    flush()
    expect(mocks.selectWorkspace).toHaveBeenCalledWith({
      kgID: "space-a",
      isMain: false,
    })
    expect(mocks.open).toHaveBeenCalledWith(thread, "run-1", "s1", "p1")
    expect(needsYouList()).toHaveLength(1)
  })

  it("never borrows a later question from the run for an old alert", () => {
    upsertNotification({
      ...question(),
      workflowQuestion: {
        recipeId: "r1",
        runId: "run-1",
        stepRunId: "previous-step",
      },
    })
    flush()
    render(() => <NotificationList />)
    expect(screen.queryByRole("button", { name: "Send answer" })).toBeNull()
  })
})
