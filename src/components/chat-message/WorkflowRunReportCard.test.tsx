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
import {
  parseWorkflowRunReport,
  WorkflowRunReportCard,
} from "./WorkflowRunReportCard"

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
})
