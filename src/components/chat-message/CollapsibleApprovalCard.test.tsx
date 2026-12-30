import { createRoot, createSignal, flush, Show } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ToolApproval } from "@/api/chatToolApprovals"
import type { ComposioActionProposalResponse } from "@/api/composio"
import { clearHydratedChatCardStates } from "@/lib/chatCardState"
import { DittoHTTPError } from "@/types/errors"
import {
  createApprovalCollapse,
  DecidedApprovalShell,
} from "./CollapsibleApprovalCard"
import { ToolApprovalCard } from "./ToolApprovalCard"
import {
  parseToolApprovalProposal,
  type ToolApprovalProposal,
} from "./toolApprovalCardProtocol"
import { ComposioActionApprovalCard } from "./ComposioActionApprovalCard"
import { type ComposioActionProposal } from "./composioActionApprovalCardProtocol"
import { BrowserActionApprovalCard } from "./BrowserActionApprovalCard"
import { type BrowserActionProposal } from "./browserActionApprovalCardProtocol"
import { ArtifactDeleteApprovalCard } from "./ArtifactDeleteApprovalCard"
import { type ArtifactDeleteProposal } from "./artifactDeleteApprovalCardProtocol"
import { WorkflowApprovalCard } from "./WorkflowApprovalCard"
import { type WorkflowApprovalProposal } from "./workflowApprovalCardProtocol"

const mocks = vi.hoisted(() => ({
  getTool: vi.fn(),
  approveTool: vi.fn(),
  rejectTool: vi.fn(),
  getComposio: vi.fn(),
  approveComposio: vi.fn(),
  denyComposio: vi.fn(),
  reportOutcome: vi.fn(),
  confirmBrowser: vi.fn(),
  deleteArtifact: vi.fn(),
  approveWorkflow: vi.fn(),
  cancelWorkflow: vi.fn(),
}))

vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/fetchDittoAPI")>()
  return { ...actual, fetchDittoAPIOrThrow: mocks.getTool }
})

vi.mock("@/api/chatToolApprovals", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/api/chatToolApprovals")>()
  return {
    ...actual,
    approveToolApproval: mocks.approveTool,
    rejectToolApproval: mocks.rejectTool,
  }
})

vi.mock("@/api/composio", () => ({
  getComposioActionProposal: mocks.getComposio,
  approveComposioActionProposal: mocks.approveComposio,
  editComposioActionDraft: vi.fn(),
  denyComposioActionProposal: mocks.denyComposio,
}))

vi.mock("./cardOutcome", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./cardOutcome")>()),
  useCardOutcome: () => mocks.reportOutcome,
}))

vi.mock("@/api/browserSessions", () => ({
  confirmBrowserAction: mocks.confirmBrowser,
}))

vi.mock("@/hooks/useAgentArtifacts", () => ({
  useDeleteAgentArtifact: () => ({
    isPending: false,
    mutate: mocks.deleteArtifact,
  }),
  useAgentArtifactExists: () => ({
    data: true,
    isSuccess: true,
  }),
}))

vi.mock("@/api/agentWorkflows", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/agentWorkflows")>()
  return {
    ...actual,
    approveAgentWorkflow: mocks.approveWorkflow,
    cancelAgentWorkflow: mocks.cancelWorkflow,
  }
})

vi.mock("@/hooks/useAgentWorkflows", () => ({
  useAgentWorkflowDetail: () => ({
    isPending: false,
    data: undefined,
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

const future = () => new Date(Date.now() + 10 * 60_000).toISOString()

function mountWithQuery(ui: () => unknown) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>{ui() as never}</QueryClientProvider>
  ))
}

function toolProposal(
  spec: Record<string, unknown> = {}
): ToolApprovalProposal {
  return parseToolApprovalProposal({
    kind: "tool_approval_proposal",
    approvalId: "approval-1",
    status: "awaiting_confirmation",
    message: "Approval request created.",
    spec: {
      approvalId: "approval-1",
      toolName: "calendar_create_event",
      toolTitle: "Create calendar event",
      summary: "Create Standup",
      arguments: {
        title: "Daily Standup",
        location: "Conference Room B",
        description: "Sync on sprint milestones",
      },
      expiresAt: future(),
      ...spec,
    },
  }) as ToolApprovalProposal
}

function toolRow(
  status: ToolApproval["status"],
  extra: Partial<ToolApproval> = {}
): ToolApproval {
  return {
    id: "approval-1",
    status,
    toolName: "calendar_create_event",
    toolTitle: "Create calendar event",
    summary: "",
    arguments: {
      title: "Daily Standup",
      location: "Conference Room B",
      description: "Sync on sprint milestones",
    },
    expiresAt: future(),
    ...extra,
  }
}

describe("createApprovalCollapse", () => {
  it("auto-collapses once decided, stays expandable, and resets on key change", () => {
    let setDecided!: (value: boolean) => void
    let setKey!: (value: string) => void
    let collapse!: ReturnType<typeof createApprovalCollapse>
    let dispose!: () => void

    createRoot((d) => {
      dispose = d
      const [decided, _setDecided] = createSignal(false)
      const [key, _setKey] = createSignal("u1:a1")
      setDecided = _setDecided
      setKey = _setKey
      collapse = createApprovalCollapse(decided, key)
    })

    try {
      expect(collapse.collapsible()).toBe(false)
      expect(collapse.expanded()).toBe(true)
      expect(collapse.collapsed()).toBe(false)

      // Toggling while undecided is a no-op.
      collapse.toggle()
      expect(collapse.expanded()).toBe(true)

      // Transitioning to decided collapses automatically.
      setDecided(true)
      flush()
      expect(collapse.collapsible()).toBe(true)
      expect(collapse.collapsed()).toBe(true)
      expect(collapse.expanded()).toBe(false)

      // User can expand and collapse manually.
      collapse.toggle()
      flush()
      expect(collapse.expanded()).toBe(true)
      expect(collapse.collapsed()).toBe(false)

      // Switching to a different approval resets expansion to collapsed.
      setKey("u1:a2")
      flush()
      expect(collapse.collapsed()).toBe(true)
      expect(collapse.expanded()).toBe(false)
    } finally {
      dispose()
    }
  })

  it("starts collapsed on mount when already decided", () => {
    createRoot((dispose) => {
      const collapse = createApprovalCollapse(
        () => true,
        () => "u1:a1"
      )
      expect(collapse.collapsible()).toBe(true)
      expect(collapse.collapsed()).toBe(true)
      expect(collapse.expanded()).toBe(false)
      dispose()
    })
  })
})

describe("approval card collapse behavior", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    clearHydratedChatCardStates()
  })

  afterEach(() => {
    cleanup()
    clearHydratedChatCardStates()
  })

  it("collapses ToolApprovalCard after Approve and expands/collapses details on click", async () => {
    mocks.getTool.mockResolvedValue(toolRow("pending"))
    mocks.approveTool.mockResolvedValue({
      ok: toolRow("applied"),
      err: undefined,
    })

    const { container } = mountWithQuery(() => (
      <ToolApprovalCard proposal={toolProposal()} />
    ))

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^approve$/i })).toBeEnabled()
    )
    expect(screen.getAllByText("Daily Standup")[0]).toBeInTheDocument()
    expect(screen.getAllByText("Conference Room B")[0]).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /^approve$/i }))
    flush()

    await waitFor(() =>
      expect(
        screen.getByText("Approved. Ditto is picking it up from here.")
      ).toBeInTheDocument()
    )

    const root = container.querySelector("[data-tool-approval='approval-1']")
    expect(root).toHaveAttribute("data-approval-collapsed", "true")
    expect(screen.queryByText("Conference Room B")).toBeNull()

    const toggle = screen.getByRole("button", { name: /show details/i })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(toggle).not.toHaveAttribute("aria-controls")

    fireEvent.click(toggle)
    flush()

    expect(root).toHaveAttribute("data-approval-collapsed", "false")
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    const detailsPanel = root?.querySelector("[data-approval-details]")
    expect(detailsPanel?.id).toBeTruthy()
    expect(toggle).toHaveAttribute("aria-controls", detailsPanel?.id ?? "")
    expect(screen.getAllByText("Daily Standup")[0]).toBeInTheDocument()
    expect(screen.getAllByText("Conference Room B")[0]).toBeInTheDocument()
    expect(screen.getByText("Review details")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /hide details/i }))
    flush()

    expect(root).toHaveAttribute("data-approval-collapsed", "true")
    expect(screen.queryByText("Conference Room B")).toBeNull()
  })

  it("collapses ToolApprovalCard after Reject and stays expandable", async () => {
    mocks.getTool.mockResolvedValue(toolRow("pending"))
    mocks.rejectTool.mockResolvedValue({
      ok: toolRow("rejected"),
      err: undefined,
    })

    const { container } = mountWithQuery(() => (
      <ToolApprovalCard proposal={toolProposal()} />
    ))

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /reject/i })).toBeEnabled()
    )

    fireEvent.click(screen.getByRole("button", { name: /reject/i }))
    flush()

    await waitFor(() =>
      expect(
        screen.getByText("Rejected. Nothing was sent or changed.")
      ).toBeInTheDocument()
    )

    const root = container.querySelector("[data-tool-approval='approval-1']")
    expect(root).toHaveAttribute("data-approval-collapsed", "true")
    expect(screen.queryByText("Conference Room B")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: /show details/i }))
    flush()

    expect(screen.getAllByText("Conference Room B")[0]).toBeInTheDocument()
  })

  it("mounts already-decided ToolApprovalCard collapsed", async () => {
    mocks.getTool.mockResolvedValue(toolRow("applied"))

    const { container } = mountWithQuery(() => (
      <ToolApprovalCard proposal={toolProposal()} />
    ))

    await waitFor(() =>
      expect(
        screen.getByText("Approved. Ditto is picking it up from here.")
      ).toBeInTheDocument()
    )

    const root = container.querySelector("[data-tool-approval='approval-1']")
    expect(root).toHaveAttribute("data-approval-collapsed", "true")
    expect(screen.queryByText("Conference Room B")).toBeNull()
  })

  it("keeps failed ToolApprovalCard expanded so error details stay visible", async () => {
    mocks.getTool.mockResolvedValue(
      toolRow("failed", { error: "calendar: permission denied" })
    )

    const { container } = mountWithQuery(() => (
      <ToolApprovalCard proposal={toolProposal()} />
    ))

    await waitFor(() =>
      expect(
        screen.getByText("calendar: permission denied")
      ).toBeInTheDocument()
    )
    expect(container.querySelector("[data-approval-collapsed]")).toBeNull()
    expect(screen.getAllByText("Conference Room B")[0]).toBeInTheDocument()
  })

  it("collapses EmailSendApproval on confirmed send and rejection, and expands to show body", async () => {
    const emailRow = (status: ToolApproval["status"]): ToolApproval =>
      toolRow(status, {
        toolName: "gmail_send",
        toolTitle: "Send email",
        result: status === "applied" ? { id: "msg-1" } : undefined,
        presentation: {
          kind: "email_send",
          provider: "gmail",
          sender: "founder@example.com",
          to: ["sam@example.com"],
          cc: [],
          bcc: [],
          subject: "Q4 Roadmap",
          hasSubject: true,
          body: "Let's finalize the roadmap on Friday.",
          bodyFormat: "text",
          editable: status === "pending",
          editableFields: status === "pending" ? ["to", "subject", "body"] : [],
        },
      })

    mocks.getTool.mockResolvedValue(emailRow("pending"))
    mocks.approveTool.mockResolvedValue({
      ok: emailRow("applied"),
      err: undefined,
    })

    const { container } = mountWithQuery(() => (
      <ToolApprovalCard
        proposal={toolProposal({
          toolName: "gmail_send",
          toolTitle: "Send email",
        })}
      />
    ))

    await screen.findByRole("heading", { name: "Q4 Roadmap" })
    expect(
      screen.getByDisplayValue("Let's finalize the roadmap on Friday.")
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /^send$/i }))
    flush()

    await screen.findByText("Sent from founder@example.com")
    const root = container.querySelector('[data-tool-approval-kind="email"]')
    expect(root).toHaveAttribute("data-approval-collapsed", "true")
    expect(
      screen.queryByText("Let's finalize the roadmap on Friday.")
    ).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: /show details/i }))
    flush()

    expect(root).toHaveAttribute("data-approval-collapsed", "false")
    expect(
      screen.getByText("Let's finalize the roadmap on Friday.")
    ).toBeInTheDocument()
    expect(screen.getByText("sam@example.com")).toBeInTheDocument()
  })

  it("collapses ComposioActionApprovalCard on approve and deny and expands to show arguments/result", async () => {
    const proposal: ComposioActionProposal = {
      kind: "composio_action_proposal",
      proposalId: "comp-1",
      status: "awaiting_confirmation",
      message: "",
      spec: {
        proposalId: "comp-1",
        appName: "Notion",
        toolkitSlug: "notion",
        actionName: "Archive Page",
        toolSlug: "NOTION_ARCHIVE_PAGE",
        arguments: { page_id: "pg-999" },
        expiresAt: future(),
      },
    }
    const row = (
      status: ComposioActionProposalResponse["status"],
      result?: unknown
    ): ComposioActionProposalResponse => ({
      proposalId: "comp-1",
      status,
      toolkitSlug: "notion",
      appName: "Notion",
      toolSlug: "NOTION_ARCHIVE_PAGE",
      actionName: "Archive Page",
      arguments: { page_id: "pg-999" },
      expiresAt: future(),
      createdAt: "2026-12-01T00:00:00Z",
      result,
    })

    mocks.getComposio.mockResolvedValue({ ok: row("pending") })
    mocks.denyComposio.mockResolvedValue({ ok: row("denied") })

    const { container } = mountWithQuery(() => (
      <ComposioActionApprovalCard proposal={proposal} />
    ))

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /reject/i })).toBeEnabled()
    )
    expect(screen.getByText(/pg-999/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /reject/i }))
    flush()

    await screen.findByText(/rejected — nothing was changed/i)
    const root = container.querySelector(
      '[data-composio-action-proposal="comp-1"]'
    )
    expect(root).toHaveAttribute("data-approval-collapsed", "true")
    expect(screen.queryByText(/pg-999/)).toBeNull()
    await waitFor(() =>
      expect(document.activeElement).toHaveTextContent(
        /rejected — nothing was changed/i
      )
    )

    fireEvent.click(screen.getByRole("button", { name: /show details/i }))
    flush()

    expect(root).toHaveAttribute("data-approval-collapsed", "false")
    expect(screen.getByText(/pg-999/)).toBeInTheDocument()
  })

  it("focuses the decided outcome when a generic ComposioActionApprovalCard is approved", async () => {
    const proposal: ComposioActionProposal = {
      kind: "composio_action_proposal",
      proposalId: "comp-2",
      status: "awaiting_confirmation",
      message: "",
      spec: {
        proposalId: "comp-2",
        appName: "Notion",
        toolkitSlug: "notion",
        actionName: "Archive Page",
        toolSlug: "NOTION_ARCHIVE_PAGE",
        arguments: { page_id: "pg-1000" },
        expiresAt: future(),
      },
    }
    const row = (
      status: ComposioActionProposalResponse["status"],
      result?: unknown
    ): ComposioActionProposalResponse => ({
      proposalId: "comp-2",
      status,
      toolkitSlug: "notion",
      appName: "Notion",
      toolSlug: "NOTION_ARCHIVE_PAGE",
      actionName: "Archive Page",
      arguments: { page_id: "pg-1000" },
      expiresAt: future(),
      createdAt: "2026-12-01T00:00:00Z",
      result,
    })

    mocks.getComposio.mockResolvedValue({ ok: row("pending") })
    mocks.approveComposio.mockResolvedValue({
      ok: row("approved", { archived: true }),
    })

    const { container } = mountWithQuery(() => (
      <ComposioActionApprovalCard proposal={proposal} />
    ))

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^approve$/i })).toBeEnabled()
    )
    fireEvent.click(screen.getByRole("button", { name: /^approve$/i }))
    flush()

    await screen.findByText(/approved and completed/i)
    const root = container.querySelector(
      '[data-composio-action-proposal="comp-2"]'
    )
    expect(root).toHaveAttribute("data-approval-collapsed", "true")
    await waitFor(() =>
      expect(document.activeElement).toHaveTextContent(
        /approved and completed/i
      )
    )
  })

  it("collapses BrowserActionApprovalCard after confirm or cancel and stays expandable", async () => {
    const proposal: BrowserActionProposal = {
      kind: "browser_action_proposal",
      status: "awaiting_confirmation",
      confirmationToken: "tok-1",
      action: "submit_form",
      classification: "externally_consequential",
      dry_run: {
        action: "submit_form",
        target: { name: "Checkout button" },
        description: "Click checkout",
      },
    }
    mocks.confirmBrowser.mockResolvedValue(undefined)

    const { container } = render(() => (
      <BrowserActionApprovalCard proposal={proposal} />
    ))

    expect(
      screen.getByText(/CAPTCHA, MFA, and site security/i)
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /confirm/i }))
    flush()

    await screen.findByText("Action completed")
    expect(
      container.querySelector('[data-approval-collapsed="true"]')
    ).not.toBeNull()
    expect(screen.queryByText(/CAPTCHA, MFA, and site security/i)).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: /show details/i }))
    flush()

    expect(
      screen.getByText(/CAPTCHA, MFA, and site security/i)
    ).toBeInTheDocument()
  })

  describe("BrowserActionApprovalCard failures", () => {
    const proposal: BrowserActionProposal = {
      kind: "browser_action_proposal",
      status: "awaiting_confirmation",
      confirmationToken: "tok-fail",
      action: "click",
      classification: "externally_consequential",
      dry_run: {
        action: "click",
        target: { name: "Post" },
        description: "Posts only after confirmation",
      },
    }
    const raw = "dial tcp 10.0.0.4:9222: connection refused"

    const confirmAndFail = async (cause: unknown) => {
      mocks.confirmBrowser.mockRejectedValue(cause)
      const view = render(() => (
        <BrowserActionApprovalCard proposal={proposal} />
      ))
      fireEvent.click(screen.getByRole("button", { name: "Confirm" }))
      flush()
      const alert = await screen.findByRole("alert")
      expect(alert).toHaveTextContent("Couldn't complete the browser action")
      expect(view.container).not.toHaveTextContent(raw)
      return alert
    }

    const expectSpent = () => {
      expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull()
      expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull()
      expect(screen.queryByText(/nothing changed/i)).toBeNull()
      expect(screen.queryByText(/Nothing happens until/i)).toBeNull()
      expect(mocks.confirmBrowser).toHaveBeenCalledTimes(1)
      // Nothing is left to press, so the waiting agent is resumed here.
      expect(mocks.reportOutcome.mock.calls).toEqual([
        ["unknown", "click Post"],
      ])
    }

    it("never offers a spent approval again when the action failed", async () => {
      const alert = await confirmAndFail(new DittoHTTPError(502, raw))
      expect(alert).toHaveTextContent(/can't tell whether the action/i)
      expect(
        screen.getByRole("button", { name: "Send feedback" })
      ).toBeInTheDocument()
      expectSpent()
    })

    it("asks for a new proposal when the approval expired", async () => {
      const alert = await confirmAndFail(new DittoHTTPError(410, raw))
      expect(alert).toHaveTextContent(/expired or was already used/i)
      expect(screen.queryByRole("button", { name: "Send feedback" })).toBeNull()
      expectSpent()
    })

    it("treats a lost response as unknown, not as retryable", async () => {
      const alert = await confirmAndFail(new TypeError(raw))
      expect(alert).toHaveTextContent(/can't tell whether the action/i)
      expectSpent()
    })

    it.each([401, 403])(
      "keeps Confirm after a %i, which does not use up the approval",
      async (status) => {
        await confirmAndFail(new DittoHTTPError(status, raw))
        expect(mocks.reportOutcome).not.toHaveBeenCalled()
        mocks.confirmBrowser.mockResolvedValue(undefined)
        fireEvent.click(screen.getByRole("button", { name: "Confirm" }))
        flush()
        await screen.findByText("Action completed")
        expect(screen.queryByRole("alert")).toBeNull()
      }
    )
  })

  it("collapses ArtifactDeleteApprovalCard after keep or delete and stays expandable", () => {
    const proposal: ArtifactDeleteProposal = {
      kind: "artifact_delete_proposal",
      status: "awaiting_confirmation",
      message: "",
      spec: {
        agentId: "agent-1",
        artifactId: "art-1",
        kg: "",
        path: "notes/draft.md",
        title: "Old Draft",
        fileType: "markdown",
      },
    }

    const { container } = mountWithQuery(() => (
      <ArtifactDeleteApprovalCard proposal={proposal} />
    ))

    expect(screen.getByText("notes/draft.md")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /keep/i }))
    flush()

    expect(
      screen.getByText(/dismissed — nothing was deleted/i)
    ).toBeInTheDocument()
    expect(
      container.querySelector('[data-approval-collapsed="true"]')
    ).not.toBeNull()
    expect(screen.queryByText("notes/draft.md")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: /show details/i }))
    flush()

    expect(screen.getByText("notes/draft.md")).toBeInTheDocument()
  })

  it("collapses WorkflowApprovalCard after approve or cancel and stays expandable", async () => {
    const proposal: WorkflowApprovalProposal = {
      kind: "workflow_approval_proposal",
      status: "awaiting_approval",
      workflowId: "wf-1",
      goal: "Audit all API endpoints",
      estimatedMillicents: 25000,
      plan: {
        subTasks: [
          { label: "auth", prompt: "Check auth middleware" },
          { label: "billing", prompt: "Check billing webhooks" },
        ],
      },
    }
    mocks.approveWorkflow.mockResolvedValue({ ok: {} })

    const { container } = mountWithQuery(() => (
      <WorkflowApprovalCard proposal={proposal} />
    ))

    expect(screen.getByText("Check auth middleware")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /approve & run/i }))
    flush()

    await screen.findByText("Started. Follow it in Tasks.")
    expect(
      container.querySelector('[data-approval-collapsed="true"]')
    ).not.toBeNull()
    expect(screen.queryByText("Check auth middleware")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: /show details/i }))
    flush()

    expect(screen.getByText("Check auth middleware")).toBeInTheDocument()
  })

  it("omits the bordered footer strip when the footer renders nothing and shows it once eligible when expanded", () => {
    const [eligible, setEligible] = createSignal(false)
    const { container } = render(() => (
      <DecidedApprovalShell
        expanded={() => true}
        onToggle={() => {}}
        icon={<span>i</span>}
        title="Submit feedback"
        outcome="Sent"
        footer={
          <Show when={eligible()}>
            <div>Always approve Submit feedback?</div>
          </Show>
        }
      >
        <div>Details</div>
      </DecidedApprovalShell>
    ))

    expect(container.querySelector("[data-approval-footer]")).toBeNull()

    setEligible(true)
    flush()

    expect(container.querySelector("[data-approval-footer]")).not.toBeNull()
    expect(
      screen.getByText("Always approve Submit feedback?")
    ).toBeInTheDocument()
  })

  it("renders a resolved card collapsed to a single-line summary by default and keeps the Always approve footer visible", () => {
    const [expanded, setExpanded] = createSignal(false)
    const { container } = render(() => (
      <DecidedApprovalShell
        expanded={expanded}
        onToggle={() => setExpanded((open) => !open)}
        icon={<span>check</span>}
        dataToolApproval="approval-1"
        title="Let users skip ask_user questions"
        outcome="Sent to the Ditto team FB-162"
        footer={
          <div>
            <p>Always approve Submit feedback for Feature request?</p>
            <button type="button">Always approve</button>
          </div>
        }
      >
        <p>Allow users to skip optional clarifying questions in chat.</p>
        <a href="https://heyditto.ai/feedback/FB-162">Review</a>
      </DecidedApprovalShell>
    ))

    const card = container.querySelector('[data-approval-collapsed="true"]')
    expect(card).not.toBeNull()
    // A jump to this approval has nothing more to wait for.
    expect(card).toHaveAttribute("data-tool-approval-settled")

    expect(
      screen.getByText("Let users skip ask_user questions")
    ).toBeInTheDocument()
    expect(
      screen.getByText("Sent to the Ditto team FB-162")
    ).toBeInTheDocument()

    const toggle = screen.getByRole("button", { name: /show details/i })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(container.querySelector("[data-approval-details]")).toBeNull()
    expect(
      screen.getByRole("button", { name: "Always approve" })
    ).toBeInTheDocument()

    fireEvent.click(toggle)
    flush()

    expect(card).toHaveAttribute("data-approval-collapsed", "false")
    const hideToggle = screen.getByRole("button", { name: /hide details/i })
    expect(hideToggle).toHaveAttribute("aria-expanded", "true")
    expect(container.querySelector("[data-approval-details]")).not.toBeNull()
    expect(container.querySelector("[data-approval-footer]")).not.toBeNull()
    expect(
      screen.getByText(
        "Allow users to skip optional clarifying questions in chat."
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText("Always approve Submit feedback for Feature request?")
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Review" })).toBeInTheDocument()

    fireEvent.click(hideToggle)
    flush()

    expect(card).toHaveAttribute("data-approval-collapsed", "true")
    expect(container.querySelector("[data-approval-details]")).toBeNull()
    expect(container.querySelector("[data-approval-footer]")).not.toBeNull()
  })
})
