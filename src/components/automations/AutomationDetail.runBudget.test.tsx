/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AutomationSchema } from "@/api/automations"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import type { JSX } from "@solidjs/web"

const mocks = vi.hoisted(() => ({ runs: [] as unknown[] }))

vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT:
    () =>
    (text: string, params?: Record<string, string | number>): string => {
      if (!params) return text
      return text.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
        name in params ? String(params[name]) : match
      )
    },
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
  Plural: () => null,
}))
vi.mock("@/hooks/useAutomations", () => ({
  useAutomationRuns: () => ({
    isSuccess: true,
    isPending: false,
    isError: false,
    isRefetchError: false,
    get data() {
      return { runs: mocks.runs }
    },
  }),
  useDeleteAutomation: () => ({ isPending: false, mutate: vi.fn() }),
  useRunAutomationNow: () => ({ isPending: false, mutate: vi.fn() }),
  useSetAutomationEnabled: () => ({ isPending: false, mutate: vi.fn() }),
}))
vi.mock("./AutomationForm", () => ({
  AutomationForm: (props: { onDone: () => void }) => (
    <button type="button" onClick={() => props.onDone()}>
      Form closes
    </button>
  ),
}))

import { AutomationDetail } from "./AutomationDetail"

// DITTO-4315: Cancel and Save go away with the form.
it("puts focus back on Edit when the form closes", async () => {
  const automation = AutomationSchema.parse({
    id: "auto-edit",
    userId: "u1",
    name: "Weekday digest",
    enabled: true,
    status: "active",
    triggerType: "cron",
    cronExpr: "0 8 * * 1-5",
    timezone: "UTC",
    executionMode: "agentic",
    allowedTools: [],
    autoApproveTools: [],
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-02T08:00:00Z",
  })
  render(() => (
    <ConfirmationDialogProvider>
      <AutomationDetail
        automation={automation}
        onBack={() => {}}
        onSelectRun={() => {}}
        onDeleted={() => {}}
        writable
      />
    </ConfirmationDialogProvider>
  ))

  fireEvent.click(screen.getByRole("button", { name: "Edit workflow" }))
  const close = await screen.findByRole("button", { name: "Form closes" })
  close.focus()
  fireEvent.click(close)
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Edit workflow" })
    )
  )
})

describe("AutomationDetail bounded run budget UI", () => {
  beforeEach(() => {
    mocks.runs = []
  })

  it("shows '3 of 5 runs left' and explicit failed-run budget note", () => {
    const activeBounded = AutomationSchema.parse({
      id: "auto-bounded",
      userId: "u1",
      name: "Weekday digest",
      enabled: true,
      status: "active",
      triggerType: "cron",
      cronExpr: "0 8 * * 1-5",
      timezone: "UTC",
      executionMode: "agentic",
      allowedTools: [],
      autoApproveTools: [],
      maxRuns: 5,
      runCount: 2,
      runsCompleted: 2,
      runsReserved: 2,
      runsRemaining: 3,
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-02T08:00:00Z",
    })

    render(() => (
      <ConfirmationDialogProvider>
        <AutomationDetail
          automation={activeBounded}
          onBack={() => {}}
          onSelectRun={() => {}}
          onDeleted={() => {}}
          writable
        />
      </ConfirmationDialogProvider>
    ))

    expect(screen.getByText("3 of 5 runs left")).toBeTruthy()
    expect(
      screen.getByText(
        /Failed scheduled runs count toward the run limit\. Manual Run now runs do not\./
      )
    ).toBeTruthy()
  })

  it("hides the run-limit note when only expiresAt is set without a run limit", () => {
    const expiresOnly = AutomationSchema.parse({
      id: "auto-exp-only",
      userId: "u1",
      name: "Expiry only workflow",
      enabled: true,
      status: "active",
      triggerType: "cron",
      cronExpr: "0 8 * * *",
      timezone: "UTC",
      executionMode: "agentic",
      allowedTools: [],
      autoApproveTools: [],
      maxRuns: 0,
      runCount: 1,
      expiresAt: "2026-12-20T08:00:00Z",
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-02T08:00:00Z",
    })

    render(() => (
      <ConfirmationDialogProvider>
        <AutomationDetail
          automation={expiresOnly}
          onBack={() => {}}
          onSelectRun={() => {}}
          onDeleted={() => {}}
          writable
        />
      </ConfirmationDialogProvider>
    ))

    expect(
      screen.queryByText(/Failed scheduled runs count toward the run limit/)
    ).toBeNull()
  })

  it("shows completed state banner with final run link and hides pause/resume", () => {
    const onSelectRun = vi.fn()
    const completed = AutomationSchema.parse({
      id: "auto-done",
      userId: "u1",
      name: "Campaign monitor",
      enabled: false,
      status: "completed_by_limit",
      triggerType: "cron",
      cronExpr: "0 8 * * *",
      timezone: "UTC",
      executionMode: "agentic",
      allowedTools: [],
      autoApproveTools: [],
      maxRuns: 3,
      runCount: 3,
      runsCompleted: 3,
      runsReserved: 3,
      runsRemaining: 0,
      completionReason: "max_runs_reached",
      completedAt: "2026-12-03T08:00:10Z",
      finalRunId: "run-final-3",
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-03T08:00:10Z",
    })

    render(() => (
      <ConfirmationDialogProvider>
        <AutomationDetail
          automation={completed}
          onBack={() => {}}
          onSelectRun={onSelectRun}
          onDeleted={() => {}}
          writable
        />
      </ConfirmationDialogProvider>
    ))

    expect(screen.getByTestId("workflow-completed-banner")).toBeTruthy()
    expect(screen.getByText("0 of 3 runs left")).toBeTruthy()
    expect(screen.queryByLabelText("Pause workflow")).toBeNull()
    expect(screen.queryByLabelText("Resume workflow")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "View final run" }))
    expect(onSelectRun).toHaveBeenCalledWith("run-final-3")
  })

  it("opens the newest run when finalRunId is empty even after sorting oldest-first", () => {
    const onSelectRun = vi.fn()
    mocks.runs = [
      {
        id: "run-old",
        automationId: "auto-done-fallback",
        userId: "u1",
        status: "completed",
        trigger: "scheduled",
        createdAt: "2026-12-01T08:00:00Z",
      },
      {
        id: "run-newest",
        automationId: "auto-done-fallback",
        userId: "u1",
        status: "completed",
        trigger: "scheduled",
        createdAt: "2026-12-03T08:00:00Z",
      },
    ]
    const completed = AutomationSchema.parse({
      id: "auto-done-fallback",
      userId: "u1",
      name: "Fallback final run",
      enabled: false,
      status: "completed_by_limit",
      triggerType: "cron",
      cronExpr: "0 8 * * *",
      timezone: "UTC",
      executionMode: "agentic",
      allowedTools: [],
      autoApproveTools: [],
      maxRuns: 2,
      runCount: 2,
      runsCompleted: 2,
      runsReserved: 2,
      runsRemaining: 0,
      completionReason: "max_runs_reached",
      finalRunId: "",
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-03T08:00:10Z",
    })

    render(() => (
      <ConfirmationDialogProvider>
        <AutomationDetail
          automation={completed}
          onBack={() => {}}
          onSelectRun={onSelectRun}
          onDeleted={() => {}}
          writable
        />
      </ConfirmationDialogProvider>
    ))

    const sortSelect = screen.getByTestId("run-history-sort")
    fireEvent.change(sortSelect, { target: { value: "oldest" } })
    flush()

    fireEvent.click(screen.getByRole("button", { name: "View final run" }))
    expect(onSelectRun).toHaveBeenCalledWith("run-newest")
  })
})
