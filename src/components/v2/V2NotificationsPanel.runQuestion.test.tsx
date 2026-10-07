/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  isV2NotificationUnread,
  resetV2NotificationsForTest,
  upsertV2Notification,
} from "@/components/v2/v2Notifications"

// A workflow's question is answered IN the notification row, like a tool
// approval, so answering it there has to count as reading the row.

const mocks = vi.hoisted(() => ({ answer: vi.fn() }))

vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string) => text,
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
    workspaces: () => [],
    selectWorkspace: vi.fn(),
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

import { V2NotificationList } from "./V2NotificationsPanel"

describe("V2 notification workflow questions", () => {
  afterEach(() => {
    resetV2NotificationsForTest()
    vi.clearAllMocks()
  })

  it("marks the row read when its question is answered there", () => {
    upsertV2Notification({
      id: "srv:notification-9",
      serverId: "notification-9",
      serverKind: "workflow_needs_you",
      kind: "system",
      title: "Weekly brief needs you",
      body: "Which tone?",
      href: "/ai/workflows?r=r1&run=run-1",
      timestamp: Date.now(),
    })
    render(() => <V2NotificationList />)
    expect(isV2NotificationUnread("srv:notification-9")).toBe(true)

    fireEvent.click(screen.getByRole("radio", { name: "Warm" }))
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }))

    expect(mocks.answer).toHaveBeenCalledWith({
      runId: "run-1",
      recipeId: "r1",
      answers: { tone: "warm" },
    })
    expect(isV2NotificationUnread("srv:notification-9")).toBe(false)
  })
})
