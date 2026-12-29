import { createSignal, flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import {
  outcomeIsUnknown,
  resetClosedApprovalsForTest,
} from "@/hooks/useNotificationInbox"
import { WorkflowRunReportCard } from "./WorkflowRunReportCard"
import { parseWorkflowRunReport } from "./workflowRunReportCardProtocol"

const mocks = vi.hoisted(() => ({
  resolveRecipeMutate: vi.fn(),
  resolveAutoMutate: vi.fn(),
  approveTool: vi.fn(),
  rejectTool: vi.fn(),
  openWorkflowTarget: vi.fn(),
}))

vi.mock("@/i18n", () => ({
  msg: (s: string) => s,
  useT: () => (text: string) => text,
  T: (props: { children: unknown }) => props.children,
}))

const [uid, setUid] = createSignal("reader")
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: uid() }) }),
}))

vi.mock("@/hooks/useRecipes", () => ({
  useResolveRecipeAction: () => ({
    isPending: false,
    mutate: mocks.resolveRecipeMutate,
  }),
}))

vi.mock("@/hooks/useAutomations", () => ({
  useResolveAutomationAction: () => ({
    isPending: false,
    mutate: mocks.resolveAutoMutate,
  }),
}))

vi.mock("@/api/passkeys", () => ({
  resolveApprovalWithPasskeyRetry: async (
    _id: string,
    fn: (proof?: string) => Promise<unknown>
  ) => fn(undefined),
}))

vi.mock("@/api/toolApprovals", () => ({
  approveToolApproval: mocks.approveTool,
  rejectToolApproval: mocks.rejectTool,
}))

vi.mock("@/components/workflows/workflowNavigation", () => ({
  openWorkflowTarget: mocks.openWorkflowTarget,
}))

beforeEach(() => {
  mocks.resolveRecipeMutate.mockReset().mockResolvedValue({ status: "applied" })
  mocks.resolveAutoMutate.mockReset().mockResolvedValue({ status: "applied" })
  mocks.approveTool.mockReset().mockResolvedValue({ status: "approved" })
  mocks.rejectTool.mockReset().mockResolvedValue({ status: "rejected" })
  mocks.openWorkflowTarget.mockReset()
})

afterEach(cleanup)

describe("WorkflowRunReportCard", () => {
  it("parses workflow_run_report and resolves recipe_action and tool_approval items inline", async () => {
    const raw = {
      kind: "workflow_run_report",
      provenance: {
        recipeId: "rec-1",
        recipeName: "Pushy sender triage",
        runId: "run-42",
        status: "awaiting_approval",
      },
      wakeReason: "2 pushy senders need review",
      pendingApprovals: [
        {
          source: "recipe_action",
          actionId: "act-1",
          runId: "run-42",
          recipeId: "rec-1",
          toolName: "gmail_create_draft",
          summary: "Draft reply to Sam",
          arguments: '{"to":"sam@example.com"}',
        },
        {
          source: "tool_approval",
          approvalId: "ta-7",
          runId: "run-42",
          recipeId: "rec-1",
          toolName: "discord_send_message",
          summary: "Send Discord ping",
        },
      ],
    }

    const report = parseWorkflowRunReport(raw)
    expect(report).not.toBeNull()

    const queryClient = new QueryClient()
    render(() => (
      <QueryClientProvider client={queryClient}>
        <WorkflowRunReportCard report={report!} />
      </QueryClientProvider>
    ))

    expect(screen.getByText("Pushy sender triage")).toBeTruthy()
    expect(screen.getByText("2 pushy senders need review")).toBeTruthy()

    const approveBtns = screen.getAllByTestId("workflow-approval-approve-btn")
    const rejectBtns = screen.getAllByTestId("workflow-approval-reject-btn")
    expect(approveBtns).toHaveLength(2)
    expect(rejectBtns).toHaveLength(2)

    // Approve first item (recipe_action)
    fireEvent.click(approveBtns[0])
    await waitFor(() => {
      expect(mocks.resolveRecipeMutate).toHaveBeenCalledWith({
        actionId: "act-1",
        apply: true,
        runId: "run-42",
      })
      expect(screen.getByText("Approved")).toBeTruthy()
    })

    // Reject second item (tool_approval)
    fireEvent.click(rejectBtns[1])
    await waitFor(() => {
      expect(mocks.rejectTool).toHaveBeenCalledWith("ta-7")
      expect(screen.getByText("Rejected")).toBeTruthy()
    })

    // Open run button navigates to workflow run.
    fireEvent.click(screen.getByRole("button", { name: "Open run" }))
    expect(mocks.openWorkflowTarget).toHaveBeenCalledWith({
      recipeId: "rec-1",
      runId: "run-42",
    })
  })

  it("reports resolved-but-failed actions distinctly and rejects unknown approval sources", async () => {
    mocks.resolveRecipeMutate.mockResolvedValueOnce({ status: "failed" })
    const report = parseWorkflowRunReport({
      kind: "workflow_run_report",
      provenance: {
        recipeId: "rec-1",
        recipeName: "Pushy sender triage",
        runId: "run-43",
        status: "awaiting_approval",
      },
      pendingApprovals: [
        {
          source: "recipe_action",
          actionId: "act-fail",
          runId: "run-43",
          toolName: "gmail_create_draft",
          summary: "Draft reply",
        },
        {
          source: "future_unknown_source",
          actionId: "act-unknown",
          runId: "run-43",
          toolName: "mystery_tool",
          summary: "Unknown approval",
        },
      ],
    })
    expect(report).not.toBeNull()

    const queryClient = new QueryClient()
    render(() => (
      <QueryClientProvider client={queryClient}>
        <WorkflowRunReportCard report={report!} />
      </QueryClientProvider>
    ))

    const approveBtns = screen.getAllByTestId("workflow-approval-approve-btn")
    fireEvent.click(approveBtns[0])
    await waitFor(() => {
      expect(
        screen.getByText("Approved, but the tool reported an error.")
      ).toBeTruthy()
      expect(screen.queryByText("Approved")).toBeNull()
    })

    fireEvent.click(approveBtns[1])
    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeTruthy()
    })
    expect(mocks.resolveRecipeMutate).toHaveBeenCalledTimes(1)
  })

  it("opens automation detail when report carries only automationId", () => {
    const report = parseWorkflowRunReport({
      kind: "workflow_run_report",
      provenance: {
        automationId: "auto-7",
        recipeName: "Scheduled ping",
        status: "failed",
      },
      errorMessage: "provider error",
    })
    expect(report).not.toBeNull()

    const queryClient = new QueryClient()
    render(() => (
      <QueryClientProvider client={queryClient}>
        <WorkflowRunReportCard report={report!} />
      </QueryClientProvider>
    ))

    fireEvent.click(screen.getByRole("button", { name: "Open run" }))
    expect(mocks.openWorkflowTarget).toHaveBeenCalledWith({
      automationId: "auto-7",
    })
  })

  it.each([
    ["tool_approval_tool_changed", /This tool has changed since/, 2],
    ["tool_approval_tool_keeps_changing", /This tool keeps changing/, 0],
  ])(
    "says why a tool approval ran nothing (%s)",
    async (code, why, buttons) => {
      mocks.approveTool.mockRejectedValue(
        new DittoHTTPError(412, "server sentence", { payload: { code } })
      )
      const report = parseWorkflowRunReport({
        kind: "workflow_run_report",
        provenance: { runId: "run-42", status: "awaiting_approval" },
        pendingApprovals: [
          {
            source: "tool_approval",
            approvalId: "ta-7",
            runId: "run-42",
            toolName: "notes__create_note",
            summary: "Create a note",
          },
        ],
      })
      render(() => (
        <QueryClientProvider client={new QueryClient()}>
          <WorkflowRunReportCard report={report!} />
        </QueryClientProvider>
      ))
      const approve = screen.getByTestId("workflow-approval-approve-btn")
      approve.focus()
      fireEvent.click(approve)
      // What a browser does when the button is disabled.
      approve.blur()
      await waitFor(() => expect(screen.getByText(why)).toBeTruthy())
      // The focus is never left on a button that is gone or was disabled.
      expect(document.activeElement).toHaveTextContent(why)
      // A closed request has nothing left to decide.
      expect(
        screen.queryAllByTestId(/^workflow-approval-.*-btn$/)
      ).toHaveLength(buttons)
      expect(screen.queryByText(/server sentence/)).toBeNull()
    }
  )

  const toolReport = () =>
    parseWorkflowRunReport({
      kind: "workflow_run_report",
      provenance: { runId: "run-42", status: "awaiting_approval" },
      pendingApprovals: [
        {
          source: "tool_approval",
          approvalId: "ta-9",
          runId: "run-42",
          toolName: "notes__create_note",
          summary: "Create a note",
        },
      ],
    })!
  const showReport = () =>
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <WorkflowRunReportCard report={toolReport()} />
      </QueryClientProvider>
    ))

  it("leaves the focus where the person has put it meanwhile", async () => {
    mocks.approveTool.mockRejectedValue(
      new DittoHTTPError(409, "server sentence", {
        payload: { code: "tool_approval_tool_keeps_changing" },
      })
    )
    showReport()
    const field = document.body.appendChild(document.createElement("textarea"))
    const approve = screen.getByTestId("workflow-approval-approve-btn")
    approve.focus()
    fireEvent.click(approve)
    field.focus()
    await waitFor(() =>
      expect(screen.getByText(/This tool keeps changing/)).toBeTruthy()
    )
    expect(document.activeElement).toBe(field)
    field.remove()
  })

  it("doesn't offer a call again that may have run", async () => {
    mocks.approveTool.mockRejectedValue(
      new DittoHTTPError(504, "server sentence", {
        payload: { code: "tool_approval_outcome_unknown" },
      })
    )
    const first = showReport()
    fireEvent.click(screen.getByTestId("workflow-approval-approve-btn"))
    const closed = () => {
      expect(screen.getByText(/We don't know whether this ran/)).toBeTruthy()
      expect(screen.queryAllByTestId(/^workflow-approval-.*-btn$/)).toEqual([])
    }
    await waitFor(closed)
    first.unmount()
    // The same report, loaded again from the history.
    showReport()
    closed()

    // Another person's report says nothing of it.
    setUid("somebody-else")
    flush()
    expect(screen.queryByText(/We don't know whether this ran/)).toBeNull()
    setUid("reader")
    resetClosedApprovalsForTest()
  })

  it("keeps an answer with the person who approved", async () => {
    let refuse!: (error: Error) => void
    mocks.approveTool.mockReturnValue(
      new Promise((_, reject) => (refuse = reject))
    )
    showReport()
    fireEvent.click(screen.getByTestId("workflow-approval-approve-btn"))
    await waitFor(() => expect(mocks.approveTool).toHaveBeenCalled())
    setUid("somebody-else")
    refuse(
      new DittoHTTPError(504, "server sentence", {
        payload: { code: "tool_approval_outcome_unknown" },
      })
    )
    await waitFor(() => expect(outcomeIsUnknown("reader", "ta-9")).toBe(true))
    expect(outcomeIsUnknown("somebody-else", "ta-9")).toBe(false)
    // Their report shows neither the decision nor its answer.
    expect(screen.queryByText(/We don't know whether this ran/)).toBeNull()
    expect(screen.getByTestId("workflow-approval-approve-btn")).toBeEnabled()
    resetClosedApprovalsForTest()
    setUid("reader")
  })
})
